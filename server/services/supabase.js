// Supabase client for storing and retrieving liquidity depth snapshots.
// Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY env vars.

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.warn('WARNING: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not set. Database operations will fail.');
}

const supabase = SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
  : null;

export function getSupabaseClient() {
  if (!supabase) {
    throw new Error('Supabase client not initialized. Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY env vars.');
  }
  return supabase;
}

// Insert a new liquidity snapshot row
export async function insertSnapshot(snapshotData) {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('liquidity_snapshots')
    .insert(snapshotData)
    .select()
    .single();

  if (error) {
    throw new Error(`Supabase insert failed: ${error.message}`);
  }
  return data;
}

// Get the latest snapshot for a specific token
export async function getLatestSnapshot(tokenMint) {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('liquidity_snapshots')
    .select('*')
    .eq('token_mint', tokenMint)
    .eq('status', 'success')
    .order('snapshot_time', { ascending: false })
    .limit(1)
    .single();

  if (error && error.code !== 'PGRST116') {
    throw new Error(`Supabase query failed: ${error.message}`);
  }
  return data || null;
}

// Get all snapshots for a list of tokens within a time range. Used by the
// cross-token comparison endpoint so we hit Supabase once instead of N times.
export async function getSnapshotsForTokensInRange(tokenMints, fromIso, toIso) {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('liquidity_snapshots')
    .select('snapshot_time, depth_data, status, token_mint, warning')
    .in('token_mint', tokenMints)
    .gte('snapshot_time', fromIso)
    .lte('snapshot_time', toIso)
    .order('snapshot_time', { ascending: true });

  if (error) {
    throw new Error(`Supabase batch query failed: ${error.message}`);
  }
  return data || [];
}

// Get all snapshots for a token within a time range, oldest first.
// Used by the time-series view to plot how depth evolves over time.
export async function getSnapshotsByTokenInRange(tokenMint, fromIso, toIso) {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('liquidity_snapshots')
    .select('snapshot_time, baseline_price, max_trade_usd, max_price_impact, depth_data, status, points_count, warning')
    .eq('token_mint', tokenMint)
    .gte('snapshot_time', fromIso)
    .lte('snapshot_time', toIso)
    .order('snapshot_time', { ascending: true });

  if (error) {
    throw new Error(`Supabase query failed: ${error.message}`);
  }
  return data || [];
}

// Get latest snapshots for all known tokens
export async function getAllLatestSnapshots() {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('liquidity_snapshots')
    .select('*')
    .in('status', ['success', 'partial'])
    .order('snapshot_time', { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(`Supabase query failed: ${error.message}`);
  }

  // Deduplicate: keep only the latest per token_mint
  const latestByToken = new Map();
  for (const row of (data || [])) {
    if (!latestByToken.has(row.token_mint)) {
      latestByToken.set(row.token_mint, row);
    }
  }
  return Array.from(latestByToken.values());
}

export default supabase;
