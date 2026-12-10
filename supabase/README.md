# Supabase

The schema, auth settings and schedule for Shortlisted. See `../CLAUDE.md` for how the pieces fit.

## Set up a project

```bash
supabase link --project-ref <ref>
supabase db push --remote --yes

# Auth redirects point at wherever the Worker is served:
SHORTLISTED_SITE_URL=https://<your-worker-host> \
SHORTLISTED_REDIRECT_URL='https://<your-worker-host>/**' \
supabase config push --remote --yes
```

The Monday re-check needs two Vault secrets. Set them once in the SQL editor (never in a migration, because this repo
is public):

```sql
select vault.create_secret('https://<your-worker-host>/api/recheck', 'recheck_url');
select vault.create_secret('<same value as the Worker secret RECHECK_SECRET>', 'recheck_secret');
```
