// Supabase is the data plane: the record of every check, the shared answer cache, and the rate limits all live in
// Postgres. The Worker talks to it over the REST API (PostgREST) with the secret key: plain fetch, nothing to bundle.
// The browser reads the same tables with the publishable key under row-level security, and gets live updates through
// Realtime (see supabase/migrations).

import { mentionsYou, type Answer, type Country, type Profile, type Report, type Search } from './logic'
import type { Database } from './database.types'
import type { Env } from './sources'

type Tables = Database['public']['Tables']
type SessionInsert = Tables['sessions']['Insert']
type SearchInsert = Tables['searches']['Insert']

const rest = (env: Env, path: string, init: RequestInit & { prefer?: string } = {}) =>
  fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_SECRET_KEY,
      authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
      'content-type': 'application/json',
      ...(init.prefer ? { prefer: init.prefer } : {}),
    },
  })

const fail = async (at: string, res: Response) => {
  console.error(JSON.stringify({ at, status: res.status, body: (await res.text()).slice(0, 300) }))
}

const upsert = async (env: Env, table: keyof Tables, rows: object[], onConflict: string) => {
  if (rows.length === 0) return
  const res = await rest(env, `${table}?on_conflict=${onConflict}`, {
    method: 'POST',
    body: JSON.stringify(rows),
    prefer: 'resolution=merge-duplicates,return=minimal',
  })
  if (!res.ok) await fail(`supabase.upsert.${table}`, res)
}

const rpc = async <T>(env: Env, fn: string, args: object): Promise<T | null> => {
  const res = await rest(env, `rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) })
  if (!res.ok) {
    await fail(`supabase.rpc.${fn}`, res)
    return null
  }
  return (await res.json()) as T
}

export const domainOf = (url: string) => new URL(url).hostname.replace(/^www\./, '').toLowerCase()

// ── The record ──────────────────────────────────────────────────────────────────────────────────────────────

export type SessionRecord = {
  id: string
  url: string
  phase: SessionInsert['phase']
  profile?: Profile
  advice?: unknown
  error?: string
  createdAt: string
  finishedAt?: string
}

type Json = SessionInsert['report']
const json = (v: unknown) => (v ?? null) as Json

export const saveSession = (env: Env, s: SessionRecord, r: Report | null) => {
  const row: SessionInsert = {
    id: s.id,
    domain: domainOf(s.url),
    url: s.url,
    phase: s.phase,
    company: s.profile?.company ?? null,
    category: s.profile?.category || null,
    profile: json(s.profile),
    report: json(r),
    advice: json(s.advice),
    recommended: r?.recommended ?? null,
    answered: r?.answered ?? null,
    rank: r?.rank ?? null,
    leader: r?.brands.find((b) => !b.you)?.name ?? null,
    error: s.error ?? null,
    created_at: s.createdAt,
    finished_at: s.finishedAt ?? null,
    updated_at: new Date().toISOString(),
  }
  return upsert(env, 'sessions', [row], 'id')
}

export const saveSearches = (env: Env, sessionId: string, items: { search: Search; pos: number }[], profile: Profile | undefined) =>
  upsert(
    env,
    'searches',
    items.map(
      ({ search: x, pos }): SearchInsert => ({
        session_id: sessionId,
        id: x.id,
        pos,
        query: x.query,
        country: x.country,
        round: x.round,
        status: x.status,
        present: x.answer?.present ?? null,
        named_you: x.answer && profile ? mentionsYou(x.answer, profile) : null,
        brands: x.answer?.brands ?? [],
        citations: (x.answer?.citations ?? []) as NonNullable<Json>,
        answer_text: x.answer?.text ?? null,
        ms: x.ms ?? null,
        note: x.note ?? null,
        updated_at: new Date().toISOString(),
      }),
    ),
    'session_id,id',
  )

/** A check of this exact URL started within the last `withinSeconds` that has not failed: reused, not re-run. */
export const recentSession = async (env: Env, url: string, withinSeconds: number): Promise<string | null> => {
  const since = new Date(Date.now() - withinSeconds * 1000).toISOString()
  const q = new URLSearchParams({ select: 'id', url: `eq.${url}`, phase: 'neq.error', created_at: `gte.${since}`, order: 'created_at.desc', limit: '1' })
  const res = await rest(env, `sessions?${q}`)
  if (!res.ok) return null
  const rows = (await res.json()) as { id: string }[]
  return rows[0]?.id ?? null
}

// ── The shared answer cache ─────────────────────────────────────────────────────────────────────────────────

export const answerKey = (query: string) => query.toLowerCase().replace(/\s+/g, ' ').trim()

/** An answer to this question fetched within `maxAgeSeconds`, by any check. */
export const cachedAnswer = async (env: Env, query: string, country: Country, maxAgeSeconds: number): Promise<Answer | null> => {
  const since = new Date(Date.now() - maxAgeSeconds * 1000).toISOString()
  const q = new URLSearchParams({ select: 'answer', query: `eq.${answerKey(query)}`, country: `eq.${country}`, fetched_at: `gte.${since}` })
  const res = await rest(env, `answers?${q}`)
  if (!res.ok) return null
  const rows = (await res.json()) as { answer: Answer }[]
  return rows[0]?.answer ?? null
}

export const storeAnswer = (env: Env, query: string, country: Country, answer: Answer) =>
  upsert(env, 'answers', [{ query: answerKey(query), country, answer, fetched_at: new Date().toISOString() }], 'query,country')

// ── Limits ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * One use of `key` in a rolling window; false once it is over `max`. Atomic in Postgres, so concurrent searches cannot
 * overshoot. If Supabase cannot answer, it allows: a database blip should not stop a check that is already running.
 */
export const take = async (env: Env, key: string, max: number, windowSeconds: number): Promise<boolean> =>
  (await rpc<boolean>(env, 'take', { key, max_uses: max, window_seconds: windowSeconds })) ?? true
