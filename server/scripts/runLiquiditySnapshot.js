#!/usr/bin/env node
// Standalone script to run liquidity depth calculations locally.
// Usage:
//   node server/scripts/runLiquiditySnapshot.js              # All tokens
//   node server/scripts/runLiquiditySnapshot.js --token SOL   # Single token
//   node server/scripts/runLiquiditySnapshot.js --batch 0 --size 3  # Batch

// Load config (triggers dotenv, TLS override)
import '../config.js';

import { runScheduledDepthCalculations } from '../services/scheduler.js';
import { KNOWN_TOKENS } from '../config/knownTokens.js';

async function main() {
  const args = process.argv.slice(2);

  let batchIndex = 0;
  let batchSize = 0;
  let singleToken = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--token' && args[i + 1]) {
      singleToken = args[i + 1].toUpperCase();
      i++;
    } else if (args[i] === '--batch' && args[i + 1]) {
      batchIndex = parseInt(args[i + 1], 10);
      i++;
    } else if (args[i] === '--size' && args[i + 1]) {
      batchSize = parseInt(args[i + 1], 10);
      i++;
    }
  }

  let tokens = KNOWN_TOKENS;
  if (singleToken) {
    tokens = KNOWN_TOKENS.filter(t => t.symbol === singleToken);
    if (tokens.length === 0) {
      console.error(`Token "${singleToken}" not found in KNOWN_TOKENS.`);
      console.log(`Available tokens: ${KNOWN_TOKENS.map(t => t.symbol).join(', ')}`);
      process.exit(1);
    }
    console.log(`Running for single token: ${singleToken}`);
  }

  console.log(`\nStarting liquidity depth snapshot run...`);
  console.log(`Tokens: ${tokens.map(t => t.symbol).join(', ')}`);
  console.log(`Batch: ${batchIndex}, Size: ${batchSize || 'all'}\n`);

  const { results, summary } = await runScheduledDepthCalculations({
    batchIndex,
    batchSize,
    tokens,
  });

  console.log(`\nFinal Summary:`);
  console.log(JSON.stringify(summary, null, 2));

  for (const r of results) {
    const statusIcon = r.status === 'success' ? 'OK' : r.status === 'partial' ? 'PARTIAL' : 'FAIL';
    console.log(`  [${statusIcon}] ${r.token}: ${r.pointsCount || 0} points in ${((r.timeMs || 0) / 1000).toFixed(1)}s`);
  }

  process.exit(0);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
