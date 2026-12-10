-- Shortlisted: Supabase is the data plane.
--
--   Postgres   the record of every check and answer, the shared answer cache, rate limits and the daily budget
--   Realtime   streams a check to the page as each answer lands (sessions + searches are in the publication)
--   Auth       magic-link sign-in; RLS lets a founder manage only their own tracked startups
--   Cron+Net   re-checks tracked startups every Monday by calling the Worker; Vault holds its URL and secret
--
-- The Worker (a Durable Object per check) writes with the secret key. The browser reads with the publishable key,
-- under row-level security.

create schema if not exists private;

-- ── The record ──────────────────────────────────────────────────────────────────────────────────────────────

create table public.sessions (
  id           text primary key,                -- the id in /s/:id; unguessable, so a check is shareable by link
  domain       text not null,                   -- 'ramp.com': what history and tracking group by
  url          text not null,
  phase        text not null check (phase in ('reading', 'asking', 'deeper', 'advising', 'done', 'error')),
  company      text,
  category     text,
  profile      jsonb,                           -- what the site sells, and the buyer questions asked
  report       jsonb,                           -- verdict, leaderboard, map edges, gap pages, sources
  advice       jsonb,                           -- why you're missing + what to do
  recommended  int,                             -- denormalised from report for history charts
  answered     int,
  rank         int,
  leader       text,
  error        text,
  created_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index sessions_domain_created on public.sessions (domain, created_at desc);
create index sessions_url_created on public.sessions (url, created_at desc);

create table public.searches (
  session_id   text not null references public.sessions (id) on delete cascade,
  id           text not null,                   -- 'r1-0-US'
  pos          smallint not null,               -- display order within the check
  query        text not null,
  country      text not null check (country in ('US', 'CA')),
  round        smallint not null,
  status       text not null check (status in ('queued', 'running', 'done', 'blocked', 'failed')),
  present      boolean,                         -- Google showed an AI answer
  named_you    boolean,
  brands       text[] not null default '{}',
  citations    jsonb not null default '[]',
  answer_text  text,
  ms           int,
  note         text,
  updated_at   timestamptz not null default now(),
  primary key (session_id, id)
);

-- A founder's tracked startups, re-checked every Monday.
create table public.tracked (
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  domain       text not null check (domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  created_at   timestamptz not null default now(),
  primary key (user_id, domain)
);

-- ── The shared answer cache: a question asked today, by anyone, is answered from here ──────────────────────────

create table public.answers (
  query        text not null,                   -- lower-cased, whitespace-collapsed
  country      text not null,
  answer       jsonb not null,
  fetched_at   timestamptz not null default now(),
  primary key (query, country)
);

-- ── Limits: atomic counters, so a burst cannot overshoot the way an eventually-consistent store can ─────────────

create table public.counters (
  key          text primary key,
  n            int not null,
  expires_at   timestamptz not null
);

-- Count one use of `key` in a window of `window_seconds`; true while the count is within `max_uses`.
create function public.take(key text, max_uses int, window_seconds int)
returns boolean
language sql
set search_path = ''
as $$
  insert into public.counters as c (key, n, expires_at)
  values (take.key, 1, now() + make_interval(secs => take.window_seconds))
  on conflict (key) do update set
    n = case when c.expires_at < now() then 1 else c.n + 1 end,
    expires_at = case when c.expires_at < now() then excluded.expires_at else c.expires_at end
  returning n <= take.max_uses
$$;

-- ── Row-level security ──────────────────────────────────────────────────────────────────────────────────────

alter table public.sessions enable row level security;
alter table public.searches enable row level security;
alter table public.tracked enable row level security;
alter table public.answers enable row level security;   -- no policies: only the secret key reads or writes
alter table public.counters enable row level security;  -- no policies: only the secret key reads or writes

create policy "checks are readable" on public.sessions for select to anon, authenticated using (true);
create policy "searches are readable" on public.searches for select to anon, authenticated using (true);

create policy "read own tracked" on public.tracked for select to authenticated using (user_id = (select auth.uid()));
create policy "track for self" on public.tracked for insert to authenticated with check (user_id = (select auth.uid()));
create policy "untrack own" on public.tracked for delete to authenticated using (user_id = (select auth.uid()));

revoke execute on function public.take(text, int, int) from public, anon, authenticated;
grant execute on function public.take(text, int, int) to service_role;

-- ── Views ───────────────────────────────────────────────────────────────────────────────────────────────────

-- Every finished check of a domain. security_invoker keeps the view under the caller's RLS.
create view public.domain_history with (security_invoker = true) as
  select domain, id, company, recommended, answered, rank, leader, created_at, finished_at
  from public.sessions
  where phase = 'done';

-- The market across every check: how often each brand is named in a category.
create view public.brand_index with (security_invoker = true) as
  select s.category, b.brand, count(*)::int as named_in, count(distinct s.domain)::int as markets_checked
  from public.searches q
  join public.sessions s on s.id = q.session_id
  cross join lateral unnest(q.brands) as b(brand)
  where q.status = 'done' and q.present and s.category is not null
  group by s.category, b.brand;

grant select on public.domain_history, public.brand_index to anon, authenticated;

-- ── Realtime: the live page subscribes to its own check ─────────────────────────────────────────────────────

alter publication supabase_realtime add table public.sessions, public.searches;

-- ── Cron: the Monday re-check, and housekeeping ─────────────────────────────────────────────────────────────

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Posts every tracked domain to the Worker, which starts a check for each. The Worker's URL and shared secret live in
-- Vault (named 'recheck_url' and 'recheck_secret'), set once per project, never in a migration.
create function private.recheck_tracked()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  target text;
  secret text;
  domains jsonb;
begin
  select decrypted_secret into target from vault.decrypted_secrets where name = 'recheck_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'recheck_secret';
  if target is null or secret is null then
    raise warning 'recheck_tracked: recheck_url / recheck_secret are not in Vault';
    return null;
  end if;
  select coalesce(jsonb_agg(distinct domain), '[]'::jsonb) into domains from public.tracked;
  return net.http_post(
    url := target,
    headers := jsonb_build_object('content-type', 'application/json', 'authorization', 'Bearer ' || secret),
    body := jsonb_build_object('domains', domains),
    timeout_milliseconds := 30000
  );
end
$$;

select cron.schedule('recheck-tracked', '0 14 * * 1', 'select private.recheck_tracked()');  -- Mondays, 9:00 Toronto
select cron.schedule('purge-expired', '17 4 * * *', $$
  delete from public.counters where expires_at < now();
  delete from public.answers where fetched_at < now() - interval '30 days';
$$);
