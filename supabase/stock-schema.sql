-- Bol-Khata stock (ADR docs/decisions/003-stock.md, section 6.2). Run AFTER supabase/schema.sql.
-- Supabase -> SQL Editor -> New query -> paste this whole file -> Run. Safe to run again.
-- Stock lives in its own row per khata, so nothing here can change a ledger row or a balance.

create table if not exists public.khata_stock (
  id         text primary key references public.khata(id) on delete cascade,
  data       jsonb not null
             check (jsonb_typeof(data) = 'object'
                    and data ? 'settings' and data ? 'items' and data ? 'movements'
                    -- on-hand is computed from movements, never stored
                    and not (data -> 'items' @? '$[*].on_hand')
                    and not (data -> 'items' @? '$[*].on_hand_base')),
  version    integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists khata_stock_touch on public.khata_stock;
create trigger khata_stock_touch before update on public.khata_stock
  for each row execute function public.khata_touch();

alter table public.khata_stock enable row level security;
revoke all on public.khata_stock from anon, authenticated;
grant select, insert, update, delete on public.khata_stock to service_role;

-- Plus entitlement (ADR 003 §5.6). Server-only; the app never sends a plan. Not read by the server
-- yet: for the finale the server uses env PLUS_DEMO_KHATAS. Razorpay fills this later (P2).
create table if not exists public.entitlements (
  khata_id    text primary key references public.khata(id) on delete cascade,
  plan        text not null default 'free' check (plan in ('free', 'plus')),
  source      text not null default 'demo' check (source in ('demo', 'razorpay')),
  valid_until timestamptz,
  created_at  timestamptz not null default now()
);
alter table public.entitlements enable row level security;
revoke all on public.entitlements from anon, authenticated;
grant select, insert, update, delete on public.entitlements to service_role;
