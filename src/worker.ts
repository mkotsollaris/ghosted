// Ghosted: paste a startup's URL, see whether Google's AI recommends it, and who it recommends instead.
// The Worker serves the page (static assets) and a small API; each check runs in its own Durable Object and records
// itself in Supabase, which the page reads and watches directly.

import { recentSession, take } from './db'
import { normalizeUrl } from './logic'
import { Session } from './session'
import type { Env } from './sources'

export { Session }

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

const newId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return [...bytes].map((b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('')
}

/** Start a check in its own Durable Object (now, or after `delayMs`); it returns once the check's row exists. */
const startSession = async (env: Env, target: URL, delayMs = 0): Promise<string> => {
  const id = newId()
  await env.SESSIONS.get(env.SESSIONS.idFromName(id)).fetch('https://session/start', { method: 'POST', body: JSON.stringify({ id, url: target.toString(), delayMs }) })
  return id
}

// Constant-time compare for the re-check secret.
const same = (a: string, b: string) => {
  if (!a || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url)

    // READ-ONLY ARCHIVE (since 2026-12-11, after the hackathon): every check already made stays browsable, nothing new
    // starts. New checks and the Monday re-check are refused here, whatever the page or the cron sends.
    const readOnly = env.READ_ONLY === '1'
    if (readOnly && url.pathname === '/api/sessions' && req.method === 'POST')
      return json({ error: 'Ghosted is a read-only archive now. Browse the checks that were made.' }, 410)
    if (readOnly && url.pathname === '/api/recheck' && req.method === 'POST') return json({ started: 0, readOnly: true })

    if (url.pathname === '/api/sessions' && req.method === 'POST') {
      const body = (await req.json().catch(() => ({}))) as { url?: string; fresh?: boolean }
      const target = normalizeUrl(String(body.url ?? ''))
      if (!target) return json({ error: 'Paste a website address, like ramp.com.' }, 400)

      // The same site asked again within the hour opens the check already running (or done) for it: instant for the
      // second person, and no second bill.
      // ("Run it again live" on a finished check asks for a fresh one; the rate limit below still applies.)
      const existing = body.fresh ? null : await recentSession(env, target.toString(), 3600)
      if (existing) return json({ id: existing, reused: true })

      const ip = req.headers.get('cf-connecting-ip') ?? 'unknown'
      if (!(await take(env, `ip:${ip}`, Number(env.SESSIONS_PER_IP_PER_HOUR || 6), 3600)))
        return json({ error: 'That’s a lot of startups for one hour. Try again in a bit.' }, 429)

      return json({ id: await startSession(env, target) })
    }

    // The browser talks to Supabase directly (live updates, sign-in, tracking, history) with the public, RLS-bound key.
    if (url.pathname === '/api/config') return json({ supabaseUrl: env.SUPABASE_URL, supabaseKey: env.SUPABASE_PUBLISHABLE_KEY, readOnly })

    // Called by Supabase Cron (pg_net) every Monday with every tracked domain; the shared secret lives in Vault there.
    if (url.pathname === '/api/recheck' && req.method === 'POST') {
      if (!same(req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '', env.RECHECK_SECRET ?? '')) return json({ error: 'unauthorized' }, 401)
      const { domains } = (await req.json().catch(() => ({}))) as { domains?: string[] }
      const targets = (domains ?? []).slice(0, 25).map((d) => normalizeUrl(d)).filter((t): t is URL => !!t)
      // Staggered, 90 s apart: each check asks ~13 Google questions, and 25 at once would be ~250 at once.
      ctx.waitUntil(Promise.allSettled(targets.map((t, i) => startSession(env, t, i * 90_000))))
      return json({ started: targets.length })
    }

    if (url.pathname.startsWith('/api/')) return json({ error: 'not_found' }, 404)
    return env.ASSETS.fetch(req)
  },
}
