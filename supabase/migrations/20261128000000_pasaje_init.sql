-- PASAJE (Supabase / Postgres). Run once in the Supabase SQL editor (devnet data only).
-- Pattern: dogeon-sol/agent/supabase.sql — RLS on every table; public READ only where the data is public (units);
-- writes ONLY from the server with the service-role key (it bypasses RLS). There are deliberately NO insert/update/delete
-- policies, so a browser holding the anon/publishable key can never write.

-- Bus units (public: the rider app looks a unit up by name; the driver page shows its QR).
create table if not exists public.units (
  unit_pda        text primary key check (unit_pda ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  normalized_name text        not null unique check (char_length(normalized_name) between 1 and 32),
  display_name    text        not null,
  route           text        not null default '',
  driver          text        not null check (driver ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  active          boolean     not null default true,
  created_at      timestamptz not null default now()
);

-- Riders: pass owner (Solana pubkey = kind 0, Coco/EVM address = kind 1). Phone/PIN NEVER stored in clear:
-- phone_hash = sha256(server pepper || E.164 phone), pin_hash = scrypt/argon2 output (SMS lane).
create table if not exists public.riders (
  id          bigint generated always as identity primary key,
  owner       text        not null unique,
  kind        smallint    not null check (kind in (0, 1)),
  pass_pda    text        not null unique,
  alias       text        check (alias is null or char_length(alias) <= 32),
  phone_hash  text        check (phone_hash is null or phone_hash ~ '^[0-9a-f]{64}$'),
  pin_hash    text,
  created_at  timestamptz not null default now(),
  check ((kind = 0 and owner ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$') or (kind = 1 and owner ~ '^0x[0-9a-f]{40}$'))
);

-- Paid fares, written by the notifier from FarePaid events. One row per (tx signature, event index): idempotent.
create table if not exists public.payments (
  id            bigint generated always as identity primary key,
  sig           text        not null check (sig ~ '^[1-9A-HJ-NP-Za-km-z]{64,90}$'),
  ix            integer     not null check (ix >= 0),
  unit          text        not null,
  driver        text        not null,
  pass          text        not null,
  fares         integer     not null check (fares between 1 and 100),
  amount_units  numeric(20) not null check (amount_units >= 0),  -- USDC base units (6 decimals)
  ref           text,
  slot          bigint,
  confirmed_at  timestamptz not null default now(),
  unique (sig, ix)
);
create index if not exists payments_unit_time_idx on public.payments (unit, confirmed_at desc);

-- "Coros de lucha" (gifted fares): donations and claims (product point 7; written by the server only).
create table if not exists public.coros (
  id          bigint generated always as identity primary key,
  kind        text        not null check (kind in ('donation', 'claim')),
  pass        text        not null,
  fares       integer     not null check (fares between 1 and 100),
  attested_by text,                       -- driver pubkey that attested a claim
  sig         text,                       -- devnet tx (null = not on-chain yet)
  created_at  timestamptz not null default now()
);

-- Off-chain rail credits (coco-usdc, provider-bs, bridge-provider, pollar): one per rail_ref (sha256 of the rail's own id).
create table if not exists public.rail_credits (
  rail_ref    text primary key check (rail_ref ~ '^[0-9a-f]{64}$'),
  rail        text        not null check (rail in ('solana-direct', 'coco-usdc', 'provider-bs', 'bridge-provider', 'pollar')),
  owner       text        not null,
  kind        smallint    not null check (kind in (0, 1)),
  fares       integer     not null check (fares between 1 and 100),
  simulated   boolean     not null default true,   -- true = credit_pack was NOT sent (no live key): never shown as paid
  sig         text,                                -- credit_pack devnet tx when live
  created_at  timestamptz not null default now()
);

alter table public.units        enable row level security;
alter table public.riders       enable row level security;
alter table public.payments     enable row level security;
alter table public.coros        enable row level security;
alter table public.rail_credits enable row level security;

drop policy if exists "units public read" on public.units;
create policy "units public read" on public.units for select to anon, authenticated using (true);
-- riders, payments, coros, rail_credits: no policies at all = no anon access; the service role reads/writes them.
-- (A driver dashboard reads its unit's payments through the notifier/API, not straight from the browser.)

-- Messaging provider charges (premium short code, MO billing). The provider bills the rider's prepaid saldo; Pasaje
-- records each SIGNED billing callback and the commission it owes the provider, paid from Pasaje's bolivar float.
-- Written by sms-gateway/src/billing.mjs (service role, insert only). Amounts in bolivar cents.
create table if not exists public.provider_commissions (
  message_id text primary key,
  command text not null,
  status text not null check (status in ('billed', 'failed')),
  phone_ref text not null,               -- sha256(phone)[0..16], never the raw number
  tariff_cents bigint not null check (tariff_cents >= 0),
  provider_commission_cents bigint not null check (provider_commission_cents >= 0),
  paid_from text not null default 'pasaje_bs_float',
  float_after_cents bigint,
  billed_at text,
  recorded_at timestamptz not null default now()
);
alter table public.provider_commissions enable row level security;
-- no policies: only the service role (server) reads/writes; anon/authenticated get nothing.

-- ── Support bot hand-offs (soporte/): a person takes over the chat; phones/PINs are redacted before insert ──
create table if not exists public.handoffs (
  id bigint generated always as identity primary key,
  session text not null,
  intent text,
  summary text not null,           -- redacted (no phones, PINs, secrets)
  status text not null default 'open' check (status in ('open', 'taken', 'closed')),
  created_at timestamptz not null default now()
);
alter table public.handoffs enable row level security;   -- server (service role) only: no public policies

-- ── Live USDC/Bs rate history + rider rate alerts (extra benefit) ──
create table if not exists public.rate_history (
  id bigint generated always as identity primary key,
  source text not null,            -- 'bcv' | 'market' | 'manual'
  bs_per_usd numeric(14, 4) not null check (bs_per_usd > 0),
  observed_at timestamptz not null default now()
);
alter table public.rate_history enable row level security;
drop policy if exists "rate history is public" on public.rate_history;
create policy "rate history is public" on public.rate_history for select using (true);

create table if not exists public.rate_alerts (
  id bigint generated always as identity primary key,
  owner text not null,             -- rider pubkey or Coco address
  threshold_pct numeric(5, 2) not null default 2.00 check (threshold_pct > 0),
  channel text not null default 'app' check (channel in ('app', 'coco', 'telegram')),
  active boolean not null default true,
  last_notified_rate numeric(14, 4),
  created_at timestamptz not null default now(),
  unique (owner, channel)
);
alter table public.rate_alerts enable row level security;   -- server only
