-- Schema for liquidity_snapshots table.
-- Run this once in the Supabase SQL editor (or via `supabase db push`).
-- Idempotent: safe to run again; uses IF NOT EXISTS / CREATE OR REPLACE.

create extension if not exists pgcrypto;

create table if not exists public.liquidity_snapshots (
  id uuid primary key default gen_random_uuid(),

  -- Token identity
  token_mint text not null,
  token_symbol text not null,
  base_mint text,
  direction text not null default 'sell',           -- 'buy' or 'sell'

  -- When the snapshot was taken
  snapshot_time timestamptz not null default now(),

  -- Spot baseline + the depth curve we computed
  baseline_price numeric,
  depth_data jsonb not null default '[]'::jsonb,    -- array of { tradeUsdValue, price, priceImpact, ... }
  points_count int not null default 0,

  -- Run metadata
  calculation_time_ms int,
  max_trade_usd numeric,
  max_price_impact numeric,
  status text not null default 'success',           -- 'success' | 'partial' | 'error'
  warning text,
  errors_json jsonb,
  error_message text,

  created_at timestamptz not null default now()
);

-- Primary access pattern: history for one token, newest first.
create index if not exists liquidity_snapshots_token_time_idx
  on public.liquidity_snapshots (token_mint, snapshot_time desc);

-- Used by getAllLatestSnapshots (dashboard initial load).
create index if not exists liquidity_snapshots_time_idx
  on public.liquidity_snapshots (snapshot_time desc);

-- Lock the table down. The server uses the service-role key (bypasses RLS),
-- so leaving RLS enabled with no policies blocks anon/leaked-key access.
alter table public.liquidity_snapshots enable row level security;
