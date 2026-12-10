-- The live page merges what it reads with what Realtime sends; updated_at says which copy of a check is newer.
alter table public.sessions add column updated_at timestamptz not null default now();
