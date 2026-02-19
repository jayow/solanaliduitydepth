import { Router } from 'express';
import { getQuote } from '../services/quoteService.js';
import { JUPITER_QUOTE_URL, JUPITER_API_KEY } from '../config.js';

const router = Router();

router.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Jupiter API connectivity test endpoint
router.get('/api/jupiter-status', async (req, res) => {
  try {
    const testInputMint = 'So11111111111111111111111111111111111111112'; // SOL
    const testOutputMint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; // USDC
    const testAmount = '1000000000'; // 1 SOL

    console.log('Testing Jupiter API connectivity...');
    const startTime = Date.now();

    try {
      const quote = await getQuote(testInputMint, testOutputMint, testAmount);
      const responseTime = Date.now() - startTime;

      res.json({
        status: 'connected',
        jupiterApi: JUPITER_QUOTE_URL,
        apiKey: JUPITER_API_KEY ? 'configured' : 'not configured',
        responseTime: `${responseTime}ms`,
        testQuote: {
          inputMint: testInputMint,
          outputMint: testOutputMint,
          inAmount: quote.inAmount,
          outAmount: quote.outAmount,
        },
        message: 'Successfully connected to Jupiter API'
      });
    } catch (error) {
      const responseTime = Date.now() - startTime;
      const statusCode = error.response?.status;
      const errorMsg = error.response?.data?.error || error.message || 'Unknown error';
      const errorCode = error.code;

      // Handle rate limiting specifically
      if (statusCode === 429) {
        const retryAfter = error.response?.headers?.['retry-after'] || '60';
        return res.status(429).json({
          status: 'rate_limited',
          jupiterApi: JUPITER_QUOTE_URL,
          apiKey: JUPITER_API_KEY ? 'configured' : 'not configured',
          responseTime: `${responseTime}ms`,
          error: 'Rate limit exceeded',
          errorCode: 429,
          message: `Jupiter API rate limit reached. Please wait ${retryAfter} seconds before trying again.`,
          retryAfter: parseInt(retryAfter),
          suggestion: 'The API is temporarily rate-limited. Please wait a moment and try again, or reduce the number of requests.'
        });
      }

      res.status(statusCode || 500).json({
        status: 'error',
        jupiterApi: JUPITER_QUOTE_URL,
        apiKey: JUPITER_API_KEY ? 'configured' : 'not configured',
        responseTime: `${responseTime}ms`,
        error: errorMsg,
        errorCode: errorCode,
        statusCode: statusCode,
        message: `Failed to connect to Jupiter API: ${errorMsg}`
      });
    }
  } catch (error) {
    res.status(500).json({
      status: 'error',
      error: error.message || 'Unknown error',
      message: 'Failed to test Jupiter API connectivity'
    });
  }
});

export default router;
