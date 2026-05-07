// Import config first (side effects: TLS override, dotenv loading)
import './config.js';

import express from 'express';
import cors from 'cors';
import { JUPITER_QUOTE_URL } from './config.js';

// Import route modules
import tokensRouter from './routes/tokens.js';
import quotesRouter from './routes/quotes.js';
import liquidityDepthRouter from './routes/liquidityDepth.js';
import healthRouter from './routes/health.js';
import testRouter from './routes/test.js';
import historyRouter from './routes/history.js';

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// Mount routes
app.use('/api/tokens', tokensRouter);
app.use('/api/quote', quotesRouter);
app.use('/api/liquidity-depth', liquidityDepthRouter);
app.use('/api/history', historyRouter);
app.use('/api', testRouter);
app.use(healthRouter);

// Export the app for Vercel serverless functions
export default app;

// Only start the server if not running on Vercel
if (process.env.VERCEL !== '1' && !process.env.VERCEL_ENV) {
  app.listen(PORT, '127.0.0.1', () => {
    console.log(`\n🚀 Server running on http://127.0.0.1:${PORT}`);
    console.log(`📡 Jupiter API: ${JUPITER_QUOTE_URL} (with API key)`);
    console.log(`🔗 Test endpoint: http://127.0.0.1:${PORT}/api/jupiter-status`);
    console.log(`\n`);
  });
}
