import {
  axiosInstance,
  JUPITER_API_KEY,
  STANDARD_API_KEY,
  JUPITER_WALLET_ADDRESS,
  JUPITER_QUOTE_URL,
  MIN_QUOTE_INTERVAL,
  RATE_LIMIT_RETRY_DELAY,
} from '../config.js';

// We deliberately use Jupiter's Standard `/swap/v1/quote` endpoint (Metis router)
// rather than the Ultra `/order` endpoint, even though Ultra is the newer/default.
// Why: Ultra round-robins between RFQ market makers (JupiterZ), JIT venues, and
// third-party aggregators (OKX, etc.). RFQ depth is real *executable* liquidity
// but vanishes under stress (MMs widen spreads or pull quotes during volatility),
// so it's the wrong signal for a *risk* dashboard. Standard API uses only on-chain
// AMM pools (Raydium, Orca, Meteora, Saber, etc.) — deterministic, structural,
// survives MM evaporation. Same query → ~same answer until pool state changes.
//
// Both the cron snapshots and the live tab now go through this single path so the
// dashboard is internally self-consistent.

let lastQuoteTime = 0;

async function waitForRateLimit() {
  const now = Date.now();
  const timeSinceLastQuote = now - lastQuoteTime;
  if (timeSinceLastQuote < MIN_QUOTE_INTERVAL) {
    await new Promise(resolve => setTimeout(resolve, MIN_QUOTE_INTERVAL - timeSinceLastQuote));
  }
  lastQuoteTime = Date.now();
}

// Get a quote from Jupiter's Standard API. Pure AMM routing, no RFQ/JIT.
// `slippageBps` is the user's max acceptable slippage; for measurement we pass a
// high value (10000 = 100%) so Jupiter never refuses to return a route just
// because the impact would exceed our tolerance. We're measuring depth, not
// executing — we want to see whatever the best route is, even when it's bad.
export async function getQuote(inputMint, outputMint, amount, slippageBps = 10000, retries = 3) {
  await waitForRateLimit();

  const headers = { 'Accept': 'application/json' };
  // Standard API key works with /swap/v1/quote. Fall back to the main key if no
  // dedicated standard key is configured.
  const apiKey = STANDARD_API_KEY || JUPITER_API_KEY;
  if (apiKey) headers['x-api-key'] = apiKey;

  const params = {
    inputMint,
    outputMint,
    amount: amount.toString(),
    slippageBps: slippageBps.toString(),
    swapMode: 'ExactIn',
  };

  // Pass wallet hint so Jupiter's router has wallet context (matters for some
  // routes; cheap to pass, no authorization implied).
  if (JUPITER_WALLET_ADDRESS) {
    params.userPublicKey = JUPITER_WALLET_ADDRESS;
  }

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const response = await axiosInstance.get(JUPITER_QUOTE_URL, { params, headers });
      const q = response.data;
      if (!q || !q.outAmount || !q.inAmount) {
        throw new Error('Invalid quote response');
      }
      return q; // includes priceImpactPct, routePlan, etc.
    } catch (error) {
      const status = error.response?.status;
      const errorMsg = error.response?.data?.error || error.message;

      if (status === 429 && attempt < retries) {
        const waitTime = RATE_LIMIT_RETRY_DELAY * Math.pow(2, attempt - 1);
        console.warn(`⚠️ Rate limited (429), waiting ${(waitTime / 1000).toFixed(1)}s before retry ${attempt + 1}/${retries}`);
        await new Promise(resolve => setTimeout(resolve, waitTime));
        continue;
      }

      if (attempt === retries) {
        console.error(`Quote failed after ${retries} attempts:`, errorMsg);
        throw error;
      }
    }
  }
}

// Kept for backwards-compatibility with any callers that imported it; no longer
// load-bearing now that we're not making the RFQ-vs-AMM tradeoff.
export function isErroneousPriceImpact(priceImpactPct) {
  if (priceImpactPct == null) return false;
  const v = Math.abs(parseFloat(priceImpactPct));
  const pct = v > 1 ? v : v * 100;
  return pct > 100;
}
