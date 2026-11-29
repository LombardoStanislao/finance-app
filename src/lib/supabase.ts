import { createClient } from '@supabase/supabase-js'

// Replace these with your actual Supabase credentials
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || ''
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || ''

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn('Supabase credentials not found. Please set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your .env file')
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey)

const SUPABASE_PAGE_SIZE = 1000

/**
 * Scarica tutte le righe di una query Supabase paginando a blocchi di 1000.
 * PostgREST tronca le risposte singole a `max-rows` (default 1000) anche con `.limit()` più alto.
 */
export async function fetchAllPaginated<T>(
  buildQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>
): Promise<T[]> {
  const allRows: T[] = []
  let from = 0

  while (true) {
    const to = from + SUPABASE_PAGE_SIZE - 1
    const { data, error } = await buildQuery(from, to)
    if (error) throw error
    if (!data || data.length === 0) break

    allRows.push(...data)
    if (data.length < SUPABASE_PAGE_SIZE) break
    from += SUPABASE_PAGE_SIZE
  }

  return allRows
}

// Database types
export interface Transaction {
  id: string
  user_id: string
  amount: number
  category_id: string | null
  date: string
  description: string | null
  is_work_related: boolean
  is_recurring: boolean
  type: 'income' | 'expense' | 'transfer' | 'initial'
  bucket_id: string | null
  investment_id: string | null
  group_id?: string | null
  asset_quantity?: number | null
  is_from_bucket?: boolean
  created_at: string
  updated_at?: string
}

export interface Category {
  id: string
  user_id: string
  name: string
  budget_limit: number | null
  parent_id: string | null
  type: 'income' | 'expense'
  rank?: number // Aggiunto per il Drag & Drop
  created_at: string
}

export interface Bucket {
  id: string
  user_id: string
  name: string
  allocation_percentage?: number
  current_amount?: number
  current_balance: number
  distribution_percentage: number
  target_amount?: number
  created_at: string
  updated_at?: string
}

export interface Investment {
  id: string
  user_id: string
  name: string | null
  type: 'ETF' | 'Obbligazioni' | 'Azioni' | 'Conto Deposito' | 'Crypto' | 'Altro'
  current_value: number
  created_at: string
  updated_at?: string
  // NUOVI CAMPI per automazione
  ticker?: string | null
  quantity?: number | null
  invested_amount?: number | null
  is_automated?: boolean
}

// NUOVA INTERFACCIA PROFILO (Per il Rate Limiting delle API)
export interface Profile {
  id: string
  theme_color?: string | null
  is_pro_tax?: boolean
  tax_profitability_coeff?: number | null
  tax_inps_rate?: number | null
  tax_flat_rate?: number | null
  last_api_call: string | null
  updated_at: string
}

export interface TaxProfile {
  is_pro_tax: boolean
  tax_profitability_coeff: number
  tax_inps_rate: number
  tax_flat_rate: number
}

export type RecurrenceRule = 'daily' | 'weekly' | 'monthly' | 'yearly'

export interface RecurringTransaction {
  id: string
  user_id: string
  amount: number
  type: 'income' | 'expense'
  category_id: string | null
  bucket_id: string | null
  description: string | null
  recurrence_rule: RecurrenceRule
  next_date: string
  end_date?: string | null
  is_active: boolean
  created_at: string
}

export interface TransactionInsertPayload {
  amount: number
  type: 'income' | 'expense' | 'transfer' | 'initial'
  category_id?: string | null
  bucket_id?: string | null
  group_id?: string | null
  description?: string | null
  date: string
  is_work_related?: boolean
  is_recurring?: boolean
  created_at?: string
}

export interface TransactionUpdatePayload {
  id: string
  amount: number
  type: 'income' | 'expense' | 'transfer' | 'initial'
  category_id?: string | null
  bucket_id?: string | null
  description?: string | null
  date: string
}

export interface BucketUpdatePayload {
  bucket_id: string
  amount_change: number
}