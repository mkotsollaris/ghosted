# Supabase

The schema, auth settings and schedule for Ghosted. See `../CLAUDE.md` for how the pieces fit.

## Set up a project

```bash
supabase link --project-ref <ref>
supabase db push --remote --yes

# Auth redirects point at wherever the Worker is served; sign-in email goes through Resend SMTP:
SHORTLISTED_SITE_URL=https://<your-worker-host> \
SHORTLISTED_REDIRECT_URL='https://<your-worker-host>/**' \
GHOSTED_EMAIL_FROM=<sender@your-verified-domain> \
RESEND_API_KEY=<a sending-only Resend key> \
supabase config push --remote --yes
```

The Monday re-check and report need Vault secrets. Set them once in the SQL editor (never in a migration, because this repo
is public):

```sql
select vault.create_secret('https://<your-worker-host>/api/recheck', 'recheck_url');
select vault.create_secret('<same value as the Worker secret RECHECK_SECRET>', 'recheck_secret');
select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/reports', 'reports_url');
select vault.create_secret('<same value as the function secret REPORTS_SECRET>', 'reports_secret');
```

The `reports` function's own secrets (`supabase secrets set`): `REPORTS_SECRET`, `SITE_URL`, and, to actually send,
`RESEND_API_KEY` and `REPORT_FROM` (an address on a domain verified in Resend). Without the last two it renders the
reports and logs them as skipped.
