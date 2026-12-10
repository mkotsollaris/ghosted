# Shortlisted

Paste a startup's website and find out whether Google's AI recommends it, and who it recommends instead.

## What it does

1. **Reads your site** to work out what you sell and who buys it.
2. **Asks Google** the questions your buyers ask, the way they ask them, and reads the AI answers.
3. **Counts who gets named.** You get a shortlist rank, the competitors that beat you, and the pages Google cited.
4. **Writes a plan:** why you're missing, and what to change so AI search starts recommending you.

Results stream in live as each answer lands, so a check takes about a minute.

## Built with

- **Cloudflare Workers.** The app and API run in one Worker. A Durable Object runs each check and streams progress over a WebSocket. Workers AI reads the answers, and KV caches them.
- **Supabase.** Postgres keeps every check and every answer. Auth sends magic-link sign-in. Row-level security lets the browser read public results directly.

## Status

Early, and built in the open. The code is landing here a piece at a time.
