import { Router } from 'express';
import { axiosInstance, JUPITER_API_KEY, JUPITER_QUOTE_URL, JUPITER_ULTRA_API_URL, USD_STAR_MINT } from '../config.js';
import { getQuote } from '../services/quoteService.js';

const router = Router();

// Test token fetching endpoint
router.get('/test-tokens', async (req, res) => {
  try {
    console.log('Testing token fetching from Jupiter...');
    const endpoints = [
      'https://token.jup.ag/all',
      'https://token.jup.ag/strict',
      'https://api.jup.ag/tokens/v1/all',
    ];

    const results = [];
    for (const endpoint of endpoints) {
      try {
        const startTime = Date.now();
        const response = await axiosInstance.get(endpoint, {
          headers: {
            'Accept': 'application/json',
            'User-Agent': 'Solana-Liquidity-Depth/1.0'
          },
          timeout: 10000
        });
        const responseTime = Date.now() - startTime;

        let tokens = response.data;
        if (tokens && typeof tokens === 'object' && !Array.isArray(tokens)) {
          if (tokens.tokens) tokens = tokens.tokens;
          else tokens = Object.values(tokens);
        }

        results.push({
          endpoint,
          status: 'success',
          responseTime: `${responseTime}ms`,
          tokenCount: Array.isArray(tokens) ? tokens.length : 0,
          sample: Array.isArray(tokens) && tokens.length > 0 ? tokens[0] : null
        });
      } catch (error) {
        results.push({
          endpoint,
          status: 'error',
          error: error.message,
          code: error.code,
          statusCode: error.response?.status
        });
      }
    }

    res.json({ results });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Test function to compare Ultra API vs Standard Quote API for USD*
async function testUSDStarQuotes() {
  const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const testAmount = '1000000000'; // 1000 USD* (assuming 6 decimals)

  const results = {
    ultraApi: null,
    standardApi: null,
    comparison: null,
    errors: []
  };

  console.log('\n🧪 Testing USD* quotes with both APIs...\n');

  // Test Ultra API (current)
  try {
    console.log('1️⃣ Testing Ultra API (ultra-api.jup.ag/order)...');
    const ultraResponse = await axiosInstance.get(JUPITER_ULTRA_API_URL, {
      params: {
        inputMint: USD_STAR_MINT,
        outputMint: USDC_MINT,
        amount: testAmount,
        swapMode: 'ExactIn',
      },
      headers: {
        'Accept': 'application/json',
        ...(JUPITER_API_KEY && { 'x-api-key': JUPITER_API_KEY }),
      }
    });

    const ultraPriceImpact = ultraResponse.data.priceImpactPct
      ? Math.abs(parseFloat(ultraResponse.data.priceImpactPct) * 100)
      : (ultraResponse.data.priceImpact
          ? Math.abs(parseFloat(ultraResponse.data.priceImpact))
          : 'N/A');

    const ultraInAmount = parseFloat(ultraResponse.data.inAmount) / 1e6; // Convert to readable
    const ultraOutAmount = parseFloat(ultraResponse.data.outAmount) / 1e6;
    const ultraPrice = ultraOutAmount / ultraInAmount;

    results.ultraApi = {
      success: true,
      inAmount: ultraResponse.data.inAmount,
      outAmount: ultraResponse.data.outAmount,
      inAmountReadable: ultraInAmount.toFixed(6),
      outAmountReadable: ultraOutAmount.toFixed(6),
      price: ultraPrice.toFixed(6),
      priceImpactPct: typeof ultraPriceImpact === 'number' ? ultraPriceImpact.toFixed(4) : ultraPriceImpact,
      rawResponse: ultraResponse.data
    };

    console.log('   ✅ Ultra API Response:');
    console.log(`      Input: ${ultraInAmount.toFixed(6)} USD*`);
    console.log(`      Output: ${ultraOutAmount.toFixed(6)} USDC`);
    console.log(`      Price: 1 USD* = ${ultraPrice.toFixed(6)} USDC`);
    console.log(`      Price Impact: ${typeof ultraPriceImpact === 'number' ? ultraPriceImpact.toFixed(4) + '%' : ultraPriceImpact}`);
  } catch (error) {
    const errorMsg = error.response?.data?.error || error.message || 'Unknown error';
    results.ultraApi = {
      success: false,
      error: errorMsg,
      statusCode: error.response?.status
    };
    results.errors.push({ api: 'Ultra API', error: errorMsg });
    console.log('   ❌ Ultra API Error:', errorMsg);
  }

  // Test Standard Quote API
  try {
    console.log('\n2️⃣ Testing Standard Quote API (api.jup.ag/swap/v1/quote)...');
    const standardResponse = await axiosInstance.get(JUPITER_QUOTE_URL, {
      params: {
        inputMint: USD_STAR_MINT,
        outputMint: USDC_MINT,
        amount: testAmount,
        slippageBps: 50,
      },
      headers: {
        'Accept': 'application/json',
        ...(JUPITER_API_KEY && { 'x-api-key': JUPITER_API_KEY }),
      }
    });

    const standardPriceImpact = standardResponse.data.priceImpactPct
      ? Math.abs(parseFloat(standardResponse.data.priceImpactPct) * 100)
      : (standardResponse.data.priceImpact
          ? Math.abs(parseFloat(standardResponse.data.priceImpact))
          : 'N/A');

    const standardInAmount = parseFloat(standardResponse.data.inAmount) / 1e6;
    const standardOutAmount = parseFloat(standardResponse.data.outAmount) / 1e6;
    const standardPrice = standardOutAmount / standardInAmount;

    results.standardApi = {
      success: true,
      inAmount: standardResponse.data.inAmount,
      outAmount: standardResponse.data.outAmount,
      inAmountReadable: standardInAmount.toFixed(6),
      outAmountReadable: standardOutAmount.toFixed(6),
      price: standardPrice.toFixed(6),
      priceImpactPct: typeof standardPriceImpact === 'number' ? standardPriceImpact.toFixed(4) : standardPriceImpact,
      rawResponse: standardResponse.data
    };

    console.log('   ✅ Standard API Response:');
    console.log(`      Input: ${standardInAmount.toFixed(6)} USD*`);
    console.log(`      Output: ${standardOutAmount.toFixed(6)} USDC`);
    console.log(`      Price: 1 USD* = ${standardPrice.toFixed(6)} USDC`);
    console.log(`      Price Impact: ${typeof standardPriceImpact === 'number' ? standardPriceImpact.toFixed(4) + '%' : standardPriceImpact}`);

    // Compare results
    if (results.ultraApi && results.ultraApi.success && results.standardApi && results.standardApi.success) {
      console.log('\n📊 Comparison:');

      const ultraImpact = typeof results.ultraApi.priceImpactPct === 'number'
        ? results.ultraApi.priceImpactPct
        : parseFloat(results.ultraApi.priceImpactPct) || 0;
      const standardImpact = typeof results.standardApi.priceImpactPct === 'number'
        ? results.standardApi.priceImpactPct
        : parseFloat(results.standardApi.priceImpactPct) || 0;

      const priceDiff = Math.abs(parseFloat(results.ultraApi.price) - parseFloat(results.standardApi.price));
      const priceDiffPercent = (priceDiff / parseFloat(results.standardApi.price)) * 100;

      results.comparison = {
        priceDifference: priceDiff.toFixed(6),
        priceDifferencePercent: priceDiffPercent.toFixed(4),
        ultraPriceImpact: ultraImpact,
        standardPriceImpact: standardImpact,
        impactDifference: Math.abs(ultraImpact - standardImpact).toFixed(4)
      };

      console.log(`   Price Difference: ${priceDiffPercent.toFixed(4)}%`);
      console.log(`   Ultra API Price Impact: ${ultraImpact.toFixed(4)}%`);
      console.log(`   Standard API Price Impact: ${standardImpact.toFixed(4)}%`);

      if (ultraImpact > 100 && standardImpact < 5) {
        console.log('   ✅ Standard API shows accurate price impact!');
        console.log('   ⚠️  Ultra API shows erroneous price impact (>100%)');
        results.comparison.recommendation = 'Use Standard API for USD*';
      } else if (standardImpact > 100 && ultraImpact < 5) {
        console.log('   ✅ Ultra API shows accurate price impact!');
        console.log('   ⚠️  Standard API shows erroneous price impact (>100%)');
        results.comparison.recommendation = 'Use Ultra API for USD*';
      } else if (ultraImpact < 5 && standardImpact < 5) {
        console.log('   ✅ Both APIs show similar, accurate price impact');
        results.comparison.recommendation = 'Both APIs work correctly';
      } else {
        console.log('   ⚠️  Both APIs show high price impact - may need wallet context');
        results.comparison.recommendation = 'Both may need wallet balance verification';
      }
    }
  } catch (error) {
    const errorMsg = error.response?.data?.error || error.message || 'Unknown error';
    results.standardApi = {
      success: false,
      error: errorMsg,
      statusCode: error.response?.status
    };
    results.errors.push({ api: 'Standard API', error: errorMsg });
    console.log('   ❌ Standard API Error:', errorMsg);
  }

  console.log('\n');
  return results;
}

// Test endpoint to compare USD* quotes between Ultra and Standard APIs
router.get('/test-usd-star', async (req, res) => {
  try {
    const results = await testUSDStarQuotes();
    res.json({
      success: true,
      message: 'USD* API comparison test completed',
      results
    });
  } catch (error) {
    res.status(500).json({
      error: error.message || 'Failed to test USD* quotes',
      details: error.response?.data || 'No additional details'
    });
  }
});

// Test endpoint to verify quote API is working
router.get('/test-quote', async (req, res) => {
  try {
    const { inputMint, outputMint, amount } = req.query;

    if (!inputMint || !outputMint || !amount) {
      return res.status(400).json({
        error: 'Missing parameters',
        example: '/api/test-quote?inputMint=So11111111111111111111111111111111111111112&outputMint=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&amount=1000000000'
      });
    }

    const quote = await getQuote(inputMint, outputMint, amount);
    res.json({
      success: true,
      quote,
      inputMint,
      outputMint,
      amount
    });
  } catch (error) {
    res.status(500).json({
      error: error.message || 'Failed to fetch quote',
      details: error.response?.data || 'No additional details'
    });
  }
});

export default router;
