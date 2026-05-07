import { getQuote } from './quoteService.js';
import { getTokenDecimals } from './tokenService.js';
import { formatAmount, formatUSD } from '../utils/format.js';
import { LARGE_AMOUNT_DELAY } from '../config.js';

// Probe-and-fanout: a single $1M probe categorizes the token into a depth tier,
// then we fan out a tier-appropriate grid. Each tier covers ~3 orders of magnitude
// centered on where that tier's interesting liquidity lives. Sparser than the old
// 19-point fixed grid (~6 calls vs 19) but each call lands somewhere informative
// rather than dust-level for deep tokens or unrouteable for thin ones.
const PROBE_USD = 1_000_000;
const TIER_GRIDS = {
  deep:      [1_000_000, 5_000_000, 20_000_000, 50_000_000, 100_000_000, 200_000_000],
  mid:       [10_000, 100_000, 1_000_000, 5_000_000, 20_000_000, 50_000_000],
  thin:      [1_000, 10_000, 100_000, 500_000, 1_000_000, 5_000_000],
  very_thin: [100, 1_000, 10_000, 50_000, 100_000, 250_000],
};

// For pairs we know should produce ~1:1 USD-equivalent output (e.g. stable→USDC),
// flag points where Jupiter's claimed price impact is INCONSISTENT with what the
// output ratio implies. This catches actual API bugs (router returning a different
// route quality than priceImpactPct says) without flagging real-but-poor routes
// (Jupiter accurately reporting that a stable has thin liquidity at this size).
//
// Internally consistent example: claim=22%, output_ratio=0.78 → implied=22%, gap=0 → keep.
// Bug example: claim=0.5%, output_ratio=0.45 → implied=55%, gap=54.5 → flag.
//
// Mutates `depthPoints` in place; returns flagged count.
export function applyStablePairFlags(depthPoints) {
  const MAX_INCONSISTENCY_PP = 5; // percentage points
  let flagged = 0;
  for (const p of depthPoints || []) {
    if (p.flagged) continue;
    if (!p.outputAmount || !p.tradeUsdValue) continue;
    if (p.priceImpact == null || !Number.isFinite(p.priceImpact)) continue;
    const ratio = p.outputAmount / p.tradeUsdValue;
    const impliedImpactPct = Math.abs(1 - ratio) * 100;
    const gap = Math.abs(p.priceImpact - impliedImpactPct);
    if (gap > MAX_INCONSISTENCY_PP) {
      p.flagged = true;
      p.flagReason = `outlier (inconsistent): API priceImpact=${p.priceImpact.toFixed(2)}% but output ratio ${ratio.toFixed(3)} implies ${impliedImpactPct.toFixed(2)}% (gap ${gap.toFixed(1)}pp)`;
      flagged++;
    }
  }
  return flagged;
}

function pickTier(probeImpact) {
  // probeImpact is in percent (e.g. 0.05 = 0.05%). null/undefined → assume thin.
  if (probeImpact == null || !Number.isFinite(probeImpact)) return 'very_thin';
  if (probeImpact < 0.1) return 'deep';
  if (probeImpact < 2)   return 'mid';
  if (probeImpact < 15)  return 'thin';
  return 'very_thin';
}

// Extract the readable amounts and execution price from a Jupiter quote.
// Returns null if the quote is malformed or produces a non-finite price.
function unpackQuote(quote, isBuy, inputDecimals, outputDecimals) {
  if (!quote?.outAmount || !quote?.inAmount) return null;
  const inputAmountRaw = isBuy ? quote.outAmount : quote.inAmount;
  const outputAmountRaw = isBuy ? quote.inAmount : quote.outAmount;
  const inputAmountReadable = parseFloat(inputAmountRaw) / Math.pow(10, inputDecimals);
  const outputAmountReadable = parseFloat(outputAmountRaw) / Math.pow(10, outputDecimals);
  if (!Number.isFinite(inputAmountReadable) || inputAmountReadable <= 0) return null;
  if (!Number.isFinite(outputAmountReadable) || outputAmountReadable <= 0) return null;
  const price = outputAmountReadable / inputAmountReadable;
  if (!Number.isFinite(price) || price <= 0 || price > 1e10) return null;
  return { inputAmountRaw, outputAmountRaw, inputAmountReadable, outputAmountReadable, price };
}

// Compute price impact for a quote in a single, consistent way.
// Always prefers Jupiter's priceImpactPct (matches what users see on jup.ag).
// Falls back to the spot-vs-execution delta only when Jupiter doesn't provide one.
// Returns { priceImpact, priceImpactSource } where source is 'jupiter' | 'fallback' | null.
function computePriceImpact(quote, executionPrice, baselinePrice) {
  if (quote?.priceImpactPct !== undefined && quote?.priceImpactPct !== null) {
    const decimal = parseFloat(quote.priceImpactPct);
    if (Number.isFinite(decimal)) {
      return { priceImpact: Math.abs(decimal) * 100, priceImpactSource: 'jupiter' };
    }
  }
  if (baselinePrice && baselinePrice > 0 && Number.isFinite(executionPrice) && executionPrice > 0) {
    return {
      priceImpact: Math.abs((executionPrice - baselinePrice) / baselinePrice) * 100,
      priceImpactSource: 'fallback',
    };
  }
  return { priceImpact: null, priceImpactSource: null };
}

// Flag points whose price impact is wildly inconsistent with their immediate
// neighbors. Catches isolated single-point outliers (one trade size routes through
// a junk venue while adjacent sizes route normally). We deliberately don't flag
// trailing/consecutive high-impact points anymore — post wallet-hint fix, those
// represent Jupiter accurately reporting that real liquidity has thinned out at
// large sizes (the live UI shows the same numbers). Stable-pair internal
// consistency is enforced separately by `applyStablePairFlags`.
function flagOutliers(depthPoints) {
  let flagged = 0;
  for (let i = 1; i < depthPoints.length - 1; i++) {
    const p = depthPoints[i];
    if (p.priceImpact == null) continue;
    const prev = depthPoints[i - 1];
    const next = depthPoints[i + 1];
    if (prev.priceImpact == null || next.priceImpact == null) continue;
    const neighborMax = Math.max(prev.priceImpact, next.priceImpact);
    if (p.priceImpact > 10 * neighborMax && p.priceImpact > 0.1) {
      p.flagged = true;
      p.flagReason = `outlier (neighbor): ${p.priceImpact.toFixed(2)}% vs ${prev.priceImpact.toFixed(2)}%/${next.priceImpact.toFixed(2)}%`;
      flagged++;
    }
  }
  return flagged;
}

