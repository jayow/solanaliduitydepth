import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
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

// Muted, similar-luminance palette — designed to be distinguishable on a dark
// background without screaming. Avoids fully-saturated brand colors so the
// chart reads like a financial dashboard rather than a candy display.
const TOKEN_COLORS = {
  USDT:       '#4d8fc4',  // muted blue
  USD1:       '#d09a3c',  // gold
  PYUSD:      '#5fa6d8',  // sky
  USDG:       '#3aa78e',  // jade
  USX:        '#d36a45',  // terracotta
  USDGO:      '#9bb04c',  // olive
  PRIME:      '#9070bf',  // heather
  MoveUSD:    '#b08bcf',  // lavender
  CASH:       '#a8acb4',  // cool gray
  EURC:       '#5b9bbf',  // slate
  USDtb:      '#bf9c4a',  // amber
  USDS:       '#cf894c',  // burnt orange
  USDu:       '#55b8c4',  // seafoam
  BRZ:        '#7eb05f',  // sage
  hyloUSD:    '#4eaf7e',  // emerald
  DUSD:       '#a583c4',  // mauve
  SBC:        '#bcc0c8',  // light gray
  FDUSD:      '#4f9bb2',  // steel
  sUSD:       '#c97da3',  // rose
  USDe:       '#7886c4',  // periwinkle
  frxUSD:     '#c4a256',  // mustard
  USDH:       '#bf8f6c',  // caramel
  'USD*':     '#9c9890',  // warm gray
  ZARP:       '#8eb572',  // moss
  VEUR:       '#6791b8',  // gulf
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

const BASKET_OPTIONS = [
  { value: 'tvl_top20',  label: 'TVL Top 20' },
  { value: 'mcap_top20', label: 'Mcap Top 20' },
  { value: 'all',        label: 'All tracked' },
];

const PEG_OPTIONS = [
  { value: 'USD',     label: 'USD-pegged' },
  { value: 'foreign', label: 'Foreign FX (EUR / BRL / ZAR)' },
  { value: 'all',     label: 'All pegs' },
];

function LiquidityHistoryChart() {
  const [threshold, setThreshold] = useState(15);
  const [days, setDays] = useState(30);
  const [basket, setBasket] = useState('tvl_top20');
  const [peg, setPeg] = useState('USD');
  const [tokens, setTokens] = useState([]);
  const [hidden, setHidden] = useState(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [health, setHealth] = useState(null);

  // Poll snapshot health so the user can see when the cron has missed
  // anything. Backend recomputes from the most-recent snapshot per token.
  useEffect(() => {
    let cancelled = false;
    const fetchHealth = () => {
      axios.get('/api/history/health')
        .then(res => { if (!cancelled) setHealth(res.data); })
        .catch(() => { if (!cancelled) setHealth(null); });
    };
    fetchHealth();
    const id = setInterval(fetchHealth, 60_000);
    return () => { cancelled = true; clearInterval(id); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    axios.get('/api/history/comparison', { params: { days, threshold, basket, peg } })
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
  }, [days, threshold, basket, peg]);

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

  function showAll() {
    setHidden(new Set());
  }

  function hideAll() {
    setHidden(new Set(tokens.map(t => t.symbol)));
  }

  // The bulk-toggle button is a single control that flips meaning based on
  // current state — if anything is visible, click "None" to hide all; if
  // everything is hidden, click "All" to bring them back.
  const allHidden = tokens.length > 0 && tokens.every(t => hidden.has(t.symbol));

  return (
    <div className="history-view">
      <div className="history-controls">
        <div className="history-control-row">
          <span className="history-control-label">Basket</span>
          {BASKET_OPTIONS.map(opt => (
            <button
              key={opt.value}
              className={`history-range-btn ${basket === opt.value ? 'active' : ''}`}
              onClick={() => { setBasket(opt.value); setHidden(new Set()); }}
            >
              {opt.label}
            </button>
          ))}
          <span className="history-control-spacer" />
          <span className="history-control-label">Peg</span>
          {PEG_OPTIONS.map(opt => (
            <button
              key={opt.value}
              className={`history-range-btn ${peg === opt.value ? 'active' : ''}`}
              onClick={() => { setPeg(opt.value); setHidden(new Set()); }}
            >
              {opt.label}
            </button>
          ))}
        </div>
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
          <button
            className="history-token-bulk"
            onClick={allHidden ? showAll : hideAll}
            title={allHidden ? 'Show every token' : 'Hide every token'}
          >
            {allHidden ? 'All' : 'None'}
          </button>
          {tokens.map(t => {
            const color = TOKEN_COLORS[t.symbol] || '#9ca3af';
            const isHidden = hidden.has(t.symbol);
            const hasData = (t.series || []).length > 0;
            // Build the hover-tooltip. If the token has caveats (e.g. RFQ-heavy
            // USDT), surface them so users understand why the chart shows what
            // it does. Falls back to a generic tooltip otherwise.
            const titleParts = [`${t.name}`];
            if (t.notes) titleParts.push('', t.notes);
            else titleParts.push(hasData ? 'click to toggle' : 'no snapshots yet in this range');
            const tooltip = titleParts.join('\n');
            return (
              <button
                key={t.mint}
                className={`history-token-btn ${isHidden ? '' : 'active'}`}
                onClick={() => toggleToken(t.symbol)}
                disabled={!hasData}
                style={!isHidden && hasData ? { borderColor: color, color } : undefined}
                title={tooltip}
              >
                <span className="history-token-dot" style={{ background: hasData ? color : '#3f3f46' }} />
                {t.symbol}
                {t.notes && <span className="history-token-warn" aria-hidden>⚠</span>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="history-token-meta">
        <strong>{BASKET_OPTIONS.find(b => b.value === basket)?.label || basket}</strong>
        {' · '}
        <strong>{PEG_OPTIONS.find(p => p.value === peg)?.label || peg}</strong>
        {' · max trade at '}
        <strong>≤{threshold}% impact</strong> — derived from each snapshot's
        depth curve (interpolated). One line per token, hourly buckets.
        {health && (
          <span
            className={`history-health-badge ${health.healthy ? 'ok' : 'warn'}`}
            title={health.healthy
              ? 'All tokens have a fresh snapshot within the last 90 minutes.'
              : `Stale tokens (no fresh snapshot in 90+ min): ${health.staleSymbols.join(', ')}. The watchdog cron at :55 will retry these next hour.`}
          >
            {health.healthy
              ? '● fresh'
              : `▲ ${health.staleCount} stale`}
          </span>
        )}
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
                itemSorter={(item) => -(item.value ?? -Infinity)}
              />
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

      <details className="history-faq">
        <summary>About this dashboard — methodology &amp; FAQ</summary>
        <div className="history-faq-body">
          <h4>What does this chart show?</h4>
          <p>
            For each tracked Solana stablecoin, the largest USD-equivalent trade
            you can execute right now without moving price more than the
            selected threshold (default 15%). Higher value = deeper liquidity.
            Each line shows how this evolves hour-by-hour.
          </p>

          <h4>Where does the data come from?</h4>
          <p>
            Every hour, we ask Jupiter's aggregator what it would quote for a
            handful of progressively-larger trade sizes per token. We collect
            those quotes into a depth curve and read off the threshold value
            via interpolation. All quotes are routed through Jupiter's AMM
            router (Metis) — that means the depth we measure is the
            <em> structural </em> on-chain pool liquidity, not market-maker
            (RFQ) availability that fluctuates by the minute.
          </p>

          <h4>Why measure AMM depth specifically?</h4>
          <p>
            There are three sources of liquidity behind a Jupiter swap:
          </p>
          <ul>
            <li>
              <strong>AMM pools</strong> — LPs deposit tokens into on-chain pools.
              Always quoting (it's just math). Survives volatility, MM behavior,
              protocol failures. The most robust floor.
            </li>
            <li>
              <strong>Redemption mechanisms</strong> — some tokens (e.g.
              legacyUSD\*) have a smart contract that lets holders redeem at a
              fixed rate. Real and atomic, but bounded by protocol reserves
              and depends on the issuer staying solvent.
            </li>
            <li>
              <strong>RFQ market makers</strong> (Wintermute, GSR, etc.) — quote
              tightly when conditions are calm, but widen spreads or pull
              quotes during stress. Discretionary, not structural.
            </li>
          </ul>
          <p>
            For a risk dashboard, only the first two survive a stress event.
            We default to AMM-only because that's the floor that holds up
            when MMs walk away.
          </p>

          <h4>What do the ⚠ markers mean?</h4>
          <p>
            Hover over any flagged token for the specific note. The two
            patterns we currently surface:
          </p>
          <ul>
            <li>
              <strong>MM-dependent</strong> (e.g. USDT): the on-chain pool depth
              is structurally thin. What looks like deep liquidity in the live
              Jupiter UI is mostly market-maker willingness, not pools.
              Vulnerable in stress.
            </li>
            <li>
              <strong>Redemption-routed</strong> (e.g. legacyUSD*): depth shown is
              via a redemption contract rather than AMM pools. Atomic and real,
              but the counterparty risk is the issuing protocol's solvency.
            </li>
          </ul>

          <h4>How often does it update?</h4>
          <p>
            One snapshot per token per hour, written to a database. The chart
            buckets snapshots into hourly slots so all tokens line up on a
            shared time axis.
          </p>

          <h4>What about RFQ depth — can I see it?</h4>
          <p>
            Not directly on this dashboard, by design. Jupiter's live UI
            already shows users what RFQ would quote at the moment. This
            dashboard's job is the <em>structural</em> view that doesn't
            depend on MMs being online — what survives a real liquidity
            crunch.
          </p>
        </div>
      </details>
    </div>
  );
}

export default LiquidityHistoryChart;
