// Vercel Cron Job handler for scheduled liquidity depth calculations.
// Triggered hourly by Vercel Cron (configured in vercel.json).
// Security: Validates CRON_SECRET header to prevent unauthorized invocations.

export default async function handler(req, res) {
  try {
    // Verify the request is from Vercel Cron
    const authHeader = req.headers['authorization'];
    const cronSecret = process.env.CRON_SECRET;

    if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
      console.warn('Unauthorized cron invocation attempt');
      return res.status(401).json({ error: 'Unauthorized' });
    }

    // Dynamic import to avoid loading scheduler on every API request
    const { runScheduledDepthCalculations } = await import('../../server/services/scheduler.js');

    const batchIndex = parseInt(req.query.batch || '0', 10);
    const batchSize = parseInt(req.query.size || '0', 10);

    console.log(`Cron triggered: batch=${batchIndex}, size=${batchSize}`);

    const { results, summary } = await runScheduledDepthCalculations({
      batchIndex,
      batchSize: batchSize || undefined,
    });

    return res.status(200).json({
      ok: true,
      summary,
      results,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Cron job failed:', error);
    return res.status(500).json({
      ok: false,
      error: error.message,
      timestamp: new Date().toISOString(),
    });
  }
}
