-- VL Finance Risk System — Supabase schema
-- Paste this whole file into: Supabase project -> SQL Editor -> New query -> Run

create extension if not exists pgcrypto;

-- ============ portfolios ============
create table if not exists portfolios (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  type text not null check (type in ('Investment', 'Trading')),
  capital numeric not null default 0,
  cash numeric not null default 0,
  capital_currency text not null default 'EUR',
  created_at timestamptz not null default now()
);
alter table portfolios enable row level security;
create policy "portfolios_select_own" on portfolios for select using (user_id = auth.uid());
create policy "portfolios_insert_own" on portfolios for insert with check (user_id = auth.uid());
create policy "portfolios_update_own" on portfolios for update using (user_id = auth.uid());
create policy "portfolios_delete_own" on portfolios for delete using (user_id = auth.uid());

-- ============ positions ============
create table if not exists positions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  portfolio_id uuid not null references portfolios(id) on delete cascade,
  ticker text not null,
  market_symbol text,
  asset_class text not null,
  direction text not null check (direction in ('Long', 'Short')),
  entry_price numeric not null default 0,
  current_price numeric not null default 0,
  quantity numeric not null default 0,
  currency text not null default 'USD',
  quote_currency text not null default 'USD',
  date_opened date,
  stop_loss numeric default 0,
  target_price numeric default 0,
  leverage numeric default 1,
  realized_pnl numeric default 0,
  tags text[] default '{}',
  thesis text default '',
  conviction text default 'Medium',
  holding_period text default '',
  catalysts text default '',
  risks text default '',
  journal text default '',
  last_price_sync text,
  last_added timestamptz,
  created_at timestamptz not null default now()
);
alter table positions enable row level security;
create policy "positions_select_own" on positions for select using (user_id = auth.uid());
create policy "positions_insert_own" on positions for insert with check (user_id = auth.uid());
create policy "positions_update_own" on positions for update using (user_id = auth.uid());
create policy "positions_delete_own" on positions for delete using (user_id = auth.uid());

-- ============ closed_trades ============
create table if not exists closed_trades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  portfolio_id uuid references portfolios(id) on delete set null,
  ticker text not null,
  market_symbol text,
  asset_class text not null,
  direction text not null,
  entry_price numeric,
  current_price numeric,
  quantity numeric,
  currency text,
  quote_currency text,
  date_opened date,
  stop_loss numeric,
  target_price numeric,
  leverage numeric,
  realized_pnl numeric,
  tags text[] default '{}',
  thesis text default '',
  conviction text,
  holding_period text,
  catalysts text default '',
  risks text default '',
  journal text default '',
  last_price_sync text,
  last_added timestamptz,
  status text default 'Closed',
  portfolio_type text,
  date_closed date,
  exit_price numeric,
  native_realized_pnl numeric,
  realized_pnl_currency text,
  fx_rate_used jsonb,
  created_at timestamptz not null default now()
);
alter table closed_trades enable row level security;
create policy "closed_trades_select_own" on closed_trades for select using (user_id = auth.uid());
create policy "closed_trades_insert_own" on closed_trades for insert with check (user_id = auth.uid());
-- deliberately no update/delete policy: closed trades are a historical record

-- ============ risk_rules (one row per user) ============
create table if not exists risk_rules (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  max_risk_per_trade_pct numeric not null default 0.5,
  max_gross_exposure_pct numeric not null default 200,
  max_position_concentration_pct numeric not null default 30,
  max_theme_concentration_pct numeric not null default 45
);
alter table risk_rules enable row level security;
create policy "risk_rules_select_own" on risk_rules for select using (user_id = auth.uid());
create policy "risk_rules_insert_own" on risk_rules for insert with check (user_id = auth.uid());
create policy "risk_rules_update_own" on risk_rules for update using (user_id = auth.uid());

-- ============ snapshots (append-only NAV history) ============
create table if not exists snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  "timestamp" timestamptz not null default now(),
  nav numeric,
  capital numeric,
  gross_exposure numeric,
  net_exposure numeric,
  pnl numeric,
  risk numeric,
  reporting_currency text,
  fx_rates jsonb default '{}',
  missing_fx text[] default '{}',
  positions_count int,
  data_health jsonb default '[]'
);
alter table snapshots enable row level security;
create policy "snapshots_select_own" on snapshots for select using (user_id = auth.uid());
create policy "snapshots_insert_own" on snapshots for insert with check (user_id = auth.uid());
-- deliberately no update/delete policy: snapshots are immutable history

-- ============ audit_log (append-only, tamper-resistant) ============
create table if not exists audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  action text not null,
  details text default '',
  "timestamp" timestamptz not null default now(),
  user_email text
);
alter table audit_log enable row level security;
create policy "audit_log_select_own" on audit_log for select using (user_id = auth.uid());
create policy "audit_log_insert_own" on audit_log for insert with check (user_id = auth.uid());
-- deliberately no update/delete policy at all: this is what makes the audit trail
-- actually tamper-resistant (today anyone can clear it from devtools/localStorage)

-- ============ price_history (shared public market data cache) ============
create table if not exists price_history (
  symbol text not null,
  date date not null,
  close numeric not null,
  source text,
  primary key (symbol, date)
);
alter table price_history enable row level security;
create policy "price_history_select_all" on price_history for select using (auth.role() = 'authenticated');
create policy "price_history_insert_all" on price_history for insert with check (auth.role() = 'authenticated');
create policy "price_history_update_all" on price_history for update using (auth.role() = 'authenticated');
