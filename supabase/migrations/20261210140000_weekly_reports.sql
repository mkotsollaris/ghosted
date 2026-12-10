-- The Monday report: an email to each signed-in founder about the startups they track, after the re-checks have run.
--
--   Cron (Mon 15:00 UTC) → private.send_weekly_reports() → pg_net → Edge Function `reports`
--   The function reads tracked + domain_history, gets each founder's address from Auth, and sends through Resend.
--
-- Opt-out is per founder: one click in any report (a token, no sign-in needed) or the toggle on the page.

alter table public.tracked
  add column weekly_email boolean not null default true,
  add column unsubscribe_token uuid not null default gen_random_uuid();
create unique index tracked_unsubscribe_token on public.tracked (unsubscribe_token);

-- A founder may change only the email switch on their own rows; nothing else in `tracked` is updatable from the page.
create policy "update own tracked" on public.tracked for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke update on public.tracked from anon, authenticated;
grant update (weekly_email) on public.tracked to authenticated;

-- Every report sent (or attempted): the audit trail, and what stops a retry from mailing anyone twice in a week.
create table public.report_runs (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  week        date not null,                     -- the Monday the report is for
  domains     text[] not null,
  status      text not null check (status in ('sent', 'failed', 'skipped')),
  error       text,
  created_at  timestamptz not null default now()
);
create unique index report_runs_one_per_week on public.report_runs (user_id, week) where status = 'sent';
alter table public.report_runs enable row level security;   -- no policies: only the Edge Function reads or writes

-- Calls the Edge Function. Its URL and shared secret are Vault secrets ('reports_url', 'reports_secret').
create function private.send_weekly_reports()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  target text;
  secret text;
begin
  select decrypted_secret into target from vault.decrypted_secrets where name = 'reports_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'reports_secret';
  if target is null or secret is null then
    raise warning 'send_weekly_reports: reports_url / reports_secret are not in Vault';
    return null;
  end if;
  return net.http_post(
    url := target,
    headers := jsonb_build_object('content-type', 'application/json', 'authorization', 'Bearer ' || secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
end
$$;

-- An hour after the re-checks start (they are staggered over ~40 minutes), so every report has this week's numbers.
select cron.schedule('weekly-reports', '0 15 * * 1', 'select private.send_weekly_reports()');
