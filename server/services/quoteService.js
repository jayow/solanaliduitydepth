import {
  axiosInstance,
  JUPITER_API_KEY,
  STANDARD_API_KEY,
  JUPITER_WALLET_ADDRESS,
  JUPITER_QUOTE_URL,
  JUPITER_ULTRA_API_URL,
  USD_STAR_MINT,
  MIN_QUOTE_INTERVAL,
  RATE_LIMIT_RETRY_DELAY,
} from '../config.js';

// Rate limit handling
let lastQuoteTime = 0;

// Wait to respect rate limits
async function waitForRateLimit() {
  const now = Date.now();
  const timeSinceLastQuote = now - lastQuoteTime;
  if (timeSinceLastQuote < MIN_QUOTE_INTERVAL) {
    await new Promise(resolve => setTimeout(resolve, MIN_QUOTE_INTERVAL - timeSinceLastQuote));
  }
  lastQuoteTime = Date.now();
}

// Check if price impact is erroneous (very high positive impact indicates API issue)
export function isErroneousPriceImpact(priceImpactPct) {
  if (priceImpactPct === undefined || priceImpactPct === null) return false;

  const impactValue = parseFloat(priceImpactPct);

  // Ultra API can return priceImpactPct in different formats:
  // - As decimal: -0.2652 (meaning -26.52%) - need to multiply by 100
  // - As percentage: 939.38 (meaning 939.38%) - already a percentage
  // If absolute value > 1, it's likely already in percentage format
  // If absolute value <= 1, it's in decimal format
  const impactPercent = Math.abs(impactValue) > 1
    ? Math.abs(impactValue)  // Already in percentage format
    : Math.abs(impactValue) * 100;  // Convert from decimal to percentage

  // Price impact > 100% is clearly erroneous (especially for stablecoin swaps)
  // This indicates the API is returning placeholder/warning data instead of actual quote
  return impactPercent > 100;
}

