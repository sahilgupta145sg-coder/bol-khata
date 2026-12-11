-- Bol-Khata table for Supabase (ADR docs/decisions/001-storage.md, section 6.4).
-- Run once: Supabase -> SQL Editor -> New query -> paste this whole file -> Run.
-- Safe to run again (it only creates what is missing).

-- Bol-Khata: one row per khata. Balances are never stored: computed from entries.
create table if not exists public.khata (
  id            text primary key
                check (id = 'default' or id ~ '^[a-z0-9]{16,40}$'),
  data          jsonb not null
                check (jsonb_typeof(data) = 'object'
                       and data ? 'shop' and data ? 'customers' and data ? 'entries'
                       -- invariant 1: no stored balance on any customer
                       and not (data -> 'customers' @? '$[*].balance')),
  version       integer not null default 1 check (version > 0),
  -- P0-2: the Google (Supabase Auth) user who owns this khata; null = guest khata
  owner_user_id uuid unique references auth.users(id) on delete cascade,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create or replace function public.khata_touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists khata_touch on public.khata;
create trigger khata_touch before update on public.khata
  for each row execute function public.khata_touch();

-- Only our server (secret / service_role key) may touch this table. Browsers get nothing.
alter table public.khata enable row level security;
revoke all on public.khata from anon, authenticated;
grant select, insert, update, delete on public.khata to service_role;
