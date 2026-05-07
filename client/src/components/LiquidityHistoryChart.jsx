import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { formatCurrency } from '../utils/format';
import './LiquidityHistoryChart.css';

const RANGE_OPTIONS = [
  { label: '7d', days: 7 },
  { label: '30d', days: 30 },
  { label: '90d', days: 90 },
  { label: '1y', days: 365 },
];

const THRESHOLD_OPTIONS = [
  { label: '1%', value: 1 },
  { label: '5%', value: 5 },
  { label: '15%', value: 15 },
];

// One color per token. Curated to be distinguishable on a dark background and
// roughly mapped to each token's brand color where one exists.
const TOKEN_COLORS = {
  USDT: '#26a17b',
  PYUSD: '#3b82f6',
  USDS: '#f5a623',
  USDe: '#6366f1',
  FDUSD: '#06b6d4',
  USDG: '#14b8a6',
  USDY: '#ec4899',
  AUSD: '#84cc16',
  sUSDe: '#a855f7',
  deUSD: '#ef4444',
};

function fmtTime(iso) {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit' });
}

// Round a timestamp to the start of its hour so all 10 tokens (which snapshot
// at staggered :00 / :03 / :06 / … minutes) share the same x-axis bucket.
function hourBucket(iso) {
  const d = new Date(iso);
  d.setMinutes(0, 0, 0);
  return d.toISOString();
}

function fmtUsdShort(v) {
  if (v == null) return '—';
  if (v >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${Number(v).toFixed(0)}`;
}

function LiquidityHistoryChart() {
  const [threshold, setThreshold] = useState(15);
  const [days, setDays] = useState(30);
  const [tokens, setTokens] = useState([]);
  const [hidden, setHidden] = useState(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    axios.get('/api/history/comparison', { params: { days, threshold } })
      .then(res => {
        if (cancelled) return;
        setTokens(res.data?.tokens || []);
      })
      .catch(err => {
        if (cancelled) return;
        const msg = err.response?.data?.error || err.message;
        setError(`Failed to load history: ${msg}`);
        setTokens([]);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [days, threshold]);

  // Merge each token's series into a single recharts-friendly array indexed by
  // hour-bucketed timestamp. Each row looks like { time, timeLabel, USDT: ..., PYUSD: ..., ... }.
  const chartData = useMemo(() => {
    const byBucket = new Map();
    for (const token of tokens) {
      for (const point of token.series || []) {
        const bucket = hourBucket(point.time);
        if (!byBucket.has(bucket)) {
          byBucket.set(bucket, { time: bucket, timeLabel: fmtTime(bucket) });
        }
        byBucket.get(bucket)[token.symbol] = point.max_trade_usd;
      }
    }
    return Array.from(byBucket.values()).sort((a, b) => a.time.localeCompare(b.time));
  }, [tokens]);

  const tokensWithData = useMemo(
    () => tokens.filter(t => (t.series || []).length > 0),
    [tokens]
  );

  function toggleToken(symbol) {
    setHidden(prev => {
      const next = new Set(prev);
      if (next.has(symbol)) next.delete(symbol);
      else next.add(symbol);
      return next;
    });
  }

  return (
    <div className="history-view">
      <div className="history-controls">
        <div className="history-control-row">
          <span className="history-control-label">Threshold</span>
          {THRESHOLD_OPTIONS.map(opt => (
            <button
              key={opt.value}
              className={`history-range-btn ${threshold === opt.value ? 'active' : ''}`}
              onClick={() => setThreshold(opt.value)}
              title={`Max trade size that moves price ≤ ${opt.label}`}
            >
              {opt.label}
            </button>
          ))}
          <span className="history-control-spacer" />
          <span className="history-control-label">Range</span>
          {RANGE_OPTIONS.map(opt => (
            <button
              key={opt.days}
              className={`history-range-btn ${days === opt.days ? 'active' : ''}`}
              onClick={() => setDays(opt.days)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="history-token-row">
          {tokens.map(t => {
            const color = TOKEN_COLORS[t.symbol] || '#9ca3af';
            const isHidden = hidden.has(t.symbol);
            const hasData = (t.series || []).length > 0;
            return (
              <button
                key={t.mint}
                className={`history-token-btn ${isHidden ? '' : 'active'}`}
                onClick={() => toggleToken(t.symbol)}
                disabled={!hasData}
                style={!isHidden && hasData ? { borderColor: color, color } : undefined}
                title={hasData
                  ? `${t.name} — click to toggle visibility`
                  : `${t.name} — no snapshots yet in this range`}
              >
                <span className="history-token-dot" style={{ background: hasData ? color : '#3f3f46' }} />
                {t.symbol}
              </button>
            );
          })}
        </div>
      </div>

      <div className="history-token-meta">
        Max trade size at <strong>≤{threshold}% impact</strong> — derived from each
        snapshot's depth curve (interpolated). One line per token, hourly buckets.
      </div>

      {loading && <div className="history-status">Loading…</div>}
      {error && <div className="history-status error">{error}</div>}
      {!loading && !error && chartData.length === 0 && (
        <div className="history-status">
          No snapshots in this window yet. The hourly cron writes one snapshot per token per
          hour — once the first batch lands you'll see lines populate here.
        </div>
      )}

      {!loading && !error && chartData.length > 0 && (
        <div className="history-chart-section">
          <ResponsiveContainer width="100%" height={420}>
            <LineChart data={chartData} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
              <CartesianGrid stroke="#26272b" strokeDasharray="3 3" />
              <XAxis dataKey="timeLabel" stroke="#9ca3af" tick={{ fontSize: 11 }} minTickGap={48} />
              <YAxis
                stroke="#9ca3af"
                tick={{ fontSize: 11 }}
                tickFormatter={v => fmtUsdShort(v)}
                scale="log"
                domain={['auto', 'auto']}
                allowDataOverflow={false}
              />
              <Tooltip
                contentStyle={{ background: '#1a1b1e', border: '1px solid #2a2b30', borderRadius: 8 }}
                formatter={(v) => v == null ? '—' : (formatCurrency ? formatCurrency(v) : fmtUsdShort(v))}
              />
              <Legend />
              {tokensWithData.map(t => (
                <Line
                  key={t.symbol}
                  type="monotone"
                  dataKey={t.symbol}
                  name={t.symbol}
                  stroke={TOKEN_COLORS[t.symbol] || '#9ca3af'}
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  hide={hidden.has(t.symbol)}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

export default LiquidityHistoryChart;
