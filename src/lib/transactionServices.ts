import toast from 'react-hot-toast'
import { supabase, type Transaction } from './supabase'
import { roundCurrency } from './utils'

const TAX_BUCKET_NAMES = ['Aliquota INPS', 'Aliquota Imposta Sostitutiva']

export interface DeleteTransactionResult {
  deleted: boolean
}

/**
 * Fallback per transazioni storiche (pre-migrazione) prive di `group_id`.
 * Le nuove transazioni condividono tutte un `group_id` UUID e non usano mai finestre temporali.
 */
async function fetchLegacyGroupTransactions(transaction: Transaction, userId: string): Promise<Transaction[]> {
  if (transaction.investment_id) {
    const txTime = new Date(transaction.created_at || transaction.date).getTime()
    const timeStart = new Date(txTime - 2000).toISOString()
    const timeEnd = new Date(txTime + 2000).toISOString()

    const { data: siblings, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('user_id', userId)
      .eq('investment_id', transaction.investment_id)
      .gte('created_at', timeStart)
      .lte('created_at', timeEnd)

    if (error) throw error
    return siblings && siblings.length > 0 ? siblings : [transaction]
  }

  if (transaction.type === 'income') {
    const txTime = new Date(transaction.created_at || transaction.date).getTime()
    const timeStart = new Date(txTime - 5000).toISOString()
    const timeEnd = new Date(txTime + 5000).toISOString()

    const [autoSplitRes, taxRes] = await Promise.all([
      supabase
        .from('transactions')
        .select('*')
        .eq('user_id', userId)
        .eq('type', 'transfer')
        .ilike('description', 'Distribuzione automatica%')
        .gte('created_at', timeStart)
        .lte('created_at', timeEnd),
      supabase
        .from('transactions')
        .select('*')
        .eq('user_id', userId)
        .eq('type', 'transfer')
        .ilike('description', 'Accantonamento % (Fattura)')
        .gte('created_at', timeStart)
        .lte('created_at', timeEnd),
    ])

    if (autoSplitRes.error) throw autoSplitRes.error
    if (taxRes.error) throw taxRes.error

    return [transaction, ...(autoSplitRes.data || []), ...(taxRes.data || [])]
  }

  if (transaction.type === 'transfer' && transaction.bucket_id) {
    const txTime = new Date(transaction.created_at || transaction.date).getTime()
    const timeStart = new Date(txTime - 2000).toISOString()
    const timeEnd = new Date(txTime + 2000).toISOString()

    const { data: siblings, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('user_id', userId)
      .eq('type', 'transfer')
      .gte('created_at', timeStart)
      .lte('created_at', timeEnd)
      .neq('id', transaction.id)

    if (error) throw error
    return [transaction, ...(siblings || [])]
  }

  return [transaction]
}

/**
 * Calcola la variazione di saldo salvadanaio da applicare in fase di rollback.
 */
function getBucketRollbackDelta(tx: Transaction): number {
  const amountAbs = Math.abs(Number(tx.amount) || 0)
  if (amountAbs === 0) return 0

  if (tx.type === 'expense') {
    return amountAbs
  }
  if (tx.type === 'income') {
    return -amountAbs
  }
  if (tx.type === 'transfer') {
    // Un transfer negativo ha accreditato il salvadanaio -> il rollback lo sottrae.
    // Un transfer positivo ha prelevato dal salvadanaio -> il rollback lo restituisce.
    return tx.amount < 0 ? -amountAbs : amountAbs
  }
  return 0
}

/**
 * Elimina atomicamente una transazione e tutte le transazioni collegate (tramite `group_id`),
 * ripristinando i saldi di salvadanai e investimenti tramite RPC `execute_financial_operations`.
 */
export async function deleteTransactionGroup(
  transaction: Transaction,
  userId: string,
  options?: { skipConfirm?: boolean }
): Promise<DeleteTransactionResult> {
  if (!navigator.onLine) {
    toast.error('Connessione assente. Impossibile eliminare la transazione offline.')
    return { deleted: false }
  }

  // 1. Blocco sicurezza P.IVA: impedisce eliminazione diretta degli accantonamenti fiscali
  if (transaction.type === 'transfer' && transaction.bucket_id) {
    const { data: bucketCheck, error: bucketCheckError } = await supabase
      .from('buckets')
      .select('name')
      .eq('id', transaction.bucket_id)
      .maybeSingle()

    if (bucketCheckError) throw bucketCheckError

    if (bucketCheck && TAX_BUCKET_NAMES.includes(bucketCheck.name)) {
      toast.error(
        "Non puoi eliminare manualmente un singolo accantonamento fiscale.\n\nPer annullare questa operazione, devi eliminare la transazione di Entrata (Fattura) originale che l'ha generato.",
        { duration: 6000 }
      )
      return { deleted: false }
    }
  }

  if (!options?.skipConfirm) {
    const confirmed = window.confirm(
      "Eliminare questa transazione? L'operazione annullerà anche eventuali movimenti collegati."
    )
    if (!confirmed) return { deleted: false }
  }

  // 2. Recupera tutte le transazioni del gruppo (per group_id, con fallback per dati pre-migrazione)
  let groupTransactions: Transaction[]
  if (transaction.group_id) {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('user_id', userId)
      .eq('group_id', transaction.group_id)

    if (error) throw error
    groupTransactions = data && data.length > 0 ? data : [transaction]
  } else {
    groupTransactions = await fetchLegacyGroupTransactions(transaction, userId)
  }

  // Deduplica per sicurezza sugli ID
  const uniqueMap = new Map<string, Transaction>()
  for (const tx of groupTransactions) {
    uniqueMap.set(tx.id, tx)
  }
  const transactionsToDelete = Array.from(uniqueMap.values())

  // 3. Eventuale rollback dell'investimento collegato
  if (transaction.investment_id) {
    const { data: investment, error: invFetchError } = await supabase
      .from('investments')
      .select('*')
      .eq('id', transaction.investment_id)
      .eq('user_id', userId)
      .maybeSingle()

    if (invFetchError) throw invFetchError

    if (investment) {
      let totalQtyToRevert = 0
      let totalInvestedToRevert = 0

      for (const sib of transactionsToDelete) {
        if (sib.type === 'transfer') totalInvestedToRevert += sib.amount
        if (sib.asset_quantity) totalQtyToRevert += sib.asset_quantity
      }

      const currentQty = investment.quantity || 0
      const currentInvested = investment.invested_amount || 0
      const newQty = Math.max(0, currentQty - totalQtyToRevert)
      const newInvested = Math.max(0, currentInvested + totalInvestedToRevert)

      let newCurrentValue = 0
      if (currentQty > 0) {
        const pricePerShare = investment.current_value / currentQty
        newCurrentValue = roundCurrency(pricePerShare * newQty)
      } else if (newQty > 0) {
        newCurrentValue = roundCurrency(newInvested)
      }

      const { error: invUpdateError } = await supabase
        .from('investments')
        .update({
          quantity: newQty,
          invested_amount: newInvested,
          current_value: newCurrentValue,
        })
        .eq('id', investment.id)
        .eq('user_id', userId)

      if (invUpdateError) throw invUpdateError
    }
  }

  // 4. Aggrega le variazioni dei salvadanai per tutto il gruppo
  const bucketDeltas = new Map<string, number>()
  for (const tx of transactionsToDelete) {
    if (!tx.bucket_id) continue
    const delta = getBucketRollbackDelta(tx)
    if (delta !== 0) {
      bucketDeltas.set(tx.bucket_id, roundCurrency((bucketDeltas.get(tx.bucket_id) || 0) + delta))
    }
  }

  const p_bucket_updates = Array.from(bucketDeltas.entries()).map(([bucket_id, amount_change]) => ({
    bucket_id,
    amount_change,
  }))
  const p_transactions_delete = transactionsToDelete.map((tx) => tx.id)

  // 5. Esecuzione atomica via RPC (eliminazione gruppo + aggiornamento salvadanai)
  const { error: rpcError } = await supabase.rpc('execute_financial_operations', {
    p_transactions_insert: [],
    p_transactions_update: [],
    p_transactions_delete,
    p_bucket_updates,
  })

  if (rpcError) throw rpcError

  return { deleted: true }
}
