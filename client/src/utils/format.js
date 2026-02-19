// Format currency with K/M/B suffixes
export function formatCurrency(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return 'N/A';
  if (amount >= 1_000_000_000) return `$${(amount / 1_000_000_000).toFixed(2)}B`;
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 1_000) return `$${(amount / 1_000).toFixed(2)}K`;
  return `$${amount.toFixed(2)}`;
}

// Format token amount with K/M/B suffixes
export function formatTokenAmount(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return 'N/A';
  if (amount >= 1_000_000_000) return `${(amount / 1_000_000_000).toFixed(2)}B`;
  if (amount >= 1_000_000) return `${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 1_000) return `${(amount / 1_000).toFixed(2)}K`;
  if (amount < 0.01) return amount.toFixed(4);
  return amount.toFixed(2);
}
