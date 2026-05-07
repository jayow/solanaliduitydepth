// Core scheduler logic for running liquidity depth calculations across known tokens.
// Reusable between Vercel cron and local dev script.

import { calculateLiquidityDepth, applyStablePairFlags } from './liquidityDepth.js';
import { insertSnapshot } from './supabase.js';
import { KNOWN_TOKENS, USDC_MINT } from '../config/knownTokens.js';

// Run liquidity depth calculation for a single token and store the result
async function processToken(token) {
  const startTime = Date.now();
  console.log(`\n========================================`);
  console.log(`Processing ${token.symbol} (${token.mint.slice(0, 8)}...)`);
  console.log(`Direction: SELL ${token.symbol} -> USDC`);
  console.log(`========================================`);

  const snapshotData = {
    token_mint: token.mint,
    token_symbol: token.symbol,
    base_mint: USDC_MINT,
    direction: 'sell',
    snapshot_time: new Date().toISOString(),
  };

  try {
    const result = await calculateLiquidityDepth(token.mint, USDC_MINT, false);

    const depthPoints = Array.isArray(result) ? result : (result.depthPoints || []);
    const warnings = result.warnings || [];
    const errors = result.errors || [];
    const calculationTimeMs = Date.now() - startTime;

    // Stable-pair sanity check: every token in this snapshotter sells into USDC,
    // so outputAmount/tradeUsdValue should be ~1.0. Shared helper so the live
    // route can apply the same logic.
    applyStablePairFlags(depthPoints);

    // Headline metrics are computed over "clean" points only — points that aren't
    // flagged as outliers AND have a valid Jupiter-sourced price impact. This keeps
    // a single bad quote (e.g. Jupiter Ultra picking a junk route at one specific
    // size) from poisoning the time-series.
    const cleanPoints = depthPoints.filter(p => !p.flagged && p.priceImpact != null);
    const flaggedCount = depthPoints.filter(p => p.flagged).length;

    let status = 'success';
    if (depthPoints.length === 0) {
      status = 'error';
    } else if (errors.length > 0 || depthPoints.length < 5 || flaggedCount > 0) {
      status = 'partial';
    }

    const maxTradeUsd = cleanPoints.length > 0
      ? Math.max(...cleanPoints.map(p => p.tradeUsdValue))
      : 0;
    const maxPriceImpact = cleanPoints.length > 0
      ? Math.max(...cleanPoints.map(p => p.priceImpact))
      : 0;
    const baselinePrice = depthPoints.length > 0
      ? depthPoints[0].price
      : null;

    // Roll flagged points into warnings so they're visible in the time-series UI.
    const allWarnings = [...warnings];
    if (flaggedCount > 0) {
      allWarnings.unshift(`${flaggedCount} of ${depthPoints.length} depth points flagged as outliers (likely Jupiter routing artifacts)`);
    }

    Object.assign(snapshotData, {
      baseline_price: baselinePrice,
      depth_data: depthPoints,
      points_count: depthPoints.length,
      calculation_time_ms: calculationTimeMs,
      max_trade_usd: maxTradeUsd,
      max_price_impact: maxPriceImpact,
      status,
      warning: allWarnings.length > 0 ? allWarnings[0] : null,
      errors_json: errors.length > 0 ? errors : null,
    });

    const saved = await insertSnapshot(snapshotData);
    console.log(`Saved snapshot for ${token.symbol}: ${status}, ${depthPoints.length} points (${flaggedCount} flagged), ${(calculationTimeMs / 1000).toFixed(1)}s`);

    return { token: token.symbol, status, pointsCount: depthPoints.length, timeMs: calculationTimeMs, id: saved.id };
  } catch (error) {
    const calculationTimeMs = Date.now() - startTime;
    console.error(`FAILED to process ${token.symbol}:`, error.message);

    Object.assign(snapshotData, {
      baseline_price: null,
      depth_data: [],
      points_count: 0,
      calculation_time_ms: calculationTimeMs,
      max_trade_usd: 0,
      max_price_impact: 0,
      status: 'error',
      error_message: error.message,
    });

    try {
      await insertSnapshot(snapshotData);
    } catch (dbError) {
      console.error(`Failed to save error snapshot for ${token.symbol}:`, dbError.message);
    }

    return { token: token.symbol, status: 'error', error: error.message, timeMs: calculationTimeMs };
  }
}

// Main entry point: run depth calculations for a batch of tokens
// Options:
//   batchIndex: which batch to process (0-based)
//   batchSize: how many tokens per batch (0 = all tokens)
//   tokens: override the token list (defaults to KNOWN_TOKENS)
export async function runScheduledDepthCalculations(options = {}) {
  const {
    batchIndex = 0,
    batchSize = 0,
    tokens = KNOWN_TOKENS,
  } = options;

  const totalTokens = tokens.length;
  const effectiveBatchSize = batchSize > 0 ? batchSize : totalTokens;
  const startIdx = batchIndex * effectiveBatchSize;
  const endIdx = Math.min(startIdx + effectiveBatchSize, totalTokens);

  if (startIdx >= totalTokens) {
    console.log(`Batch index ${batchIndex} is out of range (${totalTokens} tokens). Nothing to process.`);
    return { results: [], summary: { processed: 0, success: 0, partial: 0, error: 0 } };
  }

  const tokensToProcess = tokens.slice(startIdx, endIdx);
  console.log(`\n============================================================`);
  console.log(`SCHEDULED LIQUIDITY DEPTH CALCULATION`);
  console.log(`Batch ${batchIndex + 1}: tokens ${startIdx + 1}-${endIdx} of ${totalTokens}`);
  console.log(`Tokens: ${tokensToProcess.map(t => t.symbol).join(', ')}`);
  console.log(`Started at: ${new Date().toISOString()}`);
  console.log(`============================================================\n`);

  const runStartTime = Date.now();
  const results = [];

  for (const token of tokensToProcess) {
    const result = await processToken(token);
    results.push(result);
  }

  const totalTimeMs = Date.now() - runStartTime;
  const summary = {
    processed: results.length,
    success: results.filter(r => r.status === 'success').length,
    partial: results.filter(r => r.status === 'partial').length,
    error: results.filter(r => r.status === 'error').length,
    totalTimeMs,
    batchIndex,
    tokensRange: `${startIdx + 1}-${endIdx} of ${totalTokens}`,
  };

  console.log(`\n============================================================`);
  console.log(`BATCH COMPLETE`);
  console.log(`Processed: ${summary.processed} | Success: ${summary.success} | Partial: ${summary.partial} | Error: ${summary.error}`);
  console.log(`Total time: ${(totalTimeMs / 1000).toFixed(1)}s`);
  console.log(`============================================================\n`);

  return { results, summary };
}
