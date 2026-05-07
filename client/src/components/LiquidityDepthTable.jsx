import React, { useMemo } from 'react';
import { formatCurrency, formatTokenAmount } from '../utils/format';
import './LiquidityDepthTable.css';

function LiquidityDepthTable({ buyDepth, sellDepth, inputToken, outputToken, baselinePrice }) {
  // Render exactly the points the backend sampled — the depth function uses an
  // adaptive grid (~6 points sized to the token's tier), so we don't try to fit
  // them onto a fixed display grid. One row per actual measurement, sorted by
  // trade size, flagged outliers visually muted.
  const tableData = useMemo(() => {
    const depthToUse = sellDepth && sellDepth.length > 0 ? sellDepth : buyDepth;
    if (!depthToUse || depthToUse.length === 0) return [];

    const isOutputStable =
      outputToken?.symbol === 'USDC' || outputToken?.symbol === 'USDT';

    return [...depthToUse]
      .filter(p => p && p.tradeUsdValue && p.amount && p.outputAmount && p.price)
      .sort((a, b) => a.tradeUsdValue - b.tradeUsdValue)
      .map(p => ({
        tradeUsdValue: p.tradeUsdValue,
        tradeAmount: p.amount,
        receiveAmount: p.outputAmount,
        // For stable→USDC/USDT, outputAmount is already USD-denominated.
        // Otherwise convert via execution price.
        receiveUsdValue: isOutputStable ? p.outputAmount : p.outputAmount * p.price,
        price: p.price,
        priceImpact: p.priceImpact != null ? p.priceImpact : 0,
        flagged: !!p.flagged,
        flagReason: p.flagReason || null,
      }));
  }, [buyDepth, sellDepth, outputToken]);


  if (!tableData.length) {
    return (
      <div className="no-data">
        <p>No liquidity data available for this pair</p>
        <p className="sub-text">Loading data from Jupiter API...</p>
      </div>
    );
  }

  // Get current price from best price
  // Use baseline price if available (spot price), otherwise fall back to first depth point
  const bestPrice = baselinePrice || sellDepth?.[0]?.price || buyDepth?.[0]?.price || 0;

  return (
    <div className="liquidity-table-container">
      <div className="table-header">
        <h2>
          {inputToken?.symbol} ↔ {outputToken?.symbol}
        </h2>
        {bestPrice > 0 && (
          <div className="price-info">
            <span>Price: <strong>{bestPrice.toFixed(4)}</strong> {outputToken?.symbol}/{inputToken?.symbol}</span>
          </div>
        )}
      </div>

      <div className="liquidity-table-wrapper">
        <table className="liquidity-table">
          <thead>
            <tr>
              <th>Trade Size (USD)</th>
              <th>Trade Amount</th>
              <th>Token</th>
              <th>Receive Amount</th>
              <th>Token</th>
              <th>Receive (USD)</th>
              <th>Price</th>
              <th>Price Impact</th>
            </tr>
          </thead>
          <tbody>
            {tableData.map((row, index) => (
              <tr
                key={index}
                style={row.flagged ? { opacity: 0.55, textDecoration: 'line-through' } : undefined}
                title={row.flagged ? row.flagReason : undefined}
              >
                <td className="trade-usd">
                  <span className="usd-value-primary">{formatCurrency(row.tradeUsdValue)}</span>
                </td>
                <td className="trade-amount">
                  <span className="token-amount">{formatTokenAmount(row.tradeAmount)}</span>
                </td>
                <td className="trade-token">
                  <span className="token-symbol">{inputToken?.symbol}</span>
                </td>
                <td className="receive-amount">
                  <span className="token-amount">{formatTokenAmount(row.receiveAmount)}</span>
                </td>
                <td className="receive-token">
                  <span className="token-symbol">{outputToken?.symbol}</span>
                </td>
                <td className="receive-usd">
                  <span className="usd-value">{formatCurrency(row.receiveUsdValue)}</span>
                </td>
                <td className="price-cell">
                  <span className="price-value">{row.price.toFixed(6)}</span>
                </td>
                <td className="price-impact-cell">
                  <span className="slippage-badge" style={{
                    color: row.flagged ? '#9ca3af' : (row.priceImpact > 5 ? '#ef4444' : row.priceImpact > 1 ? '#f59e0b' : '#10b981'),
                    fontSize: '0.7rem',
                    fontWeight: 600,
                    display: 'inline-block'
                  }}>
                    {row.priceImpact.toFixed(2)}%{row.flagged ? ' ⚠' : ''}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default LiquidityDepthTable;
