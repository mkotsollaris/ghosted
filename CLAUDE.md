# CLAUDE.md

Guidance for Claude Code (and anyone else) working in this repository.

## This repository is public

Every commit is visible to the world. Before you commit:

- **No secrets.** Supabase secret keys (`sb_secret_…`), database passwords, the webfetch API key and `RECHECK_SECRET`
  live only in Worker secrets (`wrangler secret put`), in a local `.dev.vars` (gitignored), or in Supabase Vault.
  Never in code, comments, migrations, tests, or commit messages.
- **No project-specific values.** No Supabase project ref or URL, no Cloudflare account or `workers.dev` subdomain, no
  KV/D1 ids. Code reads them from `env`; `supabase/config.jsonc` reads them with `env(...)`.
- **No personal details.** No emails, names or local paths.
- Run `git diff --cached` and scan it before every commit. If a secret ever lands in a commit, rotate it. Rewriting
  history does not un-publish it.

## What this is

Ghosted ("Is AI ghosting your startup?"): paste a startup's URL, see whether Google's AI recommends it, who it names instead, and a plan to get
recommended. A check reads the site, asks Google the buyer questions in two rounds (US + Canada, then follow-ups about
the leaders), and writes the verdict and plan. It takes about a minute and streams live.

## Architecture: Cloudflare does the work, Supabase holds everything

| Piece | Where | What it does |
|---|---|---|
| Worker (`src/worker.ts`) | Cloudflare | Serves `public/` and a small API: `POST /api/sessions`, `GET /api/config`, `POST /api/recheck` |
| Durable Object `Session` (`src/session.ts`) | Cloudflare | One per check. Runs it in an alarm (reading → asking → deeper → advising → done) and writes every change through to Postgres |
| Workers AI | Cloudflare | Profiles the site, pulls brand names out of answers, writes the plan |
| Postgres | Supabase | `sessions`, `searches` (the record), `tracked`, `answers` (24 h shared cache), `counters` (rate limit + daily budget via the atomic `take()` function) |
| Realtime | Supabase | The page subscribes to its check's `sessions` and `searches` rows; this is the whole live view |
| Auth + RLS | Supabase | Magic-link sign-in. Anyone can read checks (ids are unguessable, links are shareable); founders manage only their own `tracked` rows |
| Cron + pg_net + Vault | Supabase | Mondays 14:00 UTC, `private.recheck_tracked()` posts tracked domains to `/api/recheck` (the Worker staggers them 90 s apart); its URL and secret are Vault secrets |
| Edge Function `reports` | Supabase | Mondays 15:00 UTC, Cron calls it: one email per founder (Auth gives the address, Resend sends), logged in `report_runs`, one-click unsubscribe by token. `{"dry": true}` renders without sending |
| Views | Supabase | `domain_history` (trend per domain), `brand_index` (who gets named per category, across all checks) |

Google answers come through [webfetch](https://webfetch.run) (`format: ai_overview`).

The Worker writes with the secret key over PostgREST (plain `fetch`, no client library). The browser uses supabase-js
with the publishable key; RLS is the only thing between it and the data, so every table needs RLS on and deliberate
policies.

## Layout

```
src/logic.ts          pure: brand cleaning, ranking (report), follow-ups, advice evidence + fallback. Tested.
src/logic.test.ts     bun test
src/sources.ts        the outside world: read the site, ask Google via webfetch, Workers AI prompts. Env type.
src/session.ts        the Durable Object that runs a check
src/db.ts             every Supabase call the Worker makes
src/database.types.ts generated: `bun run db:types`; do not edit
supabase/functions/   Edge Functions (Deno): `reports`, the Monday email
public/               the page: no framework, no build step. app.js renders; supa.js is all Supabase in the browser
supabase/migrations/  the schema; one file per change, never edit one that has been applied
```

## Commands

```bash
bun install
bun test src          # logic tests
bun run typecheck
bun run dev           # wrangler dev, with secrets from .dev.vars (copy .dev.vars.example)
bun run deploy        # wrangler deploy
bun run db:push       # apply new migrations to the linked Supabase project
bun run db:types      # regenerate src/database.types.ts after a schema change
bunx supabase functions deploy reports --use-api --no-verify-jwt --yes
```

Supabase CLI commands that change the hosted project need `--yes` in a non-interactive shell.

## Conventions

- **Keep logic pure.** Anything the page says is computed in `logic.ts` from plain data and tested. Network and model
  calls stay in `sources.ts`; database calls stay in `db.ts`.
- **Speed is the product.** Ask every question in a round at once, answer repeats from the shared cache, never make a
  check wait on a database write (`Session.persist` coalesces and chains them).
- **Schema changes:** add a migration, `db:push`, `db:types`, then typecheck. A new table gets RLS in the same
  migration. A function only the Worker calls gets `revoke execute … from public, anon, authenticated`.
- **Only name brands Google actually said.** `brandsIn` output passes `cleanBrand` and `inText`; keep it that way.
- Public spend guards: `SESSIONS_PER_IP_PER_HOUR` and `SEARCHES_PER_DAY` in `wrangler.toml`.
