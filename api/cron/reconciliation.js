// Watchdog cron — runs at :55 of each hour. Reconciles the last 60 minutes of
// snapshots against the canonical token list, identifies any token that's
// either missing or has a most-recent status='error', and re-runs those.
//
// Catches three failure classes:
//   1. Vercel cron didn't fire for a particular batch (silent miss).
//   2. The snapshot ran but errored out (e.g., Jupiter unreachable mid-run).
//   3. An entire batch failed (function timeout, transient infrastructure issue).
//
// Idempotency: if a token already has a successful snapshot in the window we
// skip it. If we re-run a token that another path also recovers, we get an
// extra successful row — the chart's hourly bucketing handles duplicates
// naturally (last-write-wins per hour bucket).

export default async function handler(req, res) {
  try {
    const authHeader = req.headers['authorization'];
    const cronSecret = process.env.CRON_SECRET;
    if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
      console.warn('Unauthorized reconciliation invocation attempt');
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { runScheduledDepthCalculations } = await import('../../server/services/scheduler.js');
    const { getSnapshotsForTokensInRange } = await import('../../server/services/supabase.js');
    const { KNOWN_TOKENS } = await import('../../server/config/knownTokens.js');

    // Look back 60 minutes — covers the full hourly cron cycle.
    const toIso = new Date().toISOString();
    const fromIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const allMints = KNOWN_TOKENS.map(t => t.mint);

    const rows = await getSnapshotsForTokensInRange(allMints, fromIso, toIso);

    const latestByMint = new Map();
    for (const r of rows) {
      const prev = latestByMint.get(r.token_mint);
      if (!prev || prev.snapshot_time < r.snapshot_time) {
        latestByMint.set(r.token_mint, r);
      }
    }

    const toRecover = KNOWN_TOKENS.filter(t => {
      const latest = latestByMint.get(t.mint);
      if (!latest) return true;          // never snapshotted in window — recover
      if (latest.status === 'error') return true; // most-recent attempt errored — recover
      return false;
    });

    console.log(`Reconciliation: ${toRecover.length} of ${KNOWN_TOKENS.length} tokens need recovery: ${toRecover.map(t => t.symbol).join(', ') || '(none)'}`);

    if (toRecover.length === 0) {
      return res.status(200).json({
        ok: true,
        recovered: 0,
        attempted: 0,
        message: 'all healthy',
        timestamp: new Date().toISOString(),
      });
    }

    const { results, summary } = await runScheduledDepthCalculations({ tokens: toRecover });

    return res.status(200).json({
      ok: true,
      attempted: toRecover.length,
      recoveredSuccess: summary.success,
      recoveredPartial: summary.partial,
      stillErrored: summary.error,
      attemptedSymbols: toRecover.map(t => t.symbol),
      results,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Reconciliation cron failed:', error);
    return res.status(500).json({
      ok: false,
      error: error.message,
      timestamp: new Date().toISOString(),
    });
  }
}
