# Setup Instructions

## Prerequisites
- Node.js 18+ installed
- npm installed

## Installation Steps

1. **Install root dependencies:**
```bash
npm install
```

2. **Install server dependencies:**
```bash
cd server
npm install
cd ..
```

3. **Install client dependencies:**
```bash
cd client
npm install
cd ..
```

Or use the convenience script:
```bash
npm run install-all
```

## Running the Application

### Option 1: Run both servers together
```bash
npm run dev
```

### Option 2: Run servers separately

**Terminal 1 - Backend:**
```bash
cd server
npm start
```

**Terminal 2 - Frontend:**
```bash
cd client
npm run dev
```

## Access the Application

- Frontend: http://localhost:3000
- Backend API: http://localhost:3001

## Daily snapshots & historical view

The app records hourly liquidity-depth snapshots for a basket of Solana stablecoins
(USDT, PYUSD, USDS, USDe, FDUSD, USDG, USDY, AUSD, sUSDe, deUSD) into Supabase, and
the **History** tab in the UI plots how depth evolves over time.

### 1. Provision Supabase

1. Create a project at [supabase.com](https://supabase.com) (free tier is fine — 10
   tokens × 24 snapshots/day stays well under any limits).
2. Open the SQL editor and run [`server/migrations/001_liquidity_snapshots.sql`](server/migrations/001_liquidity_snapshots.sql).
3. From Project Settings → API, grab:
   - **Project URL** → `SUPABASE_URL`
   - **service_role** secret → `SUPABASE_SERVICE_ROLE_KEY` (server-side only — never ship to the client).

### 2. Local env

Add to your `.env` (alongside the Jupiter key):

```
SUPABASE_URL=https://<your-project>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service_role secret>
CRON_SECRET=<any long random string>
```

`CRON_SECRET` is checked by the Vercel cron handler — locally you can leave it
unset and the check is skipped.

### 3. Vercel env

Mirror the same three variables in **Vercel → Project → Settings → Environment
Variables** (Production + Preview). After deploying, Vercel will pick up the cron
schedule from [`vercel.json`](vercel.json) automatically.

### 4. Trigger snapshots

- **Locally** (one-off, all tokens):
  ```bash
  node server/scripts/runLiquiditySnapshot.js
  ```
- **Locally, single token**:
  ```bash
  node server/scripts/runLiquiditySnapshot.js --token USDT
  ```
- **Locally, batch**:
  ```bash
  node server/scripts/runLiquiditySnapshot.js --batch 0 --size 1
  ```
- **Production**: 10 staggered Vercel cron jobs run every hour
  (one token per cron, every 3 minutes from `:00` through `:27`). Each one fits
  inside the 60s function timeout and writes one row to `liquidity_snapshots`.

### 5. View the history

Open the deployed app, click the **History** tab, pick a token and a time range
(7d / 30d / 90d / 1y). Two charts show:

- Max routable trade size (USD) over time
- Price impact at $100K / $1M / $10M trade sizes over time

### Adding more tokens

Edit [`server/config/knownTokens.js`](server/config/knownTokens.js) and add to
`STABLECOINS` (or extend `KNOWN_TOKENS` with non-stables). If you add an 11th
token, add a corresponding cron entry in `vercel.json` so it gets snapshotted.

## Troubleshooting

### "vite: command not found"
- Make sure you've installed client dependencies: `cd client && npm install`

### "Cannot connect to API"
- Make sure the backend server is running on port 3001
- Check that CORS is enabled (it should be by default)

### "Failed to fetch tokens"
- Check your internet connection
- Verify Jupiter API is accessible: https://token.jup.ag/all

