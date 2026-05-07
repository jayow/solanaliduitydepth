import { Router } from 'express';
import { getSnapshotsByTokenInRange, getSnapshotsForTokensInRange } from '../services/supabase.js';
import { KNOWN_TOKENS, STABLECOINS } from '../config/knownTokens.js';

const router = Router();

// Trade sizes we want to expose as scalar time-series for plotting.
// These must match values produced by liquidityDepth.js.
const TRACKED_USD_SIZES = [100000, 1000000, 10000000];

function findImpactAt(points, usd) {
  if (!Array.isArray(points)) return null;
  const exact = points.find(p => p.tradeUsdValue === usd);
  if (!exact || exact.flagged) return null;
  return exact.priceImpact == null ? null : exact.priceImpact;
}

// Interpolate the largest trade size whose price impact is at or below threshold.
// Returns { value, kind } where kind is 'floor' (capacity ≥ value, no point exceeded
// the threshold), 'ceiling' (capacity < value, even the smallest point exceeds), or
// 'interpolated' (linear between the two points bracketing the threshold).
function interpolateMaxTradeAtImpact(depthPoints, thresholdPct) {
  const valid = (Array.isArray(depthPoints) ? depthPoints : [])
    .filter(p => !p.flagged && p.priceImpact != null && Number.isFinite(p.priceImpact))
    .sort((a, b) => a.tradeUsdValue - b.tradeUsdValue);
  if (valid.length === 0) return null;

  const last = valid[valid.length - 1];
  if (last.priceImpact <= thresholdPct) {
    return { value: last.tradeUsdValue, kind: 'floor' };
  }
  if (valid[0].priceImpact > thresholdPct) {
    return { value: valid[0].tradeUsdValue, kind: 'ceiling' };
  }
  for (let i = 0; i < valid.length - 1; i++) {
    const lo = valid[i];
    const hi = valid[i + 1];
    if (lo.priceImpact <= thresholdPct && hi.priceImpact > thresholdPct) {
      const span = hi.priceImpact - lo.priceImpact;
      const t = span > 0 ? (thresholdPct - lo.priceImpact) / span : 0;
      const value = lo.tradeUsdValue + (hi.tradeUsdValue - lo.tradeUsdValue) * t;
      return { value, kind: 'interpolated' };
    }
  }
  return null;
}

// GET /api/history/tokens
// Returns the list of tokens currently snapshotted by the cron.
router.get('/tokens', (req, res) => {
  res.json({
    stablecoins: STABLECOINS,
    all: KNOWN_TOKENS,
  });
});

// GET /api/history?token=USDT&days=30
// or  /api/history?mint=<MINT>&days=30
// Returns a time series for one token: max routable USD, max price impact,
// and slippage at fixed trade sizes ($100K / $1M / $10M).
router.get('/', async (req, res) => {
  try {
    const days = Math.min(Math.max(parseInt(req.query.days || '30', 10), 1), 365);
    const tokenSymbol = (req.query.token || '').toString().trim();
    const tokenMint = (req.query.mint || '').toString().trim()
      || (tokenSymbol
        ? KNOWN_TOKENS.find(t => t.symbol.toLowerCase() === tokenSymbol.toLowerCase())?.mint
        : null);

    if (!tokenMint) {
      return res.status(400).json({
        error: 'Missing token. Pass ?token=SYMBOL (one of the snapshotted tokens) or ?mint=ADDRESS.',
        knownSymbols: KNOWN_TOKENS.map(t => t.symbol),
      });
    }

    const toIso = new Date().toISOString();
    const fromIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const rows = await getSnapshotsByTokenInRange(tokenMint, fromIso, toIso);

    const series = rows.map(r => {
      const points = Array.isArray(r.depth_data) ? r.depth_data : [];
      const slippage = {};
      for (const usd of TRACKED_USD_SIZES) {
        slippage[`slippage_${usd}`] = findImpactAt(points, usd);
      }
      const flaggedCount = points.filter(p => p.flagged).length;
      return {
        time: r.snapshot_time,
        baseline_price: r.baseline_price,
        max_trade_usd: r.max_trade_usd,
        max_price_impact: r.max_price_impact,
        points_count: r.points_count,
        flagged_count: flaggedCount,
        status: r.status,
        warning: r.warning,
        ...slippage,
      };
    });

    res.json({
      tokenMint,
      tokenSymbol: KNOWN_TOKENS.find(t => t.mint === tokenMint)?.symbol || null,
      days,
      count: series.length,
      trackedSizes: TRACKED_USD_SIZES,
      series,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/history/comparison?days=30&threshold=15
// Returns one time-series per token of the cross-token comparison metric:
// "max trade size (USD) at <= threshold% price impact". Computed by interpolating
// each snapshot's depth curve, so the threshold can be changed by callers without
// re-running the cron.
router.get('/comparison', async (req, res) => {
  try {
    const days = Math.min(Math.max(parseInt(req.query.days || '30', 10), 1), 365);
    const threshold = Math.min(Math.max(parseFloat(req.query.threshold || '15'), 0.01), 100);

    const toIso = new Date().toISOString();
    const fromIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const tokenMints = STABLECOINS.map(t => t.mint);
    const rows = await getSnapshotsForTokensInRange(tokenMints, fromIso, toIso);

    const byMint = new Map();
    for (const r of rows) {
      const interp = interpolateMaxTradeAtImpact(r.depth_data, threshold);
      const point = {
        time: r.snapshot_time,
        max_trade_usd: interp ? interp.value : null,
        kind: interp ? interp.kind : null,
        status: r.status,
      };
      if (!byMint.has(r.token_mint)) byMint.set(r.token_mint, []);
      byMint.get(r.token_mint).push(point);
    }

    const tokens = STABLECOINS.map(token => ({
      symbol: token.symbol,
      mint: token.mint,
      name: token.name,
      category: token.category,
      series: byMint.get(token.mint) || [],
    }));

    res.json({ threshold, days, tokens });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