// Get quote from Jupiter API with retry logic
// Tries Ultra API first, falls back to Standard API if price impact is erroneous
// For USD* swaps, uses wallet address if available for accurate quotes
export async function getQuote(inputMint, outputMint, amount, slippageBps = 50, retries = 3, options = {}) {
  await waitForRateLimit();

  // Extract optional route restriction parameters
  // These help ensure quotes reflect actual executable routes vs theoretical best paths
  const {
    onlyDirectRoutes = false, // If true, forces single-hop routes only (may miss multi-hop liquidity)
    restrictIntermediateTokens = false, // If true, limits intermediate hops to stable tokens
  } = options;

  // Check if this is a USD* swap that needs wallet context
  const isUSDStarSwap = inputMint === USD_STAR_MINT || outputMint === USD_STAR_MINT;
  const userPublicKey = (isUSDStarSwap && JUPITER_WALLET_ADDRESS) ? JUPITER_WALLET_ADDRESS : null;

  // Try Ultra API first (matches frontend behavior)
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const ultraParams = {
        inputMint,
        outputMint,
        amount: amount.toString(),
        swapMode: 'ExactIn', // ExactIn = selling input token for output token
        // Add slippage tolerance to Ultra API (if supported)
        // This allows finding true liquidity limits for large trades
        slippageBps: slippageBps.toString(),
      };

      // Add route restriction parameters if specified (Ultra API may or may not support these)
      // If not supported, API will ignore them
      if (onlyDirectRoutes) {
        ultraParams.onlyDirectRoutes = 'true';
      }
      if (restrictIntermediateTokens) {
        ultraParams.restrictIntermediateTokens = 'true';
      }

      // Add wallet address for USD* swaps
      if (userPublicKey) {
        ultraParams.userPublicKey = userPublicKey;
        console.log(`   🔑 Using wallet address for USD* quote: ${userPublicKey.slice(0, 8)}...`);
      }

      // Log slippage tolerance being used
      if (slippageBps > 50) {
        console.log(`   💰 Using slippage tolerance: ${slippageBps} bps (${(slippageBps / 100).toFixed(1)}%) for large trade detection`);
      }

      const response = await axiosInstance.get(JUPITER_ULTRA_API_URL, {
        params: ultraParams,
        headers: {
          'Accept': 'application/json',
          ...(JUPITER_API_KEY && { 'x-api-key': JUPITER_API_KEY }),
        }
      });

      if (!response.data || !response.data.outAmount || !response.data.inAmount) {
        throw new Error('Invalid quote response');
      }

      // Ultra API returns priceImpact as percentage (e.g., -26.52) and priceImpactPct as decimal (e.g., -0.2652)
      // Convert to match standard API format for compatibility
      const ultraQuote = response.data;
      const priceImpactPct = ultraQuote.priceImpactPct !== undefined
        ? ultraQuote.priceImpactPct
        : (ultraQuote.priceImpact !== undefined ? ultraQuote.priceImpact / 100 : undefined);

      // Check if price impact is erroneous
      if (isErroneousPriceImpact(priceImpactPct)) {
        const impactPercent = Math.abs(parseFloat(priceImpactPct) * 100);
        console.log(`   ⚠️  Ultra API returned erroneous price impact: ${impactPercent.toFixed(2)}% - trying Standard API...`);

        // Fallback to Standard API
        let fallbackSucceeded = false;
        try {
          const standardHeaders = {
            'Accept': 'application/json',
          };

          // Use Standard API key for fallback (works with Standard API endpoint)
          // The main API key may only work with Ultra API, so use Standard API key for Standard API calls
          if (STANDARD_API_KEY) {
            standardHeaders['x-api-key'] = STANDARD_API_KEY;
            console.log(`   🔑 Using Standard API key for fallback: ${STANDARD_API_KEY.slice(0, 8)}...`);
          } else {
            console.warn(`   ⚠️  No Standard API key available for fallback`);
          }

          const standardParams = {
            inputMint,
            outputMint,
            amount: amount.toString(),
            slippageBps: slippageBps.toString(),
          };

          // Add wallet address for USD* swaps in Standard API too
          if (userPublicKey) {
            standardParams.userPublicKey = userPublicKey;
            console.log(`   🔑 Using wallet address for Standard API fallback: ${userPublicKey.slice(0, 8)}...`);
          }

          const standardResponse = await axiosInstance.get(JUPITER_QUOTE_URL, {
            params: standardParams,
            headers: standardHeaders
          });

          if (standardResponse.data && standardResponse.data.outAmount && standardResponse.data.inAmount) {
            const standardQuote = standardResponse.data;
            const standardPriceImpactPct = standardQuote.priceImpactPct !== undefined
              ? standardQuote.priceImpactPct
              : (standardQuote.priceImpact !== undefined ? standardQuote.priceImpact / 100 : undefined);

            const standardImpactPercent = standardPriceImpactPct !== undefined
              ? Math.abs(parseFloat(standardPriceImpactPct) * 100)
              : 0;

            // Validate quote amounts are reasonable (for stablecoin swaps, should be ~1:1)
            // Check if this is a stablecoin-to-stablecoin swap
            const isStablecoinSwap = (
              (inputMint === 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' || // USDC
               inputMint === 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' || // USDT
               inputMint === 'star9agSpjiFe3M49B3RniVU4CMBBEK3Qnaqn3RGiFM') && // USD*
              (outputMint === 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' || // USDC
               outputMint === 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' || // USDT
               outputMint === 'star9agSpjiFe3M49B3RniVU4CMBBEK3Qnaqn3RGiFM') // USD*
            );

            let quoteAmountsValid = true;
            if (isStablecoinSwap) {
              // For stablecoin swaps, check if the price is reasonable (~0.9 to 1.1 ratio)
              // Assuming both tokens have 6 decimals
              const inAmountReadable = parseFloat(standardQuote.inAmount) / 1e6;
              const outAmountReadable = parseFloat(standardQuote.outAmount) / 1e6;
              const priceRatio = outAmountReadable / inAmountReadable;

              // Price should be between 0.9 and 1.1 for stablecoin swaps
              if (priceRatio < 0.9 || priceRatio > 1.1) {
                console.warn(`   ⚠️  Standard API returned unreasonable quote amounts: ${inAmountReadable.toFixed(6)} -> ${outAmountReadable.toFixed(6)} (ratio: ${priceRatio.toFixed(4)})`);
                quoteAmountsValid = false;
              }
            }

            // Only use Standard API if it shows better (lower) price impact AND quote amounts are valid
            if (standardImpactPercent < impactPercent && quoteAmountsValid) {
              console.log(`   ✅ Standard API returned accurate price impact: ${standardImpactPercent.toFixed(2)}% (was ${impactPercent.toFixed(2)}%)`);
              fallbackSucceeded = true;
              return {
                ...standardQuote,
                priceImpactPct: standardPriceImpactPct,
              };
            } else if (!quoteAmountsValid) {
              console.warn(`   ⚠️  Standard API has correct price impact but wrong quote amounts - keeping Ultra API result`);
            }
          }
        } catch (standardError) {
          console.warn(`   ⚠️  Standard API fallback failed: ${standardError.message}`);
          // Continue with Ultra API result even if it's erroneous
        }

        // If fallback didn't succeed, add warning to Ultra API result
        if (!fallbackSucceeded) {
          return {
            ...ultraQuote,
            priceImpactPct: priceImpactPct,
            warning: `⚠️ Erroneous price impact detected (${impactPercent.toFixed(2)}%). Quote may be inaccurate. This often occurs with certain tokens (like USD*) that require wallet balance for accurate quotes.`,
          };
        }
      }

      // Return Ultra API result (either valid or we couldn't get better from Standard)
      return {
        ...ultraQuote,
        priceImpactPct: priceImpactPct,
      };
    } catch (error) {
      const status = error.response?.status;
      const errorMsg = error.response?.data?.error || error.message;
      const errorCode = error.code;

      // Log detailed error for debugging
      if (errorCode === 'UNABLE_TO_GET_ISSUER_CERT' || errorCode === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || errorMsg?.includes('certificate')) {
        console.error('SSL Certificate Error:', errorCode, errorMsg);
        console.error('Error details:', {
          code: error.code,
          message: error.message,
          stack: error.stack?.split('\n')[0]
        });
      }

      // If rate limited (429), wait longer and retry with exponential backoff
      if (status === 429 && attempt < retries) {
        const waitTime = RATE_LIMIT_RETRY_DELAY * Math.pow(2, attempt - 1); // Exponential backoff: 2s, 4s, 8s
        console.warn(`⚠️ Rate limited (429), waiting ${(waitTime / 1000).toFixed(1)}s before retry ${attempt + 1}/${retries}`);
        console.warn(`💡 Jupiter API rate limit reached. Please wait or reduce request frequency.`);
        await new Promise(resolve => setTimeout(resolve, waitTime));
        continue;
      }

      // Log error on last attempt
      if (attempt === retries) {
        console.error(`Quote failed after ${retries} attempts:`, errorMsg);
        throw error;
      }
    }
  }
}
