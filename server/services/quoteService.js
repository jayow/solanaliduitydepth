import {
  axiosInstance,
  JUPITER_API_KEY,
  JUPITER_SWAP_V2_API_KEY,
  JUPITER_WALLET_ADDRESS,
  JUPITER_ULTRA_API_URL,
  JUPITER_SWAP_V2_URL,
  MIN_QUOTE_INTERVAL,
  RATE_LIMIT_RETRY_DELAY,
} from '../config.js';

// Quote routing strategy:
//   1. Try Swap V2 (api.jup.ag/swap/v2/order) with our free V2 key. This is
//      Jupiter's future-aligned endpoint after the Ultra+Metis consolidation.
//   2. On 429 (rate-limited), fall back to Ultra (ultra-api.jup.ag/order)
//      with our paid key — comfortable headroom there.
//   3. After a V2 rate-limit, skip V2 for V2_COOLDOWN_MS so we don't waste
//      calls hammering a throttled endpoint.
//
// Both endpoints accept `excludeRouters=jupiterz,okx` to force the Metis
// router (Jupiter's pure AMM aggregator) — the deterministic, AMM-only
// path we want for structural depth measurement. Response fields are
// identical, so callers downstream don't care which served the quote.

const EXCLUDE_ROUTERS = 'jupiterz,okx';
const V2_COOLDOWN_MS = 60_000; // skip V2 for this long after a 429

// Module-level state. After a V2 rate-limit, we set v2DisabledUntil to a
// future timestamp; until then, we go straight to Ultra.
let v2DisabledUntil = 0;
let lastQuoteTime = 0;

async function waitForRateLimit() {
  const now = Date.now();
  const timeSinceLastQuote = now - lastQuoteTime;
  if (timeSinceLastQuote < MIN_QUOTE_INTERVAL) {
    await new Promise(resolve => setTimeout(resolve, MIN_QUOTE_INTERVAL - timeSinceLastQuote));
  }
  lastQuoteTime = Date.now();
}

function pickEndpoint() {
  if (JUPITER_SWAP_V2_API_KEY && Date.now() > v2DisabledUntil) {
    return { url: JUPITER_SWAP_V2_URL, key: JUPITER_SWAP_V2_API_KEY, name: 'v2' };
  }
  return { url: JUPITER_ULTRA_API_URL, key: JUPITER_API_KEY, name: 'ultra' };
}

// Get a quote from Jupiter, preferring Swap V2 with Ultra as fallback.
// `slippageBps` is the user's max acceptable slippage; for measurement we
// pass a high value (10000 = 100%) so Jupiter never refuses a route just
// because the impact would exceed our tolerance — we want whatever-the-
// best-route-is, even when it's poor.
export async function getQuote(inputMint, outputMint, amount, slippageBps = 10000, retries = 3) {
  await waitForRateLimit();

  const params = {
    inputMint,
    outputMint,
    amount: amount.toString(),
    swapMode: 'ExactIn',
    slippageBps: slippageBps.toString(),
    excludeRouters: EXCLUDE_ROUTERS,
  };
  if (JUPITER_WALLET_ADDRESS) params.userPublicKey = JUPITER_WALLET_ADDRESS;

  let endpoint = pickEndpoint();

  for (let attempt = 1; attempt <= retries; attempt++) {
    const headers = { 'Accept': 'application/json' };
    if (endpoint.key) headers['x-api-key'] = endpoint.key;

    try {
      const response = await axiosInstance.get(endpoint.url, { params, headers });
      const q = response.data;
      if (!q || !q.outAmount || !q.inAmount) {
        throw new Error('Invalid quote response');
      }
      return q;
    } catch (error) {
      const status = error.response?.status;
      const errorMsg = error.response?.data?.error || error.message;

      // V2 rate-limited — disable V2 briefly, immediately retry on Ultra.
      if (status === 429 && endpoint.name === 'v2') {
        v2DisabledUntil = Date.now() + V2_COOLDOWN_MS;
        console.warn(`⚠️ V2 rate-limited; falling back to Ultra (V2 disabled for ${V2_COOLDOWN_MS / 1000}s)`);
        endpoint = { url: JUPITER_ULTRA_API_URL, key: JUPITER_API_KEY, name: 'ultra' };
        continue;
      }

      // V2 returned 401 — wrong key tier; disable V2 and retry on Ultra.
      if (status === 401 && endpoint.name === 'v2') {
        v2DisabledUntil = Date.now() + V2_COOLDOWN_MS;
        console.warn('⚠️ V2 returned 401 (key tier issue); falling back to Ultra');
        endpoint = { url: JUPITER_ULTRA_API_URL, key: JUPITER_API_KEY, name: 'ultra' };
        continue;
      }

      // Ultra rate-limited — exponential backoff, retry on Ultra.
      if (status === 429 && endpoint.name === 'ultra' && attempt < retries) {
        const waitTime = RATE_LIMIT_RETRY_DELAY * Math.pow(2, attempt - 1);
        console.warn(`⚠️ Ultra rate-limited (429), waiting ${(waitTime / 1000).toFixed(1)}s before retry ${attempt + 1}/${retries}`);
        await new Promise(resolve => setTimeout(resolve, waitTime));
        continue;
      }

      if (attempt === retries) {
        console.error(`Quote failed after ${retries} attempts on ${endpoint.name}:`, errorMsg);
        throw error;
      }
    }
  }
}

// Kept for backwards-compatibility with any callers that imported it.
export function isErroneousPriceImpact(priceImpactPct) {
  if (priceImpactPct == null) return false;
  const v = Math.abs(parseFloat(priceImpactPct));
  const pct = v > 1 ? v : v * 100;
  return pct > 100;
}