// Calculate liquidity depth by getting quotes at fixed USD amounts
export async function calculateLiquidityDepth(inputMint, outputMint, isBuy) {
  const depthPoints = [];
  const errors = []; // Track errors for debugging
  const logs = []; // Track all logs for debugging
  const warnings = []; // Track warnings about erroneous price impacts
  
  // Get token decimals
  const inputDecimals = await getTokenDecimals(inputMint);
  const outputDecimals = await getTokenDecimals(outputMint);
  
  // For buy: selling outputToken (e.g., USDC) to buy inputToken (e.g., SOL)
  // For sell: selling inputToken (e.g., SOL) to get outputToken (e.g., USDC)
  const quoteInputDecimals = isBuy ? outputDecimals : inputDecimals;
  
  // Adaptive grid: start with just a probe at $1M, then extend the grid based on
  // the probe's impact (deep / mid / thin / very_thin tier). The for-loop below
  // iterates by index and re-checks length each step, so pushing to this array
  // mid-loop is safe.
  const usdTradeSizes = [PROBE_USD];
  let gridExtended = false;
  
  // Set a maximum calculation time (120 seconds - increased to allow for $50M and $100M trades)
  const MAX_CALCULATION_TIME = 120000;
  const calculationStartTime = Date.now();

  console.log(`\nCalculating ${isBuy ? 'BUY' : 'SELL'} depth for ${inputMint.slice(0, 8)}... -> ${outputMint.slice(0, 8)}...`);
  console.log(`Testing ${usdTradeSizes.length} fixed USD trade sizes:`, usdTradeSizes.map(s => formatUSD(s)).join(', '));

  // First, get a baseline price from a very small trade to calculate price impact and convert USD to token amounts
  let baselinePrice = null;
  const baselineAmounts = [100, 50, 10]; // Try progressively smaller amounts if rate limited
  
  // For sell orders, try to get a reverse quote first to estimate price
  if (!isBuy) {
    try {
      console.log(`Getting initial price estimate for sell order (reverse quote)...`);
      // Try buying a small amount in reverse direction to get price estimate
      // This helps us estimate how much token we need to sell for $100
      const reverseInputMint = outputMint; // USDC
      const reverseOutputMint = inputMint; // SOL
      const smallReverseAmount = Math.floor(100 * Math.pow(10, outputDecimals)); // $100 in USDC
      
      const reverseQuote = await getQuote(reverseInputMint, reverseOutputMint, smallReverseAmount, 50, 1);
      
      if (reverseQuote?.outAmount && reverseQuote?.inAmount) {
        const reverseInputReadable = parseFloat(reverseQuote.inAmount) / Math.pow(10, outputDecimals);
        const reverseOutputReadable = parseFloat(reverseQuote.outAmount) / Math.pow(10, inputDecimals);
        
        // Price = USDC per token (e.g., 123 USDC per SOL)
        const estimatedPrice = reverseInputReadable / reverseOutputReadable;
        
        if (estimatedPrice > 0 && isFinite(estimatedPrice) && estimatedPrice < 1e10) {
          console.log(`✅ Got price estimate from reverse quote: ${estimatedPrice.toFixed(6)}`);
          // Use this estimate for baseline calculation
          baselinePrice = estimatedPrice;
        }
      }
    } catch (error) {
      console.log(`⚠️ Could not get reverse quote for price estimate, will try direct method...`);
    }
  }
  
  // Get baseline price from small trades (if not already obtained from reverse quote)
  if (!baselinePrice) {
    for (const smallUsdAmount of baselineAmounts) {
      try {
        console.log(`Getting baseline price from small $${smallUsdAmount} trade...`);
        
        // For baseline, we always use the "selling" token side
        // If buying: we're selling USDC to buy SOL, so use USDC amount directly
        // If selling: we're selling SOL to get USDC, so we need to estimate SOL amount
        let smallTokenAmount;
        if (isBuy) {
          // Buying: spending USDC, so USD = USDC amount
          smallTokenAmount = smallUsdAmount;
        } else {
          // Selling: use estimated price from reverse quote if available, otherwise use conservative estimate
          if (baselinePrice && baselinePrice > 0) {
            // Use the estimated price from reverse quote
            smallTokenAmount = smallUsdAmount / baselinePrice;
            console.log(`Using reverse quote price estimate (${baselinePrice.toFixed(6)}) to calculate token amount: ${formatAmount(smallTokenAmount)}`);
          } else {
            // Fallback: try a few reasonable token amounts and use the first successful one
            // This is more efficient than trying multiple price assumptions
            const testTokenAmounts = [
              smallUsdAmount / 100,   // $100/token (high value tokens)
              smallUsdAmount / 10,    // $10/token (mid value)
              smallUsdAmount / 1,     // $1/token (low value)
              smallUsdAmount / 0.1,   // $0.1/token (very low value)
            ];
            
            let foundValidAmount = false;
            for (const testAmount of testTokenAmounts) {
              const testRawAmount = Math.floor(testAmount * Math.pow(10, quoteInputDecimals));
              if (testRawAmount > 0) {
                smallTokenAmount = testAmount;
                foundValidAmount = true;
                console.log(`Trying token amount estimate: ${formatAmount(testAmount)} (${formatUSD(smallUsdAmount / testAmount)}/token assumption)`);
                break;
              }
            }
            
            if (!foundValidAmount) {
              // Last resort: use $100/token assumption
              smallTokenAmount = smallUsdAmount / 100;
              console.log(`Using fallback estimate: $100/token`);
            }
          }
        }
        
        // Convert to raw amount
        const smallRawAmount = Math.floor(smallTokenAmount * Math.pow(10, quoteInputDecimals));
        if (smallRawAmount <= 0) continue;
        
        const quoteInputMint = isBuy ? outputMint : inputMint;
        const quoteOutputMint = isBuy ? inputMint : outputMint;
        
        const baselineQuote = await getQuote(quoteInputMint, quoteOutputMint, smallRawAmount, 50, 2); // Only 2 retries for baseline
        
        if (baselineQuote?.outAmount && baselineQuote?.inAmount) {
          const baselineInputRaw = isBuy ? baselineQuote.outAmount : baselineQuote.inAmount;
          const baselineOutputRaw = isBuy ? baselineQuote.inAmount : baselineQuote.outAmount;
          
          const baselineInputReadable = parseFloat(baselineInputRaw) / Math.pow(10, inputDecimals);
          const baselineOutputReadable = parseFloat(baselineOutputRaw) / Math.pow(10, outputDecimals);
          
          // Price = output per input (e.g., USDC per SOL)
          const calculatedPrice = baselineOutputReadable / baselineInputReadable;
          
          // Validate price before using
          if (calculatedPrice > 0 && isFinite(calculatedPrice) && calculatedPrice < 1e10) {
            baselinePrice = calculatedPrice;
            console.log(`✅ Baseline price: ${baselinePrice.toFixed(6)} output/input`);
            break; // Success, exit loop
          } else {
            console.warn(`⚠️ Invalid baseline price calculated: ${calculatedPrice}, trying next amount...`);
            continue;
          }
        }
      } catch (error) {
        const errorMsg = error.response?.data?.error || error.message || 'Unknown error';
        const statusCode = error.response?.status;
        
        if (statusCode === 429) {
          console.warn(`⚠️ Rate limited getting baseline ($${smallUsdAmount}), trying smaller amount...`);
          // Continue to next smaller amount
          continue;
        } else {
          console.warn(`⚠️ Failed to get baseline price for $${smallUsdAmount}:`, errorMsg);
          // Try next amount
          continue;
        }
      }
    }
  }
  
  // If we still don't have a baseline price, we'll use the first successful quote as baseline
  if (!baselinePrice) {
    console.warn('⚠️ Could not get baseline price. Will use first successful quote as baseline.');
  }

  // Track consecutive failures to exit early if token has no liquidity
  let consecutiveFailures = 0;
  const MAX_CONSECUTIVE_FAILURES = 5; // Exit early if 5 small trades fail in a row
  
  // Track global maximum liquidity found through binary search
  // This allows us to skip larger trade sizes when we know they'll fail
  // Only set when binary search finds a maximum (not for successful direct quotes)
  let globalMaxFoundThroughBinarySearch = 0;
  
  // Now test each USD trade size. Indexed loop because usdTradeSizes is mutated
  // mid-iteration (after the probe at $1M completes, we extend the grid based on
  // the result tier). The grid-extension hook below runs in a `finally`, so it
  // fires even if iteration 0's body hit a `continue` or threw.
  for (let __i = 0; __i < usdTradeSizes.length; __i++) {
    const usdAmount = usdTradeSizes[__i];
    const __isProbeIteration = (__i === 0);
    try {
    // Skip larger trade sizes if we've already found the maximum liquidity through binary search
    // BUT only if the gap is small (< $5M) - for large gaps, still test to avoid missing liquidity cliffs
    // This significantly speeds up tokens with limited liquidity while not missing real cliffs
    if (globalMaxFoundThroughBinarySearch > 0 && usdAmount > globalMaxFoundThroughBinarySearch * 1.1) {
      const gap = usdAmount - globalMaxFoundThroughBinarySearch;
      // Only skip if gap is small (< $5M) - for larger gaps, still test (might find more liquidity)
      if (gap < 5000000) {
        const skipMsg = `⏭️ Skipping ${formatUSD(usdAmount)} - maximum liquidity is ${formatUSD(globalMaxFoundThroughBinarySearch)} (found through binary search, gap: ${formatUSD(gap)})`;
        console.log(skipMsg);
        logs.push(skipMsg);
        continue; // Skip this trade size
      } else {
        // Gap is large - reset global max to allow testing (might find more liquidity)
        console.log(`💡 Resetting global max (${formatUSD(globalMaxFoundThroughBinarySearch)}) - gap to ${formatUSD(usdAmount)} is large (${formatUSD(gap)}), testing anyway`);
        logs.push(`💡 Resetting global max - large gap detected, testing ${formatUSD(usdAmount)}`);
        globalMaxFoundThroughBinarySearch = 0; // Reset to allow testing
      }
    }
    // Log every iteration to track progress
    const logMsg1 = `\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`;
    const logMsg2 = `📊 Processing ${formatUSD(usdAmount)} (${usdAmount.toLocaleString()} USD)`;
    const logMsg3 = `   Progress: ${depthPoints.length}/${usdTradeSizes.length} trade sizes completed`;
    console.log(logMsg1);
    console.log(logMsg2);
    console.log(logMsg3);
    logs.push(logMsg1, logMsg2, logMsg3);
    
    // Check if we're running out of time
    const elapsed = Date.now() - calculationStartTime;
    const elapsedSeconds = (elapsed / 1000).toFixed(1);
    const remainingSeconds = ((MAX_CALCULATION_TIME - elapsed) / 1000).toFixed(1);
    const timeLog = `   ⏱️ Time elapsed: ${elapsedSeconds}s, Remaining: ${remainingSeconds}s`;
    console.log(timeLog);
    logs.push(timeLog);
    
    if (elapsed > MAX_CALCULATION_TIME) {
      const timeoutMsg = `⏱️ Calculation timeout (${elapsedSeconds}s). Returning ${depthPoints.length} points collected so far.\n⚠️ MISSING TRADE SIZES: ${usdTradeSizes.slice(usdTradeSizes.indexOf(usdAmount)).map(s => formatUSD(s)).join(', ')}`;
      console.warn(timeoutMsg);
      logs.push(timeoutMsg);
      break; // Stop and return what we have
    }
    
    // Define these outside try block so they're available in error handler
    const quoteInputMint = isBuy ? outputMint : inputMint;
    const quoteOutputMint = isBuy ? inputMint : outputMint;
    let rawAmount = null; // Will be set inside try block
    
    try {
      // Convert fixed USD trade size to exact token amount needed
      // This ensures we test the exact USD value, not arbitrary token amounts
      let tokenAmount;
      if (isBuy) {
        // Buying: Spending USDC to buy SOL
        // Fixed USD amount = USDC amount to spend (1 USDC = $1)
        // Example: $1000 = 1000 USDC tokens
        tokenAmount = usdAmount;
      } else {
        // Selling: Selling SOL to get USDC
        // Fixed USD amount = value of SOL we want to sell
        // baselinePrice = USDC per SOL (e.g., 123 USDC per SOL)
        // So: SOL amount = USD amount / baselinePrice
        // Example: $1000 / 123 = ~8.13 SOL
        if (baselinePrice && baselinePrice > 0) {
          tokenAmount = usdAmount / baselinePrice;
        } else {
          // If no baseline price, use a conservative estimate
          // Most tokens are between $0.01 and $1000, so use $100 as default
          console.warn(`⚠️ No baseline price available, using $100/token estimate for $${usdAmount.toLocaleString()}`);
          tokenAmount = usdAmount / 100;
        }
      }
      
      // Convert to raw amount (smallest unit)
      rawAmount = Math.floor(tokenAmount * Math.pow(10, quoteInputDecimals));
      
      // Check for safe integer limits (JavaScript's MAX_SAFE_INTEGER)
      // For low-priced tokens like BONK, large USD amounts can exceed MAX_SAFE_INTEGER
      // In this case, calculate the maximum safe USD amount and try smaller amounts
      if (rawAmount > Number.MAX_SAFE_INTEGER) {
        const overflowMsg = `Raw amount exceeds MAX_SAFE_INTEGER for ${formatUSD(usdAmount)}`;
        console.warn(`⚠️ ${overflowMsg}`);
        logs.push(`⚠️ ${overflowMsg}`);
        
        // Calculate maximum safe USD amount for this token
        // MAX_SAFE_INTEGER / 10^decimals = max token amount
        // max token amount * price = max USD amount
        const maxSafeTokens = Number.MAX_SAFE_INTEGER / Math.pow(10, quoteInputDecimals);
        let maxSafeUsd;
        if (isBuy) {
          maxSafeUsd = maxSafeTokens; // For buying, input is USDC (1:1 with USD)
        } else {
          maxSafeUsd = baselinePrice > 0 ? maxSafeTokens * baselinePrice : maxSafeTokens * 0.00001;
        }
        
        console.log(`   💡 Max safe USD for this token: ${formatUSD(maxSafeUsd)}`);
        logs.push(`   💡 Max safe USD for this token: ${formatUSD(maxSafeUsd)}`);
        
        // Generate amounts to try, from max safe down
        const testAmounts = [];
        let testVal = Math.floor(maxSafeUsd * 0.95); // Start at 95% of max safe
        const minTest = Math.max(depthPoints.length > 0 ? depthPoints[depthPoints.length - 1].tradeUsdValue * 1.1 : 500, 500);
        
        while (testVal >= minTest && testAmounts.length < 15) {
          testAmounts.push(testVal);
          testVal = Math.floor(testVal * 0.7); // 30% reduction each step
        }
        
        if (testAmounts.length > 0) {
          console.log(`   🔄 Trying ${testAmounts.length} safe amounts: ${testAmounts.slice(0, 5).map(formatUSD).join(', ')}...`);
          logs.push(`   🔄 Trying ${testAmounts.length} safe amounts...`);
          
          for (const testAmount of testAmounts) {
            // Skip if we already have this amount
            if (depthPoints.some(p => Math.abs(p.tradeUsdValue - testAmount) < testAmount * 0.05)) continue;
            
            try {
              let testTokenAmount = isBuy ? testAmount : (baselinePrice > 0 ? testAmount / baselinePrice : testAmount / 0.00001);
              const testRawAmount = Math.floor(testTokenAmount * Math.pow(10, quoteInputDecimals));
              
              if (testRawAmount <= 0 || testRawAmount > Number.MAX_SAFE_INTEGER) continue;
              
              await new Promise(resolve => setTimeout(resolve, 200));
              
              const testSlippage = testAmount >= 1000000 ? 500 : 100;
              const testQuote = await getQuote(quoteInputMint, quoteOutputMint, testRawAmount, testSlippage, 2);
              
              if (testQuote?.outAmount && testQuote?.inAmount) {
                const inRaw = isBuy ? testQuote.outAmount : testQuote.inAmount;
                const outRaw = isBuy ? testQuote.inAmount : testQuote.outAmount;
                const inReadable = parseFloat(inRaw) / Math.pow(10, inputDecimals);
                const outReadable = parseFloat(outRaw) / Math.pow(10, outputDecimals);
                
                if (inReadable > 0 && outReadable > 0) {
                  const price = outReadable / inReadable;
                  if (price > 0 && price < 1e10) {
                    const { priceImpact: impact, priceImpactSource: impactSource } = computePriceImpact(testQuote, price, baselinePrice);

                    depthPoints.push({
                      price,
                      amount: inReadable,
                      outputAmount: outReadable,
                      priceImpact: impact,
                      priceImpactSource: impactSource,
                      slippage: impact,
                      tradeUsdValue: testAmount,
                      slippageBpsUsed: testSlippage,
                      quoteSource: 'overflow_safe',
                      rawInputAmount: inRaw,
                      rawOutputAmount: outRaw,
                    });

                    const impactStr = impact != null ? `${impact.toFixed(2)}%` : 'n/a';
                    console.log(`   ✅ ${formatUSD(testAmount)}: impact ${impactStr}`);
                    logs.push(`   ✅ ${formatUSD(testAmount)}: impact ${impactStr}`);
                  }
                }
              }
            } catch (e) {
              // Continue to next amount
            }
          }
        }
        
        // Skip to next trade size since we've handled this one
        continue;
      }
      
      if (rawAmount <= 0) {
        const errorMsg = `Calculated token amount too small: ${formatAmount(tokenAmount)}`;
        console.warn(`⚠️ Skipping ${formatUSD(usdAmount)} - ${errorMsg}`);
        logs.push(`⚠️ Skipping ${formatUSD(usdAmount)} - ${errorMsg}`);
        errors.push({
          tradeSize: usdAmount,
          tradeSizeFormatted: formatUSD(usdAmount),
          error: errorMsg,
          statusCode: null,
          timestamp: new Date().toISOString()
        });
        continue;
      }
      
      const convertMsg = `   💰 Converting: ${formatUSD(usdAmount)} = ${formatAmount(tokenAmount)} tokens (raw: ${rawAmount.toLocaleString()})`;
      console.log(convertMsg);
      logs.push(convertMsg);
      
      // Check timeout before proceeding (but allow a bit of buffer for the actual request)
      const elapsed = Date.now() - calculationStartTime;
      const elapsedSeconds = (elapsed / 1000).toFixed(1);
      // Only stop if we're way over timeout (give 5 seconds buffer for the request itself)
      if (elapsed > MAX_CALCULATION_TIME + 5000) {
        const timeoutMsg = `⏱️ Timeout exceeded (${elapsedSeconds}s), stopping at ${formatUSD(usdAmount)}\n⚠️ MISSING TRADE SIZES: ${usdTradeSizes.slice(usdTradeSizes.indexOf(usdAmount)).map(s => formatUSD(s)).join(', ')}`;
        console.warn(timeoutMsg);
        logs.push(timeoutMsg);
        break;
      }
      // If we're close to timeout but not over, still try (request might be fast)
      if (elapsed > MAX_CALCULATION_TIME) {
        const approachingTimeoutMsg = `⏱️ Approaching timeout (${elapsedSeconds}s), but attempting ${formatUSD(usdAmount)} anyway...`;
        console.warn(approachingTimeoutMsg);
        logs.push(approachingTimeoutMsg);
      }
      
      // Extra delay for large amounts to avoid rate limits (only if we have time)
      if (usdAmount >= 1000000 && (MAX_CALCULATION_TIME - elapsed) > LARGE_AMOUNT_DELAY) {
        await new Promise(resolve => setTimeout(resolve, LARGE_AMOUNT_DELAY));
      }
      
      // Use more retries for large amounts to handle transient errors
      // Increase retries significantly for $50M+ to ensure we get these critical data points
      const retryCount = usdAmount >= 50000000 ? 5 : (usdAmount >= 10000000 ? 4 : 2);
      const quoteLog1 = `   🔄 Requesting quote for ${formatUSD(usdAmount)} with ${retryCount} retries...`;
      const quoteLog2 = `   📡 Input: ${quoteInputMint?.slice(0, 8)}..., Output: ${quoteOutputMint?.slice(0, 8)}..., Amount: ${rawAmount.toLocaleString()}`;
      console.log(quoteLog1);
      console.log(quoteLog2);
      logs.push(quoteLog1, quoteLog2);
      const quoteStartTime = Date.now();
      // We're measuring depth, not executing — pass a high slippage tolerance
      // (100%) so Jupiter never refuses a route just because impact > tolerance.
      // What we want is whatever-the-best-route-is, even when it's poor.
      const slippageBps = 10000;
      const quote = await getQuote(quoteInputMint, quoteOutputMint, rawAmount, slippageBps, retryCount);
      
      // Track warnings from quotes
      if (quote?.warning && !warnings.includes(quote.warning)) {
        warnings.push(quote.warning);
      }
      
      const quoteDuration = ((Date.now() - quoteStartTime) / 1000).toFixed(2);
      const quoteLog3 = `   ⏱️ Quote request completed in ${quoteDuration}s`;
      console.log(quoteLog3);
      logs.push(quoteLog3);

      if (quote?.outAmount && quote?.inAmount) {
        const unpacked = unpackQuote(quote, isBuy, inputDecimals, outputDecimals);
        if (!unpacked) {
          console.warn(`⚠️ Quote unpack failed for ${formatUSD(usdAmount)} (invalid amounts/price)`);
          continue;
        }

        // First successful quote sets the baseline price (used for token-amount math).
        if (!baselinePrice) {
          baselinePrice = unpacked.price;
          console.log(`✅ Using first successful quote as baseline price: ${baselinePrice.toFixed(6)}`);
        }

        const { priceImpact, priceImpactSource } = computePriceImpact(quote, unpacked.price, baselinePrice);
        if (priceImpactSource === 'jupiter') {
          console.log(`📊 priceImpact (jupiter): ${priceImpact.toFixed(4)}%`);
        } else if (priceImpactSource === 'fallback') {
          console.warn(`⚠️ priceImpact (fallback): ${priceImpact.toFixed(4)}% — Jupiter priceImpactPct missing for ${formatUSD(usdAmount)}`);
        } else {
          console.warn(`⚠️ priceImpact unavailable for ${formatUSD(usdAmount)} (no Jupiter value, no baseline)`);
        }

        const { inputAmountRaw, outputAmountRaw, inputAmountReadable, outputAmountReadable, price } = unpacked;
        const slippage = priceImpact;

        // Validate price impact is reasonable (warn if extreme, but don't skip — outlier filter handles it).
        if (priceImpact != null && priceImpact > 1000) {
          console.warn(`⚠️ Extreme price impact detected: ${priceImpact.toFixed(2)}% for ${formatUSD(usdAmount)}`);
        }
        
        // Validate that amounts are monotonically increasing (for cumulative calculation)
        if (depthPoints.length > 0) {
          const lastPoint = depthPoints[depthPoints.length - 1];
          if (inputAmountReadable < lastPoint.amount * 0.9) {
            console.warn(`⚠️ Trade amount decreased: ${formatAmount(inputAmountReadable)} < ${formatAmount(lastPoint.amount)} for ${formatUSD(usdAmount)}`);
          }
        }

        // Store the fixed USD trade size we tested
        // This is the target USD value we wanted to test (e.g., $1000)
        // The actual token amounts were calculated from this USD value
        const tradeUsdValue = usdAmount;

        depthPoints.push({
          price,
          amount: inputAmountReadable,
          outputAmount: outputAmountReadable,
          priceImpact,
          priceImpactSource,
          slippage,
          tradeUsdValue,
          slippageBpsUsed: slippageBps,
          quoteSource: 'main',
          rawInputAmount: inputAmountRaw,
          rawOutputAmount: outputAmountRaw,
        });

        const successMsg = `✅ ${formatUSD(usdAmount)}: ${formatAmount(inputAmountReadable)} -> ${formatAmount(outputAmountReadable)}, price impact: ${priceImpact != null ? priceImpact.toFixed(2) + '%' : 'n/a'}`;
        console.log(successMsg);
        logs.push(successMsg);
        
        // Reset consecutive failures on success
        consecutiveFailures = 0;
      } else {
        const invalidMsg = `⚠️ Invalid quote response for ${formatUSD(usdAmount)}: ${quote ? 'Missing outAmount/inAmount' : 'No quote data'}`;
        console.warn(invalidMsg);
        logs.push(invalidMsg);
        errors.push({
          tradeSize: usdAmount,
          tradeSizeFormatted: formatUSD(usdAmount),
          error: quote ? 'Missing outAmount/inAmount in quote response' : 'No quote data returned',
          statusCode: null,
          timestamp: new Date().toISOString()
        });
      }
    } catch (error) {
      const errorMsg = error.response?.data?.error || error.response?.data?.message || error.message || 'Unknown error';
      const errorCode = error.response?.data?.errorCode;
      const statusCode = error.response?.status;
      const fullErrorData = error.response?.data;
      
      // Check for "Invalid inputMint" - means Jupiter doesn't support this token at all
      // Exit immediately to save time (no point trying other sizes)
      if (errorMsg?.includes('Invalid inputMint') || errorMsg?.includes('Invalid mint') || errorCode === 'INVALID_INPUT_MINT') {
        const invalidMintMsg = `❌ Token not supported by Jupiter: ${errorMsg}. Exiting early.`;
        console.error(invalidMintMsg);
        logs.push(invalidMintMsg);
        errors.push({
          tradeSize: usdAmount,
          tradeSizeFormatted: formatUSD(usdAmount),
          error: errorMsg,
          errorCode: errorCode,
          statusCode: statusCode,
          timestamp: new Date().toISOString()
        });
        break; // Exit immediately - no point trying other sizes
      }
      
      // Check if this is a routing/liquidity error that might benefit from trying smaller amounts
      // Jupiter's frontend handles any routing error by trying progressively smaller amounts
      // This matches Jupiter's behavior: when large trades fail, try smaller amounts
      const isRoutingError = 
        errorCode === 'ROUTE_PLAN_DOES_NOT_CONSUME_ALL_THE_AMOUNT' ||
        errorMsg?.includes('does not consume all the amount') ||
        errorMsg?.toLowerCase().includes('no route') ||
        errorMsg?.toLowerCase().includes('cannot route') ||
        errorMsg?.toLowerCase().includes('insufficient liquidity') ||
        errorMsg?.toLowerCase().includes('liquidity') ||
        (statusCode === 400 && usdAmount >= 10000000); // For large amounts, 400 often means routing issue
      
      // Skip binary search for small trades if we already have failures - saves time
      if (isRoutingError && usdAmount < 1000000 && consecutiveFailures >= 3) {
        const skipMsg = `⏭️ Skipping binary search for ${formatUSD(usdAmount)} - too many failures already`;
        console.log(skipMsg);
        logs.push(skipMsg);
      } else if (isRoutingError) {
        // Handle routing errors by trying progressively smaller amounts
        // This matches how Jupiter's frontend handles tokens not in the official list
        const partialFillMsg = `⚠️ Jupiter cannot route ${formatUSD(usdAmount)} - ${errorMsg}`;
        console.warn(partialFillMsg);
        logs.push(partialFillMsg);
        
        // For large amounts ($10M+), try progressively smaller amounts to find maximum routable amount
        // This matches Jupiter's frontend behavior: when routing fails, try smaller amounts
        // Tokens not in Jupiter's official list often fail at large amounts but work at smaller sizes
        if (usdAmount >= 10000000) {
          const trySmallerMsg = `   💡 Attempting to find maximum routable amount by trying smaller sizes...`;
          console.log(trySmallerMsg);
          logs.push(trySmallerMsg);
          
          // Use true binary search to find maximum routable amount quickly
          // This is much faster than linear search through many amounts
          let low = 0;
          let high = usdAmount;
          let maxWorkingAmount = 0;
          let foundWorkingAmount = false;
          const minStep = usdAmount >= 50000000 ? 1000000 : 500000; // $1M for $50M+, $500K for $10M+
          const maxIterations = 8; // Limit binary search to 8 iterations max (finds answer in log2 time)
          let iterations = 0;
          
          // Binary search to find maximum routable amount
          while (high - low > minStep && iterations < maxIterations) {
            iterations++;
            const mid = Math.floor((low + high) / 2);
            
            // Skip if we've already tested this amount or it's too close to what we've tested
            const alreadyTested = depthPoints.some(p => Math.abs(p.tradeUsdValue - mid) < minStep);
            if (alreadyTested) {
              // If already tested and it worked, move low up; if failed, move high down
              const existingPoint = depthPoints.find(p => Math.abs(p.tradeUsdValue - mid) < minStep);
              if (existingPoint && existingPoint.price > 0) {
                low = mid;
                maxWorkingAmount = Math.max(maxWorkingAmount, mid);
              } else {
                high = mid;
              }
              continue;
            }
            
            // Try the mid amount
            try {
              let testTokenAmount;
              if (isBuy) {
                testTokenAmount = mid;
              } else {
                testTokenAmount = baselinePrice && baselinePrice > 0 
                  ? mid / baselinePrice 
                  : mid / 100;
              }
              
              const testRawAmount = Math.floor(testTokenAmount * Math.pow(10, quoteInputDecimals));
              
              if (testRawAmount <= 0) {
                high = mid;
                continue;
              }
              
              const tryMsg = `   🔄 Binary search (${iterations}/${maxIterations}): Trying ${formatUSD(mid)} (range: ${formatUSD(low)} - ${formatUSD(high)})...`;
              console.log(tryMsg);
              logs.push(tryMsg);
              
              // Reduced delay for binary search
              await new Promise(resolve => setTimeout(resolve, 50));
              
              // Use high slippage for finding max liquidity
              const testSlippageBps = usdAmount >= 50000000 ? 10000 : (usdAmount >= 10000000 ? 5000 : 500);
              const testQuote = await getQuote(quoteInputMint, quoteOutputMint, testRawAmount, testSlippageBps, 2);
              
              if (testQuote?.outAmount && testQuote?.inAmount) {
                // This amount works - try higher
                low = mid;
                maxWorkingAmount = Math.max(maxWorkingAmount, mid);
                foundWorkingAmount = true;
                
                // Process this working amount
                const inputAmountRaw = isBuy ? testQuote.outAmount : testQuote.inAmount;
                const outputAmountRaw = isBuy ? testQuote.inAmount : testQuote.outAmount;
                
                const inputAmountReadable = parseFloat(inputAmountRaw) / Math.pow(10, inputDecimals);
                const outputAmountReadable = parseFloat(outputAmountRaw) / Math.pow(10, outputDecimals);
                
                if (isFinite(inputAmountReadable) && inputAmountReadable > 0 && 
                    isFinite(outputAmountReadable) && outputAmountReadable > 0) {
                  const price = outputAmountReadable / inputAmountReadable;
                  
                  if (isFinite(price) && price > 0 && price < 1e10) {
                    const { priceImpact, priceImpactSource } = computePriceImpact(testQuote, price, baselinePrice);

                    // Check if we already have this trade size to avoid duplicates
                    const existingPoint = depthPoints.find(p => Math.abs(p.tradeUsdValue - mid) < 1000);
                    if (!existingPoint) {
                      depthPoints.push({
                        price,
                        amount: inputAmountReadable,
                        outputAmount: outputAmountReadable,
                        priceImpact,
                        priceImpactSource,
                        slippage: priceImpact,
                        tradeUsdValue: mid,
                        slippageBpsUsed: testSlippageBps,
                        quoteSource: 'binary',
                        rawInputAmount: inputAmountRaw,
                        rawOutputAmount: outputAmountRaw,
                      });

                      const impactStr = priceImpact != null ? `${priceImpact.toFixed(2)}%` : 'n/a';
                      const successMsg = `   ✅ Found working amount: ${formatUSD(mid)}, price impact: ${impactStr}`;
                      console.log(successMsg);
                      logs.push(successMsg);
                    }
                  }
                }
              } else {
                // This amount doesn't work - try lower
                high = mid;
              }
            } catch (e) {
              // Error means this amount doesn't work - try lower
              high = mid;
            }
          }
          
          // Binary search completed - check results
          if (!foundWorkingAmount) {
            const noRouteMsg = `   ❌ Could not find any routable amount for ${formatUSD(usdAmount)}`;
            console.error(noRouteMsg);
            logs.push(noRouteMsg);
            // If we couldn't find any working amount, this token likely has very limited liquidity
            // Set a conservative maximum to avoid wasting time on larger sizes
            if (globalMaxFoundThroughBinarySearch === 0) {
              // Only set if we haven't found a max yet - use the largest successful trade size we've tested
              const largestSuccessful = depthPoints.length > 0 
                ? Math.max(...depthPoints.map(p => p.tradeUsdValue))
                : 0;
              if (largestSuccessful > 0) {
                globalMaxFoundThroughBinarySearch = largestSuccessful;
                console.log(`   📊 Setting conservative max liquidity: ${formatUSD(globalMaxFoundThroughBinarySearch)}`);
              }
            }
          } else if (maxWorkingAmount > 0) {
            // Update global maximum found through binary search
            // This allows us to skip larger trade sizes in future iterations
            globalMaxFoundThroughBinarySearch = Math.max(globalMaxFoundThroughBinarySearch, maxWorkingAmount);
            // If we found a working amount, try to find the maximum by searching upward
            // Binary search between maxWorkingAmount and usdAmount to find exact maximum
            const maxFoundMsg = `   📊 Maximum routable amount found: ${formatUSD(maxWorkingAmount)}`;
            console.log(maxFoundMsg);
            logs.push(maxFoundMsg);
            
              // Try amounts between maxWorkingAmount and usdAmount to find exact maximum
              if (usdAmount > maxWorkingAmount) {
                const searchUpMsg = `   🔍 Searching upward from ${formatUSD(maxWorkingAmount)} to find exact maximum...`;
                console.log(searchUpMsg);
                logs.push(searchUpMsg);
                
                // Skip the upward binary search if we already found a good amount
                // The initial binary search should have found the maximum already
                // Only do upward search if we have time and the gap is significant
                if (usdAmount - maxWorkingAmount < 2000000) {
                  // Gap is less than $2M, skip upward search to save time
                  const skipMsg = `   ⏭️ Skipping upward search - gap is only ${formatUSD(usdAmount - maxWorkingAmount)}`;
                  console.log(skipMsg);
                  logs.push(skipMsg);
                } else {
                  // Binary search to find exact maximum between maxWorkingAmount and usdAmount
                  // Limit iterations to avoid taking too long
                  let low = maxWorkingAmount;
                  // Cap the upward search at 3x the working amount to avoid wasting time
                  // If $625K works but $10M fails, only search up to ~$2M, not $10M
                  let high = Math.min(usdAmount, maxWorkingAmount * 3);
                  
                  if (high < usdAmount) {
                    const capMsg = `   📊 Capping upward search at ${formatUSD(high)} (3x working amount) instead of ${formatUSD(usdAmount)}`;
                    console.log(capMsg);
                    logs.push(capMsg);
                  }
                  
                  let bestAmount = maxWorkingAmount;
                  const minStep = 500000; // $500K minimum step size (increased from $100K for speed)
                  const maxUpwardIterations = 5; // Limit to 5 iterations max
                  let upwardIterations = 0;
                
                // Try amounts in smaller increments, using binary search approach
                while (high - low > minStep && upwardIterations < maxUpwardIterations) {
                  upwardIterations++;
                const mid = Math.floor((low + high) / 2);
                
                // Skip if we've already tested this amount
                const alreadyTested = depthPoints.some(p => Math.abs(p.tradeUsdValue - mid) < 1000);
                if (alreadyTested) {
                  // If already tested and it worked, move low up
                  low = mid;
                  continue;
                }
                
                try {
                  let testTokenAmount;
                  if (isBuy) {
                    testTokenAmount = mid;
                  } else {
                    testTokenAmount = baselinePrice && baselinePrice > 0 
                      ? mid / baselinePrice 
                      : mid / 100;
                  }
                  
                  const testRawAmount = Math.floor(testTokenAmount * Math.pow(10, quoteInputDecimals));
                  if (testRawAmount <= 0) {
                    high = mid;
                    continue;
                  }
                  
                  const tryUpwardMsg = `   🔄 Binary search: Trying ${formatUSD(mid)} (range: ${formatUSD(low)} - ${formatUSD(high)})...`;
                  console.log(tryUpwardMsg);
                  logs.push(tryUpwardMsg);
                  
                  await new Promise(resolve => setTimeout(resolve, 50));
                  
                  const testSlippageBps = usdAmount >= 50000000 ? 10000 : (usdAmount >= 10000000 ? 5000 : 500);
                  const testQuote = await getQuote(quoteInputMint, quoteOutputMint, testRawAmount, testSlippageBps, 2);
                  
                  if (testQuote?.outAmount && testQuote?.inAmount) {
                    const testInputRaw = isBuy ? testQuote.outAmount : testQuote.inAmount;
                    const testOutputRaw = isBuy ? testQuote.inAmount : testQuote.outAmount;
                    
                    const testInputReadable = parseFloat(testInputRaw) / Math.pow(10, inputDecimals);
                    const testOutputReadable = parseFloat(testOutputRaw) / Math.pow(10, outputDecimals);
                    
                    if (isFinite(testInputReadable) && testInputReadable > 0 && 
                        isFinite(testOutputReadable) && testOutputReadable > 0) {
                      const testPrice = testOutputReadable / testInputReadable;
                      
                      if (isFinite(testPrice) && testPrice > 0 && testPrice < 1e10) {
                        const { priceImpact: testPriceImpact, priceImpactSource: testImpactSource } = computePriceImpact(testQuote, testPrice, baselinePrice);

                        depthPoints.push({
                          price: testPrice,
                          amount: testInputReadable,
                          outputAmount: testOutputReadable,
                          priceImpact: testPriceImpact,
                          priceImpactSource: testImpactSource,
                          slippage: testPriceImpact,
                          tradeUsdValue: mid,
                          slippageBpsUsed: testSlippageBps,
                          quoteSource: 'binary_up',
                          rawInputAmount: testInputRaw,
                          rawOutputAmount: testOutputRaw,
                        });

                        const impactStr = testPriceImpact != null ? `${testPriceImpact.toFixed(2)}%` : 'n/a';
                        const upwardSuccessMsg = `   ✅ Found working amount: ${formatUSD(mid)}, price impact: ${impactStr}`;
                        console.log(upwardSuccessMsg);
                        logs.push(upwardSuccessMsg);

                        bestAmount = mid;
                        low = mid; // This amount works, try higher
                      } else {
                        high = mid; // Invalid price, try lower
                      }
                    } else {
                      high = mid; // Invalid amounts, try lower
                    }
                  } else {
                    high = mid; // Quote failed, try lower
                  }
                } catch (testError) {
                  // This amount doesn't work, try lower
                  high = mid;
                  const testFailMsg = `   ❌ ${formatUSD(mid)} failed, trying lower amounts...`;
                  console.log(testFailMsg);
                  logs.push(testFailMsg);
                }
              }
              
              if (bestAmount > maxWorkingAmount) {
                const finalMaxMsg = `   🎯 Final maximum liquidity: ${formatUSD(bestAmount)}`;
                console.log(finalMaxMsg);
                logs.push(finalMaxMsg);
                // Update global maximum with the refined amount from upward search
                globalMaxFoundThroughBinarySearch = Math.max(globalMaxFoundThroughBinarySearch, bestAmount);
              } else {
                const maxReachedMsg = `   🎯 Maximum liquidity reached at ${formatUSD(maxWorkingAmount)}`;
                console.log(maxReachedMsg);
                logs.push(maxReachedMsg);
              }
            }
          }
        }
        
        // Store error but don't treat it as fatal
        errors.push({
          tradeSize: usdAmount,
          tradeSizeFormatted: formatUSD(usdAmount),
          error: errorMsg,
          errorCode: errorCode,
          statusCode: statusCode,
          timestamp: new Date().toISOString()
        });
        
        // Continue to next amount
        const skipMsg = `⏭️ Skipping ${formatUSD(usdAmount)} due to routing limitation, continuing to next trade size...`;
        console.log(skipMsg);
        logs.push(skipMsg);
        continue; // Skip to next iteration
      }
      
      // Log detailed error info for other errors
      if (statusCode === 429) {
        const rateLimitMsg = `⚠️ Rate limited for ${formatUSD(usdAmount)} - exhausted all retries`;
        console.error(rateLimitMsg);
        logs.push(rateLimitMsg);
      } else if (statusCode >= 400) {
        const apiErrorMsg = `❌ API error ${statusCode} for ${formatUSD(usdAmount)}: ${errorMsg}`;
        console.error(apiErrorMsg);
        logs.push(apiErrorMsg);
        
        // For large amounts, log more details
        if (usdAmount >= 10000000) {
          const errorDetails = {
            statusCode,
            error: errorMsg,
            errorCode: errorCode,
            fullError: fullErrorData ? JSON.stringify(fullErrorData) : 'N/A',
            inputMint: quoteInputMint ? quoteInputMint.slice(0, 8) : inputMint?.slice(0, 8),
            outputMint: quoteOutputMint ? quoteOutputMint.slice(0, 8) : outputMint?.slice(0, 8),
            rawAmount: rawAmount ? rawAmount.toLocaleString() : 'N/A',
            tokenAmount: rawAmount ? (rawAmount / Math.pow(10, quoteInputDecimals)).toFixed(2) : 'N/A'
          };
          const criticalMsg = `   ⚠️ CRITICAL: Large trade size failed. Error details: ${JSON.stringify(errorDetails, null, 2)}`;
          console.error(criticalMsg);
          logs.push(criticalMsg);
          
          // Check if it's a liquidity/routing issue
          if (errorMsg?.toLowerCase().includes('route') || 
              errorMsg?.toLowerCase().includes('liquidity') ||
              errorMsg?.toLowerCase().includes('insufficient') ||
              statusCode === 400) {
            const liquidityMsg = `   💡 Likely cause: Insufficient liquidity on Jupiter for ${formatUSD(usdAmount)} trade size`;
            console.warn(liquidityMsg);
            logs.push(liquidityMsg);
          }
        }
      } else {
        const failMsg = `❌ Failed to get quote for ${formatUSD(usdAmount)}: ${errorMsg}`;
        console.error(failMsg);
        logs.push(failMsg);
      }
      // Continue to next amount - don't fail the entire request
      // Note: We skip this amount but will try the next one
      // Log which amount we're skipping for debugging
      const skipMsg = `⏭️ Skipping ${formatUSD(usdAmount)} due to error, continuing to next trade size...`;
      console.log(skipMsg);
      logs.push(skipMsg);
      
      // For very large amounts ($50M+), this is concerning - log prominently
      if (usdAmount >= 50000000) {
        const criticalMsg = `🚨 WARNING: Failed to get quote for ${formatUSD(usdAmount)} - this is a critical data point!`;
        console.error(criticalMsg);
        logs.push(criticalMsg);
      }
      
      // Store error for debugging
      errors.push({
        tradeSize: usdAmount,
        tradeSizeFormatted: formatUSD(usdAmount),
        error: errorMsg,
        statusCode: statusCode,
        timestamp: new Date().toISOString()
      });
    }
  }
    } finally {
      if (__isProbeIteration && !gridExtended) {
        const probePoint = depthPoints.find(p => p.tradeUsdValue === PROBE_USD);
        const probeImpact = probePoint?.priceImpact;
        const tier = pickTier(probeImpact);
        const newSizes = TIER_GRIDS[tier].filter(s => !usdTradeSizes.includes(s));
        usdTradeSizes.push(...newSizes);
        gridExtended = true;
        const tierMsg = `📊 Tier: ${tier} (probe ${probePoint && probeImpact != null ? probeImpact.toFixed(4) + '%' : 'failed'}). Extending grid with ${newSizes.length} sizes: ${newSizes.map(formatUSD).join(', ')}`;
        console.log(tierMsg);
        logs.push(tierMsg);
      }
    }
  } // End of for loop over usdTradeSizes

  // ── Cliff-refinement pass ─────────────────────────────────────────────
  // The adaptive grid samples 6 sizes per token, sized to the token's depth tier.
  // For tokens whose real impact-cliff lands BETWEEN two adjacent sampled sizes
  // (e.g. PYUSD: $5M=0.02%, $20M=44% — the 15% threshold lives at ~$10–13M but
  // we have no data point there), the grid alone gives a coarse picture. Insert
  // up to 2 binary-search probes per cliff so the chart, table, and the
  // max-at-X% interpolation all see real measurements at the threshold.
  const TARGET_THRESHOLD_PCT = 15;       // cliff target (matches default UI threshold)
  const MAX_PROBES_PER_GAP = 2;
  const MIN_GAP_RATIO = 2;               // only refine if the size gap is ≥ 2× wide
  {
    const cleanSorted = depthPoints
      .filter(p => !p.flagged && p.priceImpact != null && Number.isFinite(p.priceImpact))
      .sort((a, b) => a.tradeUsdValue - b.tradeUsdValue);

    const refineQuoteInputMint = isBuy ? outputMint : inputMint;
    const refineQuoteOutputMint = isBuy ? inputMint : outputMint;

    for (let i = 0; i < cleanSorted.length - 1; i++) {
      const lo = cleanSorted[i];
      const hi = cleanSorted[i + 1];
      // Only refine when the cliff actually crosses the target threshold.
      if (lo.priceImpact >= TARGET_THRESHOLD_PCT) continue;
      if (hi.priceImpact <= TARGET_THRESHOLD_PCT) continue;
      // And only when the size gap is wide enough to be worth a probe.
      if (hi.tradeUsdValue / lo.tradeUsdValue < MIN_GAP_RATIO) continue;

      let low = lo.tradeUsdValue;
      let high = hi.tradeUsdValue;
      const refineMsg = `🎯 Cliff between ${formatUSD(low)} (${lo.priceImpact.toFixed(2)}%) and ${formatUSD(high)} (${hi.priceImpact.toFixed(2)}%) — refining to find ${TARGET_THRESHOLD_PCT}% threshold`;
      console.log(refineMsg);
      logs.push(refineMsg);

      for (let probe = 0; probe < MAX_PROBES_PER_GAP; probe++) {
        // Geometric mean — log-uniform spacing matches how depth curves behave.
        const mid = Math.round(Math.sqrt(low * high));
        // Skip if we'd land on top of an existing sampled size.
        if (depthPoints.some(p => Math.abs(p.tradeUsdValue - mid) < mid * 0.05)) break;
        if (mid <= 0 || !Number.isFinite(mid)) break;

        const tokenAmount = isBuy ? mid : (baselinePrice && baselinePrice > 0 ? mid / baselinePrice : mid);
        const rawAmount = Math.floor(tokenAmount * Math.pow(10, quoteInputDecimals));
        if (rawAmount <= 0 || rawAmount > Number.MAX_SAFE_INTEGER) break;

        try {
          const refineQuote = await getQuote(refineQuoteInputMint, refineQuoteOutputMint, rawAmount, 500, 2);
          if (refineQuote?.warning && !warnings.includes(refineQuote.warning)) {
            warnings.push(refineQuote.warning);
          }
          const unpacked = unpackQuote(refineQuote, isBuy, inputDecimals, outputDecimals);
          if (!unpacked) {
            // Quote came back malformed — narrow the bracket toward the bad side and try again.
            high = mid;
            continue;
          }
          const { priceImpact, priceImpactSource } = computePriceImpact(refineQuote, unpacked.price, baselinePrice);

          depthPoints.push({
            price: unpacked.price,
            amount: unpacked.inputAmountReadable,
            outputAmount: unpacked.outputAmountReadable,
            priceImpact,
            priceImpactSource,
            slippage: priceImpact,
            tradeUsdValue: mid,
            slippageBpsUsed: 500,
            requoted: false,
            quoteSource: 'cliff_refine',
            rawInputAmount: unpacked.inputAmountRaw,
            rawOutputAmount: unpacked.outputAmountRaw,
          });

          const okMsg = `   ✅ Refine probe ${formatUSD(mid)}: impact ${priceImpact != null ? priceImpact.toFixed(2) + '%' : 'n/a'}`;
          console.log(okMsg);
          logs.push(okMsg);

          // Narrow the bracket and probe again if needed.
          if (priceImpact != null && priceImpact < TARGET_THRESHOLD_PCT) {
            low = mid;
          } else {
            high = mid;
          }
        } catch (err) {
          const errMsg = `   ⚠️ Refine probe ${formatUSD(mid)} errored: ${err.message}`;
          console.warn(errMsg);
          logs.push(errMsg);
          high = mid;
        }
      }
    }
  }
  // ── End cliff-refinement pass ─────────────────────────────────────────

  // Log final status with detailed breakdown
  console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
  console.log(`📊 CALCULATION COMPLETE`);
  console.log(`   Total trade sizes tested: ${usdTradeSizes.length}`);
  console.log(`   Successful data points: ${depthPoints.length}`);
  console.log(`   Errors encountered: ${errors.length}`);
  console.log(`   Expected: ${usdTradeSizes.map(s => formatUSD(s)).join(', ')}`);
  
  const collectedSizes = depthPoints.map(p => p.tradeUsdValue).sort((a, b) => a - b);
  console.log(`   Collected: ${collectedSizes.map(s => formatUSD(s)).join(', ')}`);
  
  if (depthPoints.length < usdTradeSizes.length) {
    const missingSizes = usdTradeSizes.filter(size => 
      !depthPoints.some(point => point.tradeUsdValue === size)
    );
    if (missingSizes.length > 0) {
      console.warn(`\n⚠️ MISSING TRADE SIZES (${missingSizes.length}):`);
      missingSizes.forEach(size => {
        console.warn(`   ❌ ${formatUSD(size)} - NOT COLLECTED`);
        // Show error details if available
        const error = errors.find(e => e.tradeSize === size);
        if (error) {
          console.warn(`      Error: ${error.error} (Status: ${error.statusCode || 'N/A'})`);
        } else {
          console.warn(`      No error logged - may have been skipped silently`);
        }
      });
    }
  } else {
    console.log(`   ✅ All trade sizes collected successfully!`);
  }
  
  if (errors.length > 0) {
    console.log(`\n📋 ERROR SUMMARY:`);
    errors.forEach(err => {
      console.log(`   ${err.tradeSizeFormatted}: ${err.error} (${err.statusCode || 'N/A'})`);
    });
  }
  console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`);
  
  const endTime = Date.now();
  const totalTime = (endTime - calculationStartTime) / 1000;
  
  // Sort by trade size so neighbor-comparison heuristics line up.
  depthPoints.sort((a, b) => a.tradeUsdValue - b.tradeUsdValue);

  // Sanity-check each point in isolation (extreme values, bad prices).
  depthPoints.forEach((point) => {
    if (point.priceImpact != null && point.priceImpact > 1000) {
      console.warn(`⚠️ Extreme price impact: ${point.priceImpact.toFixed(2)}% for ${formatUSD(point.tradeUsdValue)}`);
    }
    if (point.price <= 0 || !isFinite(point.price) || point.price > 1e10) {
      console.warn(`⚠️ Invalid price: ${point.price} for ${formatUSD(point.tradeUsdValue)}`);
    }
  });

  // Flag outliers (e.g. Jupiter Ultra returning a junk route at one specific size).
  // We don't drop them — keeps the raw data forensically intact — but downstream
  // consumers (scheduler, history endpoint) skip flagged points when computing metrics.
  const flaggedCount = flagOutliers(depthPoints);
  if (flaggedCount > 0) {
    console.warn(`⚠️ Flagged ${flaggedCount} outlier point(s):`);
    for (const p of depthPoints) {
      if (p.flagged) console.warn(`   ${formatUSD(p.tradeUsdValue)} — ${p.flagReason}`);
    }
  }

  if (totalTime >= MAX_CALCULATION_TIME / 1000) {
    console.warn(`⏱️ Calculation reached time limit (${(MAX_CALCULATION_TIME / 1000).toFixed(0)}s). Returning ${depthPoints.length} points collected.`);
  } else {
    console.log(`\n✅ Liquidity depth calculation finished in ${totalTime.toFixed(2)} seconds. Collected ${depthPoints.length} points (${flaggedCount} flagged).`);
  }
  
  // Return both depth points and debug info
  return {
    depthPoints,
    logs,
    errors,
    warnings: warnings.length > 0 ? warnings : undefined
  };
}
