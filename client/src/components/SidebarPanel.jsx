import React from 'react';
import TokenSelector from './TokenSelector';

function SidebarPanel({
  inputToken,
  outputToken,
  setInputToken,
  setOutputToken,
  focusedPanel,
  setFocusedPanel,
  swapTokens,
  loading,
  statusMessage,
  elapsedTime,
  cancelCalculation,
  fetchLiquidityDepth,
  jupiterStatus,
  checkJupiterStatus,
  warning,
  error,
}) {
  return (
    <div className="sidebar-container">
      <div className="swap-card">
        <div className="token-selector-container">
          <TokenSelector
            label="Input Token"
            selectedToken={inputToken}
            onSelect={setInputToken}
            isSelected={focusedPanel === 'input'}
            onFocusChange={setFocusedPanel}
          />

          <div className="swap-button-wrapper">
            <button className="swap-button" onClick={swapTokens}>
              <span className="swap-button-inner">⇄</span>
            </button>
          </div>

          <TokenSelector
            label="Output Token"
            selectedToken={outputToken}
            onSelect={setOutputToken}
            isSelected={focusedPanel === 'output'}
            onFocusChange={setFocusedPanel}
          />
        </div>
      </div>
      {inputToken && outputToken && !loading && (
        <div className="calculate-button-container">
          <button
            className="calculate-btn"
            onClick={fetchLiquidityDepth}
            disabled={!inputToken || !outputToken}
            title="Calculate liquidity depth for selected tokens"
          >
            Calculate Liquidity Depth
          </button>
        </div>
      )}
      {loading && (
        <div className="loading">
          <div className="spinner"></div>
          <p>{statusMessage || 'Calculating liquidity depth...'}</p>
          <p className="loading-subtext">
            Time elapsed: <strong>{elapsedTime >= 60 ? `${Math.floor(elapsedTime / 60)}m ${elapsedTime % 60}s` : `${elapsedTime}s`}</strong> | This may take 10-30 seconds as we test multiple trade sizes...
          </p>
          <button
            className="cancel-btn"
            onClick={cancelCalculation}
          >
            Cancel Calculation
          </button>
        </div>
      )}
      {!loading && statusMessage && (
        <div className={`status-message ${
          jupiterStatus === 'connected' ? 'status-success' :
          jupiterStatus === 'rate_limited' ? 'status-error rate-limited' :
          jupiterStatus === 'error' ? 'status-error' :
          'status-info'
        }`}>
          <span>{statusMessage}</span>
          {(jupiterStatus === 'error' || jupiterStatus === 'rate_limited') && (
            <button
              className="retry-button"
              onClick={checkJupiterStatus}
              title="Retry connection to Jupiter API"
            >
              Retry
            </button>
          )}
        </div>
      )}
      {!loading && warning && (
        <div className="warning-message">
          <strong>⚠️ Warning:</strong> {warning}
        </div>
      )}
      {!loading && error && (
        <div className="error-message">
          {error}
        </div>
      )}
    </div>
  );
}

export default SidebarPanel;
