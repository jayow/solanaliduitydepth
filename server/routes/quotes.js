import { Router } from 'express';
import { getQuote } from '../services/quoteService.js';

const router = Router();

router.get('/', async (req, res) => {
  try {
    const { inputMint, outputMint, amount, slippageBps } = req.query;

    if (!inputMint || !outputMint || !amount) {
      return res.status(400).json({ error: 'Missing required parameters' });
    }

    const quote = await getQuote(inputMint, outputMint, amount, slippageBps);

    // Return quote with warning if present
    res.json({
      quote: quote,
      warning: quote.warning || null,
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Failed to fetch quote' });
  }
});

export default router;
