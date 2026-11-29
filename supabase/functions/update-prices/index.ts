// supabase/functions/update-prices/index.ts
import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

interface PriceResult {
  price: number;
  priceSource: 'bid' | 'market';
  marketTime: string;
  name: string;
  symbol: string;
}

interface YahooQuoteEntry {
  symbol?: string;
  longName?: string;
  shortName?: string;
  bid?: number;
  regularMarketPrice?: number;
  regularMarketTime?: number;
}

interface YahooChartMeta {
  symbol?: string;
  longName?: string;
  shortName?: string;
  regularMarketPrice?: number;
  regularMarketTime?: number;
}

function toCentsValue(price: number, quantity: number): number {
  const cents = Math.round((price * quantity + Number.EPSILON) * 100);
  return Math.round(cents) / 100;
}

function formatMarketTime(unixSeconds?: number): string {
  return typeof unixSeconds === 'number' && unixSeconds > 0
    ? new Date(unixSeconds * 1000).toISOString()
    : new Date().toISOString();
}

function getErrMsg(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return 'Unknown error';
}

// Tenta prima v7/finance/quote (per Bid price e timestamp esatto), con fallback su v8/finance/chart
async function fetchPrice(symbol: string): Promise<PriceResult | null> {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': '*/*',
    'Accept-Encoding': 'gzip, deflate, br',
    'Connection': 'keep-alive'
  };

  // 1. Tentativo primario: v7/finance/quote (preferisce Bid price per allineamento mark-to-market broker)
  try {
    const quoteUrl = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(symbol)}`;
    const quoteRes = await fetch(quoteUrl, { headers });

    if (quoteRes.ok) {
      const quoteData = await quoteRes.json();
      const q: YahooQuoteEntry | undefined = quoteData?.quoteResponse?.result?.[0];
      const hasBid = typeof q?.bid === 'number' && q.bid > 0;
      const hasMarket = typeof q?.regularMarketPrice === 'number' && q.regularMarketPrice > 0;

      if (q && (hasBid || hasMarket)) {
        return {
          price: hasBid ? q.bid! : q.regularMarketPrice!,
          priceSource: hasBid ? 'bid' : 'market',
          marketTime: formatMarketTime(q.regularMarketTime),
          name: q.longName || q.shortName || q.symbol || symbol,
          symbol: q.symbol || symbol,
        };
      }
    }
  } catch (quoteErr: unknown) {
    console.warn(`v7 quote fallback triggered for ${symbol}: ${getErrMsg(quoteErr)}`);
  }

  // 2. Fallback robusto: v8/finance/chart (evita blocchi 401 cookie/crumb)
  const chartUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`;
  const res = await fetch(chartUrl, { headers });

  if (!res.ok) {
    throw new Error(`Yahoo API Error: ${res.status} ${res.statusText}`);
  }

  const data = await res.json();
  const meta: YahooChartMeta | undefined = data.chart?.result?.[0]?.meta;

  if (!meta || typeof meta.regularMarketPrice !== 'number') {
    return null;
  }

  return {
    price: meta.regularMarketPrice,
    priceSource: 'market',
    marketTime: formatMarketTime(meta.regularMarketTime),
    name: meta.longName || meta.shortName || meta.symbol || symbol,
    symbol: meta.symbol || symbol,
  };
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: req.headers.get('Authorization')! } } }
    )

    const { data: { user }, error: authError } = await supabaseClient.auth.getUser()
    if (authError || !user) throw new Error('Unauthorized')

    const body = await req.json().catch(() => ({}))
    const { symbol } = body

    // --- MODO B: SINGLE LOOKUP (Aggiunta Asset) ---
    if (symbol) {
      console.log(`Checking single ticker (V8): ${symbol}`)
      try {
        const data = await fetchPrice(symbol);

        if (!data) {
          return new Response(JSON.stringify({ error: `Ticker '${symbol}' non trovato` }), {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            status: 404
          })
        }

        console.log(`Found: ${data.price} for ${data.symbol}`);

        return new Response(JSON.stringify({
          success: true,
          price: data.price,
          priceSource: data.priceSource,
          marketTime: data.marketTime,
          name: data.name
        }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      } catch (err: unknown) {
        console.error(`Single fetch error: ${getErrMsg(err)}`);
        return new Response(JSON.stringify({ error: 'Errore nel recupero dati da Yahoo' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 500
        })
      }
    }

    // --- MODO A: BATCH UPDATE (Aggiornamento Portafoglio) ---
    // 1. Rate Limiting
    const { data: profile } = await supabaseClient
      .from('profiles')
      .select('last_api_call')
      .eq('id', user.id)
      .maybeSingle()

    if (profile?.last_api_call) {
      const lastCall = new Date(profile.last_api_call).getTime()
      const now = new Date().getTime()
      const diffMins = (now - lastCall) / 60000
      if (diffMins < 59) {
        return new Response(JSON.stringify({ message: 'Cooldown active', minutes: 60 - diffMins }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 429
        })
      }
    }

    // 2. Recupera Asset
    const { data: investments } = await supabaseClient
      .from('investments')
      .select('id, ticker, quantity')
      .eq('user_id', user.id)
      .eq('is_automated', true)
      .not('ticker', 'is', null)

    if (!investments || investments.length === 0) {
      return new Response(JSON.stringify({ message: 'No automated investments found' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    // 3. Esegui richieste in parallelo (Endpoint V8 non supporta bene il batch con virgola)
    console.log(`Updating ${investments.length} assets...`);

    let updatedCount = 0;

    interface AutomatedInvestmentRow {
      id: string;
      ticker: string | null;
      quantity: number | null;
    }

    // Usiamo Promise.all per velocità
    const updatePromises = (investments as AutomatedInvestmentRow[]).map(async (inv) => {
      try {
        const data = await fetchPrice(inv.ticker!);
        if (data && data.price !== undefined && inv.quantity) {
          const newValue = toCentsValue(data.price, inv.quantity);
          await supabaseClient
            .from('investments')
            .update({
              current_value: newValue,
              updated_at: data.marketTime,
            })
            .eq('id', inv.id);
          return true;
        }
      } catch (err) {
        console.error(`Error updating ${inv.ticker}:`, err);
      }
      return false;
    });

    const results = await Promise.all(updatePromises);
    updatedCount = results.filter(Boolean).length;

    // 4. Update Profile Timestamp
    await supabaseClient.from('profiles').upsert({ id: user.id, last_api_call: new Date().toISOString() })

    return new Response(JSON.stringify({ success: true, updated: updatedCount }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })

  } catch (error: unknown) {
    const msg = getErrMsg(error);
    console.error('CRITICAL ERROR:', msg)
    return new Response(JSON.stringify({ error: msg }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 400,
    })
  }
})