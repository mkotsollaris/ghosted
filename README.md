# Shortlisted

Paste a startup's website and find out whether Google's AI recommends it, and who it recommends instead.

## What it does

1. **Reads your site** to work out what you sell and who buys it.
2. **Asks Google** the questions your buyers ask, the way they ask them, and reads the AI answers.
3. **Counts who gets named.** You get a shortlist rank, the competitors that beat you, and the pages Google cited.
4. **Writes a plan:** why you're missing, and what to change so AI search starts recommending you.

Results stream in live as each answer lands, so a check takes about a minute.

## Built with

- **[webfetch.run](https://webfetch.run)**, the provider for Google's AI answers. Each buyer question goes to Google
  through webfetch's `ai_overview` format, which returns the AI answer and the pages it cited, live.
- **Supabase**, where everything is kept and seen. Postgres holds every check and answer, the shared answer cache, and
  the rate limits. Realtime streams a check to the page as each answer lands. Auth handles magic-link sign-in. Cron,
  pg_net and Vault run the Monday re-check. Row-level security lets the browser read results directly.
- **Cloudflare Workers**, where the work runs. One Worker serves the page and API. A Durable Object runs each check.
  Workers AI reads the answers and writes the plan.

See [CLAUDE.md](CLAUDE.md) for the architecture and how to run it.

## Status

Early, and built in the open. The code is landing here a piece at a time.
