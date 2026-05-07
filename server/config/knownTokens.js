// Curated list of tokens for scheduled liquidity depth snapshots.
// Each token is paired against USDC (sell direction).
//
// Phase 1 focus: top 10 non-USDC stablecoins on Solana by usage / on-chain liquidity.
// Mints sourced from Jupiter's Data API (verified=true entries) on 2026-05-07.
// Yield-bearing wrappers (USDY, sUSDe) trade at a premium to $1 by design — they're
// included because depth in those pools is meaningful for the broader stable ecosystem.

export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const USDC_DECIMALS = 6;

export const STABLECOINS = [
  {
    mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    symbol: 'USDT',
    name: 'Tether USD',
    decimals: 6,
    category: 'fiat-backed',
  },
  {
    mint: '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo',
    symbol: 'PYUSD',
    name: 'PayPal USD',
    decimals: 6,
    category: 'fiat-backed',
  },
  {
    mint: 'USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA',
    symbol: 'USDS',
    name: 'USDS (Sky)',
    decimals: 6,
    category: 'crypto-backed',
  },
  {
    mint: 'DEkqHyPN7GMRJ5cArtQFAWefqbZb33Hyf6s5iCwjEonT',
    symbol: 'USDe',
    name: 'Ethena USDe',
    decimals: 9,
    category: 'synthetic',
  },
  {
    mint: '9zNQRsGLjNKwCUU5Gq5LR8beUCPzQMVMqKAi3SSZh54u',
    symbol: 'FDUSD',
    name: 'First Digital USD',
    decimals: 6,
    category: 'fiat-backed',
  },
  {
    mint: '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH',
    symbol: 'USDG',
    name: 'Global Dollar (Paxos)',
    decimals: 6,
    category: 'fiat-backed',
  },
  {
    mint: 'A1KLoBrKBde8Ty9qtNQUtq3C2ortoC3u7twggz7sEto6',
    symbol: 'USDY',
    name: 'Ondo US Dollar Yield',
    decimals: 6,
    category: 'yield-bearing',
  },
  {
    mint: 'AUSD1jCcCyPLybk1YnvPWsHQSrZ46dxwoMniN4N2UEB9',
    symbol: 'AUSD',
    name: 'Agora USD',
    decimals: 6,
    category: 'fiat-backed',
  },
  {
    mint: 'Eh6XEPhSwoLv5wFApukmnaVSHQ6sAnoD9BmgmwQoN2sN',
    symbol: 'sUSDe',
    name: 'Staked USDe',
    decimals: 9,
    category: 'yield-bearing',
  },
  {
    mint: 'EijpcJCGR51KvuucuzCXqDaBzWeCAkyqzQd257rdA1G8',
    symbol: 'deUSD',
    name: 'Elixir deUSD',
    decimals: 8,
    category: 'synthetic',
  },
];

// KNOWN_TOKENS is what the scheduler iterates over. Today it equals the stablecoin
// basket; expand here when we want to track non-stable tokens too.
export const KNOWN_TOKENS = STABLECOINS;
