import { Router } from 'express';
import { calculateLiquidityDepth } from '../services/liquidityDepth.js';

const router = Router();

router.get('/', async (req, res) => {
  try {
    const { inputMint, outputMint, isBuy } = req.query;

    if (!inputMint || !outputMint) {
      return res.status(400).json({ error: 'Missing required parameters' });
    }

    const isBuyOrder = isBuy === 'true';
    console.log(`\n=== Starting liquidity depth calculation ===`);
    console.log(`Direction: ${isBuyOrder ? 'BUY' : 'SELL'}`);
    console.log(`Input: ${inputMint.slice(0, 8)}...`);
    console.log(`Output: ${outputMint.slice(0, 8)}...`);
    console.log(`Connecting to Jupiter API...`);

    const startTime = Date.now();
    const result = await calculateLiquidityDepth(inputMint, outputMint, isBuyOrder);
    // Handle both old format (array) and new format (object with depthPoints, logs, errors)
    const depth = Array.isArray(result) ? result : (result.depthPoints || []);
    const debugLogs = result.logs || [];
    const debugErrors = result.errors || [];
    const warnings = result.warnings || [];
    const duration = Date.now() - startTime;

    console.log(`=== Calculation complete ===`);
    console.log(`Duration: ${duration}ms`);
    console.log(`Points collected: ${depth.length}`);
    console.log(`Logs captured: ${debugLogs.length}`);
    console.log(`Errors captured: ${debugErrors.length}`);
    console.log(`===========================\n`);

    // Check if token is unsupported by Jupiter
    const hasInvalidMintError = debugErrors.some(err =>
      err.error?.includes('Invalid inputMint') ||
      err.error?.includes('Invalid mint') ||
      err.errorCode === 'INVALID_INPUT_MINT'
    );

    if (depth.length === 0) {
      console.warn('⚠️ No depth points collected. This could be due to:');
      console.warn('  1. Rate limiting from Jupiter API');
      console.warn('  2. No liquidity available for this pair');
      console.warn('  3. Invalid token addresses');
      console.warn('  4. Network connectivity issues');
    }

    // Get baseline price from the first successful depth point (smallest trade)
    // This represents the spot price before any price impact
    const baselinePrice = depth.length > 0 ? depth[0].price : null;

    // Include warnings if any were detected
    const responseData = {
      inputMint,
      outputMint,
      isBuy: isBuyOrder,
      depth,
      baselinePrice, // Add baseline price for frontend to always show spot price
      ...(warnings.length > 0 && { warning: warnings[0] }), // Include first warning (they're usually the same)
      metadata: {
        pointsCount: depth.length,
        calculationTime: `${duration}ms`,
        timestamp: new Date().toISOString(),
        warnings: warnings.length,
        warning: depth.length === 0 ? 'No liquidity data collected. Check server logs for details.' : null,
        tokenUnsupported: hasInvalidMintError
      },
      debug: {
        logs: debugLogs,
        errors: debugErrors
      }
    };

    res.json(responseData);
  } catch (error) {
    console.error('Error fetching liquidity depth:', error);
    res.status(500).json({
      error: error.message || 'Failed to calculate liquidity depth',
      details: error.code || 'Unknown error'
    });
  }
});

export default router;
