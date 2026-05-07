// Curated list of tokens for scheduled liquidity depth snapshots.
// Each token is paired against USDC (sell direction).
//
// Architecture:
// - STABLECOINS is the master list — every token we run snapshots for.
// - Each entry carries a `pegCurrency` (USD / EUR / BRL / ZAR) so the UI can
//   split USD vs foreign-FX views into separate charts.
// - Each entry carries a `baskets` array listing which named baskets include
//   it. Today we have two: `mcap_top20` (Solscan top 20 by Market Cap) and
//   `tvl_top20` (Solscan top 20 by TVL). The UI exposes a basket toggle.
// - `notes` field carries human-readable annotations the UI surfaces as
//   tooltips. Use it to flag tokens with quirks worth knowing.
// - `decimals` is informational; runtime calls Solana RPC via getTokenDecimals()
//   to read the canonical value from the mint.
//
// The master list is the union of both baskets. The cron snapshots all of
// them; the frontend filters by basket + pegCurrency for display.

export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const USDC_DECIMALS = 6;

export const STABLECOINS = [
  // ─── Solscan rank #2 (mcap) / #2 (tvl) ───
  {
    mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    symbol: 'USDT',
    name: 'Tether USD',
    decimals: 6,
    category: 'fiat-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20', 'tvl_top20'],
    notes: 'MM-dependent: USDT on Solana relies heavily on RFQ market makers via JupiterZ. AMM depth alone is structurally thin — what looks like deep liquidity in the live UI is mostly market-maker willingness, not on-chain pools. Robust under normal conditions; vulnerable if MMs widen spreads or pull quotes during stress.',
  },
  // mcap #3 / tvl #4
  {
    mint: 'USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB',
    symbol: 'USD1',
    name: 'World Liberty Financial USD',
    decimals: 6,
    category: 'fiat-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20', 'tvl_top20'],
  },
  // mcap #4 / tvl #8
  {
    mint: '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo',
    symbol: 'PYUSD',
    name: 'PayPal USD',
    decimals: 6,
    category: 'fiat-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20', 'tvl_top20'],
  },
  // mcap #5 / tvl #6
  {
    mint: '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH',
    symbol: 'USDG',
    name: 'Global Dollar (Paxos)',
    decimals: 6,
    category: 'fiat-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20', 'tvl_top20'],
  },
  // mcap #6 / tvl #7
  {
    mint: '6FrrzDk5mQARGc1TDYoyVnSyRdds1t4PbtohCD6p3tgG',
    symbol: 'USX',
    name: 'USX (Solstice)',
    decimals: 6,
    category: 'crypto-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20', 'tvl_top20'],
  },
  // mcap #7 only
  {
    mint: '72puLt71H93Z9CzHuBRTwFpL4TG3WZUhnoCC7p8gxigu',
    symbol: 'USDGO',
    name: 'USDGO',
    decimals: 6,
    category: 'fiat-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20'],
  },
  // mcap #8 / tvl #9
  {
    mint: '3b8X44fLF9ooXaUm3hhSgjpmVs6rZZ3pPoGnGahc3Uu7',
    symbol: 'PRIME',
    name: 'Hastra PRIME',
    decimals: 6,
    category: 'fiat-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20', 'tvl_top20'],
  },
  // mcap #9 only
  {
    mint: '3AdhVEX6k85yNivHVXDEiY3WyP2WgFQTUZCahGaeC2qm',
    symbol: 'MoveUSD',
    name: 'MoveUSD',
    decimals: 6,
    category: 'crypto-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20'],
  },
  // mcap #10 / tvl #5
  {
    mint: 'CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH',
    symbol: 'CASH',
    name: 'CASH',
    decimals: 6,
    category: 'fiat-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20', 'tvl_top20'],
  },
  // mcap #11 / tvl #14
  {
    mint: 'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr',
    symbol: 'EURC',
    name: 'Euro Coin (Circle)',
    decimals: 6,
    category: 'fiat-backed',
    pegCurrency: 'EUR',
    baskets: ['mcap_top20', 'tvl_top20'],
    notes: 'EUR-pegged, not USD. Price vs USDC reflects EUR/USD (~1.05–1.10). Lives on the Foreign FX chart.',
  },
  // mcap #12 only
  {
    mint: '8yXrtJ54jZtE84xEBzTESKuegjcAkAuDrdAhRd8i8n3T',
    symbol: 'USDtb',
    name: 'Ethena USDtb',
    decimals: 6,
    category: 'fiat-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20'],
  },
  // mcap #13 / tvl #3
  {
    mint: 'USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA',
    symbol: 'USDS',
    name: 'USDS (Sky)',
    decimals: 6,
    category: 'crypto-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20', 'tvl_top20'],
  },
  // mcap #14 / tvl #10
  {
    mint: '9ckR7pPPvyPadACDTzLwK2ZAEeUJ3qGSnzPs8bVaHrSy',
    symbol: 'USDu',
    name: 'USDu',
    decimals: 6,
    category: 'fiat-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20', 'tvl_top20'],
  },
  // mcap #15 only
  {
    mint: 'FtgGSFADXBtroxq8VCausXRr2of47QBf5AS1NtZCu4GD',
    symbol: 'BRZ',
    name: 'BRZ (Brazilian Real Stablecoin)',
    decimals: 6,
    category: 'fiat-backed',
    pegCurrency: 'BRL',
    baskets: ['mcap_top20'],
    notes: 'BRL-pegged. Price vs USDC reflects BRL/USD (~0.17–0.20). Lives on the Foreign FX chart.',
  },
  // mcap #16 / tvl #13
  {
    mint: '5YMkXAYccHSGnHn9nob9xEvv6Pvka9DZWH7nTbotTu9E',
    symbol: 'hyloUSD',
    name: 'Hylo USD',
    decimals: 6,
    category: 'crypto-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20', 'tvl_top20'],
  },
  // mcap #17 / tvl #16
  {
    mint: 'DUSDt4AeLZHWYmcXnVGYdgAzjtzU5mXUVnTMdnSzAttM',
    symbol: 'DUSD',
    name: 'StandX DUSD',
    decimals: 6,
    category: 'crypto-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20', 'tvl_top20'],
  },
  // mcap #18 only
  {
    mint: 'DBAzBUXaLj1qANCseUPZz4sp9F8d2sc78C4vKjhbTGMA',
    symbol: 'SBC',
    name: 'SBC Stablecoin',
    decimals: 6,
    category: 'fiat-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20'],
  },
  // mcap #19 only
  {
    mint: '9zNQRsGLjNKwCUU5Gq5LR8beUCPzQMVMqKAi3SSZh54u',
    symbol: 'FDUSD',
    name: 'First Digital USD',
    decimals: 6,
    category: 'fiat-backed',
    pegCurrency: 'USD',
    baskets: ['mcap_top20'],
  },
  // mcap #20 only
  {
    mint: 'susdabGDNbhrnCa6ncrYo81u4s9GM8ecK2UwMyZiq4X',
    symbol: 'sUSD',
    name: 'Solayer USD',
    decimals: 6,
    category: 'yield-bearing',
    pegCurrency: 'USD',
    baskets: ['mcap_top20'],
  },
  // ─── TVL-only entries (not in mcap top 20) ───
  // tvl #11
  {
    mint: 'DEkqHyPN7GMRJ5cArtQFAWefqbZb33Hyf6s5iCwjEonT',
    symbol: 'USDe',
    name: 'Ethena USDe',
    decimals: 9,
    category: 'synthetic',
    pegCurrency: 'USD',
    baskets: ['tvl_top20'],
  },
  // tvl #12 — DROPPED: Jupiter reports priceImpactPct=1.0 (100%) for every
  // sampled size while the actual output ratio shows ~0.6% real impact.
  // Data is internally inconsistent (claim vs implied don't match), so every
  // point gets flagged by applyStablePairFlags. Excluded from the basket
  // until/unless Jupiter's quote behavior for this mint normalizes.
  // tvl #15
  {
    mint: 'GzX1ireZDU865FiMaKrdVB1H6AE8LAqWYCg6chrMrfBw',
    symbol: 'frxUSD',
    name: 'Frax USD',
    decimals: 9,
    category: 'crypto-backed',
    pegCurrency: 'USD',
    baskets: ['tvl_top20'],
  },
  // tvl #17
  {
    mint: 'USDH1SM1ojwWUga67PGrgFWUHibbjqMvuMaDkRJTgkX',
    symbol: 'USDH',
    name: 'USDH (Hubble)',
    decimals: 6,
    category: 'crypto-backed',
    pegCurrency: 'USD',
    baskets: ['tvl_top20'],
  },
  // tvl #18 — Perena USD* (mint star9ag…). Solscan labels this "legacyUSD*"
  // because Jupiter has since launched their own USD* token, but this is still
  // the actively-traded Perena USD* with the same redemption mechanic.
  // Liquidity here is sourced from Perena's redemption contract — Jupiter's
  // Metis router has integrated the 1 USD* → ~1.06 USDC redemption path as
  // an executable route. Real, settled, atomic depth — just different from
  // AMM pool depth. Bounded by Perena's protocol reserves rather than
  // on-chain LP TVL. Survives MM evaporation, but depends on Perena staying
  // solvent.
  //
  // Diagnostic signature: every sampled trade size returns essentially the
  // same priceImpactPct (within tight tolerance). When future tokens exhibit
  // this pattern, they're likely redemption-routed too.
  {
    mint: 'star9agSpjiFe3M49B3RniVU4CMBBEK3Qnaqn3RGiFM',
    symbol: 'USD*',
    name: 'Perena USD*',
    decimals: 6,
    category: 'redemption-backed',
    pegCurrency: 'USD',
    baskets: ['tvl_top20'],
    notes: 'Redemption-routed: depth is sourced via Perena\'s redemption contract (1 USD* ⇄ ~1.06 USDC at a fixed peg), not from AMM pools. Bounded by Perena\'s protocol reserves rather than on-chain LP TVL. Survives MM evaporation but depends on Perena staying solvent — different risk profile than AMM-pool tokens. Trade sizes show ~constant impact at any size (~0.10%) because the redemption math is size-independent within reserve capacity.',
  },
  // tvl #19
  {
    mint: 'dngKhBQM3BGvsDHKhrLnjvRKfY5Q7gEnYGToj9Lk8rk',
    symbol: 'ZARP',
    name: 'ZARP Stablecoin',
    decimals: 6,
    category: 'fiat-backed',
    pegCurrency: 'ZAR',
    baskets: ['tvl_top20'],
    notes: 'ZAR-pegged (South African Rand). Price vs USDC reflects ZAR/USD (~0.05–0.06). Lives on the Foreign FX chart. Mint not Jupiter-verified — replace if a more canonical one is found.',
  },
  // tvl #20
  {
    mint: 'C4Kkr9NZU3VbyedcgutU6LKmi6MKz81sx6gRmk5pX519',
    symbol: 'VEUR',
    name: 'VNX Euro',
    decimals: 9,
    category: 'fiat-backed',
    pegCurrency: 'EUR',
    baskets: ['tvl_top20'],
    notes: 'EUR-pegged. Price vs USDC reflects EUR/USD (~1.05–1.10). Lives on the Foreign FX chart.',
  },
];

// Named baskets the UI exposes as a toggle. Source of the rankings: Solscan
// stablecoin leaderboard (https://solscan.io/leaderboard/token#stablecoin).
// Mcap = Market Cap (Fully Diluted). TVL = Total Value Locked in liquidity
// pools. TVL is the more meaningful metric for depth measurement; Mcap kept
// as a comparison view.
export const BASKETS = {
  mcap_top20: {
    label: 'Top 20 by Market Cap',
    description: 'Largest stablecoins on Solana by circulating supply (Solscan).',
  },
  tvl_top20: {
    label: 'Top 20 by TVL',
    description: 'Stablecoins with the most liquidity actually deposited in pools (Solscan). More relevant to depth.',
  },
};

// KNOWN_TOKENS is what the scheduler iterates over — every snapshot covers the
// full master list, regardless of which basket a viewer has selected.
export const KNOWN_TOKENS = STABLECOINS;
