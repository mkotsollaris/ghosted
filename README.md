# 👻 Ghosted

> **Read-only archive.** Ghosted was built at a hackathon on Dec 10, 2026. New checks, weekly re-checks and emails are switched off (`READ_ONLY` in `wrangler.toml`, and the cron jobs are unscheduled in `supabase/migrations/20261211120000_read_only_archive.sql`). Every check it ran is still browsable at the link below.

**Is AI ghosting your startup?**

**Try it: [ghosted.mkotsollari.workers.dev](https://ghosted.mkotsollari.workers.dev)**

When your buyers ask Google's AI what to use, it names a few companies. Paste your startup's website and in about a
minute you'll know if you're one of them, who it's seeing instead, and what to change so it starts recommending you.

## What it does

1. **Reads your site** to work out what you sell and who buys it.
2. **Asks Google** the questions your buyers ask, from real browsers in the US and Canada, and reads the AI answers.
3. **Goes deeper.** Round 2 asks about the leaders and their alternatives, while round 1 is still finishing.
4. **Counts who gets named.** You get a rank, the competitors that beat you, and the pages Google cited for them.
5. **Writes a plan:** why you're being ghosted, and what to change.
6. **Keeps watching.** Track a startup and it is re-checked every Monday, with an email on how it moved.

Every answer streams onto the page the moment it lands: a ticker, a leaderboard that reorders itself, and confetti when
Google names you.

## How Ghosted uses Supabase

Supabase is the data plane: everything Ghosted knows lives there, and everything you see on the page comes from there.
Cloudflare only does the work in between.

| Supabase feature | What Ghosted uses it for |
|---|---|
| **Postgres** | The record of every check (`sessions`) and every Google answer (`searches`): brands named, pages cited, timing. Shared links, history and the weekly report all read the same rows. |
| **Realtime** | The live view. The page subscribes to its check's rows (`postgres_changes`), so each answer appears the moment the Worker writes it. There is no WebSocket server and no polling of our own. The landing page's *Live on Ghosted* strip is a second subscription, to every check as it starts and finishes. |
| **Row-level security** | Lets the browser read Postgres directly with the public key. Checks are readable by anyone (ids are unguessable, links are shareable). A signed-in founder can see, add and remove only their own tracked startups, and can change only the email switch on them, enforced down to the column. Cache, counters and the report log have RLS on and no policies, so only the server key can touch them. |
| **Postgres functions** | `take()` is an atomic counter in one `insert … on conflict` statement. It backs the per-IP rate limit and the daily search budget, so a burst of parallel searches cannot overshoot the way an eventually-consistent store can. |
| **Postgres as a cache** | `answers` holds every Google answer for 24 hours. A question anyone asked today is answered instantly, which is why a check can finish in under a minute. |
| **Views** | `domain_history` is the trend of one startup across checks, drawn as bars on the page. `brand_index` counts who gets named per category across every check: the market as AI sees it, growing with each founder who checks. Both are `security_invoker`, so RLS still applies. |
| **Auth** | Magic-link sign-in, no passwords. The weekly report gets each founder's address from Auth through the admin API. |
| **Cron + pg_net** | Every Monday, `pg_cron` runs a function that `pg_net` uses to post every tracked domain to the Worker, which starts the re-checks 90 s apart. An hour later a second job triggers the report. The schedule lives in the database, next to the data it reads. |
| **Vault** | The Worker's URL and the shared secrets those cron jobs send are stored encrypted in Vault, never in a migration (this repo is public). |
| **Edge Functions** | `reports` (Deno) builds each founder's Monday email from Postgres, sends it through Resend, and logs it in `report_runs` so nobody is mailed twice in a week. It also serves the one-click unsubscribe link. |
| **Generated types** | `supabase gen types` turns the schema into `src/database.types.ts`, so every row the Worker writes is type-checked against the real tables. |
| **Migrations + config as code** | The whole backend, from schema, RLS, Realtime publication and cron jobs to auth settings, is in `supabase/`, applied with `supabase db push` and `supabase config push`. |

```
 browser ──(publishable key, RLS)──▶ Supabase ◀──(secret key)── Worker + Durable Object ──▶ webfetch.run → Google
    ▲            Realtime ◀──────────── Postgres ──── Cron + pg_net ──▶ Worker (/api/recheck)
    └────────────────────────────────── Edge Function `reports` ──▶ Resend ──▶ your inbox, Mondays
```

## Built with

- **[Supabase](https://supabase.com)**, where everything is kept and seen (above).
- **[webfetch.run](https://webfetch.run)**, the provider for Google's AI answers. Each buyer question goes to Google
  through webfetch's `ai_overview` format, which returns the AI answer and the pages it cited, live.
- **Cloudflare Workers**, where the work runs. One Worker serves the page and API. A Durable Object runs each check.
  Workers AI reads the answers and writes the plan.

See [CLAUDE.md](CLAUDE.md) for the architecture and how to run it yourself.
