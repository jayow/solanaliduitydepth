// Set Node.js TLS to not reject unauthorized certificates (MUST be before any imports)
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

import axios from 'axios';
import dotenv from 'dotenv';
import https from 'https';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

// Only load .env file if not in Vercel environment
if (!process.env.VERCEL && !process.env.VERCEL_ENV) {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = dirname(__filename);
  const serverEnvPath = join(__dirname, '.env');
  const rootEnvPath = join(__dirname, '..', '.env');

  // Load both files. dotenv won't override already-set vars, so the first to load
  // wins for conflicts. Server takes precedence; root fills in anything missing
  // (e.g. SUPABASE_* lives in the root .env).
  const loaded = [];
  for (const path of [serverEnvPath, rootEnvPath]) {
    const result = dotenv.config({ path });
    if (!result.error) loaded.push(path);
  }
  if (loaded.length === 0) {
    console.warn(`⚠️  Could not load .env from ${serverEnvPath} or ${rootEnvPath}`);
  } else {
    console.log(`✅ Loaded .env from ${loaded.join(' + ')}`);
  }
}

// Log SSL configuration on startup
console.log('🔒 SSL Configuration:', {
  NODE_TLS_REJECT_UNAUTHORIZED: process.env.NODE_TLS_REJECT_UNAUTHORIZED,
  note: 'SSL verification disabled for development'
});

// Configure HTTPS agent to handle SSL certificates (for development)
// WARNING: This disables SSL verification - only use in development!
const httpsAgent = new https.Agent({
  rejectUnauthorized: false
});

// Create axios instance with HTTPS agent configured
export const axiosInstance = axios.create({
  httpsAgent: httpsAgent,
  timeout: 15000,
});

// Jupiter API configuration
// Using paid API with API key for higher rate limits
// API key must be set via JUPITER_API_KEY environment variable
export const JUPITER_API_KEY = process.env.JUPITER_API_KEY;
// Standard API key for fallback (works with Standard API endpoint)
export const STANDARD_API_KEY = process.env.STANDARD_API_KEY;

// Wallet address for USD* swaps (required for accurate quotes)
export const JUPITER_WALLET_ADDRESS = process.env.JUPITER_WALLET_ADDRESS;

if (JUPITER_WALLET_ADDRESS) {
  console.log(`✅ Using wallet address for USD* quotes: ${JUPITER_WALLET_ADDRESS.slice(0, 8)}...`);
} else {
  console.warn('⚠️ JUPITER_WALLET_ADDRESS not set - USD* quotes may be inaccurate without wallet balance');
}

if (!JUPITER_API_KEY) {
  console.warn('⚠️ WARNING: JUPITER_API_KEY environment variable not set. API requests may be rate limited.');
  console.warn('   Set JUPITER_API_KEY in your .env file or environment variables.');
} else {
  console.log(`✅ JUPITER_API_KEY loaded: ${JUPITER_API_KEY.slice(0, 8)}...`);
}

// === Jupiter API endpoints ===
//
// Jupiter consolidated Ultra (`ultra-api.jup.ag/order`) and Metis
// (`api.jup.ag/swap/v1/quote`) into a unified Swap V2 endpoint at
// `api.jup.ag/swap/v2/order`. Same request/response shape — including the
// `excludeRouters`, `router`, `swapType`, and `priceImpactPct` fields.
//
// We hold two API keys:
//   - JUPITER_SWAP_V2_API_KEY (`jup_api` env var): free Swap V2 key, the
//     future-aligned endpoint. Quote-rate is restrictive at the free tier.
//   - JUPITER_API_KEY: legacy Ultra key, paid tier with comfortable
//     headroom. Still working; "remain available" per Jupiter's changelog.
//
// Strategy in quoteService.js: try V2 first (future-aligned), fall back to
// Ultra on 429. Both endpoints accept identical params/responses, so code
// paths downstream don't care which one served any given quote.
export const JUPITER_QUOTE_URL = 'https://lite-api.jup.ag/swap/v1/quote'; // legacy V1 (unused)
export const JUPITER_SWAP_V2_URL = 'https://api.jup.ag/swap/v2/order';
export const JUPITER_ULTRA_API_URL = 'https://ultra-api.jup.ag/order';

// Free V2 key (separate from the paid Ultra key)
export const JUPITER_SWAP_V2_API_KEY = process.env.jup_api || process.env.JUPITER_SWAP_V2_API_KEY;
export const JUPITER_TOKEN_URL = 'https://api.jup.ag/tokens/v1/all';

// USD* mint address
export const USD_STAR_MINT = 'star9agSpjiFe3M49B3RniVU4CMBBEK3Qnaqn3RGiFM';

// Rate limit handling (reduced delays for paid API)
export const MIN_QUOTE_INTERVAL = 100;
export const LARGE_AMOUNT_DELAY = 100;
export const RATE_LIMIT_RETRY_DELAY = 1000;

// Cache for token list
export const TOKEN_LIST_CACHE_DURATION = 60 * 60 * 1000; // 1 hour
