// One check = one Durable Object. It runs the interrogation (an alarm with a minute of wall-clock) and writes every
// change to Supabase as it happens; the page watches those rows through Supabase Realtime. So Cloudflare does the work
// and Supabase is where everything is seen: a shared link, the history, and the live view all read the same rows.
//
// SPEED is the product. A Google search through webfetch takes ~9 s (median), so nothing waits for anything it does
// not need: the site is read with a plain fetch first (sub-second), every question in a round is asked at once, and a
// question already asked today, by anyone, is answered from the shared cache in Postgres.

import { evidenceFor, fallbackAdvice, followUps, normalizeUrl, report, type Advice, type Country, type Profile, type Search } from './logic'
import { cachedAnswer, saveSearches, saveSession, storeAnswer, take } from './db'
import { adviseOn, askGoogle, brandsIn, profileOf, readSite, type Env } from './sources'

export type Phase = 'reading' | 'asking' | 'deeper' | 'advising' | 'done' | 'error'

export type State = {
  id: string
  url: string
  createdAt: string
  phase: Phase
  profile?: Profile
  searches: Search[]
  advice?: Advice
  error?: string
  finishedAt?: string
}

const COUNTRIES: Country[] = ['US', 'CA']
// One pool for both rounds. A Google search through webfetch takes ~37 s however many run, and more than ~7 at once
// starts timing out (MEASURED 2026-12-10: 10 at once, 5 of 10 hit the timeout). Round 2 joins the queue as soon as
// round 1 has enough answers to know the leaders, so the two rounds overlap: ~2 waves instead of 3.
const PARALLEL = 7
const ROUND2_AFTER = 0.6 // share of round 1 settled before round 2 is queued
const CACHE_SECONDS = 24 * 60 * 60

export class Session {
  private state: State | null = null
  // Writes to Supabase are coalesced (one in flight, one queued) and chained in order, so a burst of status changes
  // becomes a few upserts and the check never waits on the database.
  private sent = new Map<string, string>()
  private queued = false
  private writing: Promise<void> = Promise.resolve()
  private free = PARALLEL
  private queue: (() => void)[] = []
  private waiters: { ready: () => boolean; go: () => void }[] = []

  constructor(
    private ctx: DurableObjectState,
    private env: Env,
  ) {}

  private async load(): Promise<State | null> {
    this.state ??= (await this.ctx.storage.get<State>('state')) ?? null
    return this.state
  }

  private persist() {
    if (this.queued) return this.writing
    this.queued = true
    this.writing = this.writing
      .then(async () => {
        this.queued = false
        const s = this.state!
        // A search is written whenever its status or timing changed since the last write.
        const sig = (x: Search) => `${x.status}:${x.ms ?? ''}`
        const changed = s.searches.map((search, pos) => ({ search, pos })).filter(({ search }) => this.sent.get(search.id) !== sig(search))
        await saveSession(this.env, s, s.profile ? report(s.searches, s.profile) : null)
        await saveSearches(this.env, s.id, changed, s.profile)
        for (const { search } of changed) this.sent.set(search.id, sig(search))
      })
      .catch((e) => console.error(JSON.stringify({ at: 'supabase.persist', error: String(e) })))
    return this.writing
  }

  private async save() {
    await this.ctx.storage.put('state', this.state!)
    void this.persist()
    this.waiters = this.waiters.filter((w) => (w.ready() ? (w.go(), false) : true))
  }

  /** Resolves once `ready()` holds; checked after every save. */
  private until(ready: () => boolean): Promise<void> {
    return ready() ? Promise.resolve() : new Promise((go) => this.waiters.push({ ready, go }))
  }

  /** Runs `fn` in one of PARALLEL slots, first come first served across both rounds. */
  private async slot(fn: () => Promise<void>) {
    if (this.free === 0) await new Promise<void>((go) => this.queue.push(go))
    else this.free--
    try {
      await fn()
    } finally {
      const next = this.queue.shift()
      if (next) next()
      else this.free++
    }
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url)
    if (url.pathname === '/start' && req.method === 'POST') {
      const { id, url: target, delayMs = 0 } = (await req.json()) as { id: string; url: string; delayMs?: number }
      if (!(await this.load())) {
        this.state = { id, url: target, createdAt: new Date().toISOString(), phase: 'reading', searches: [] }
        await this.ctx.storage.put('state', this.state)
        // The row exists before the page opens, so the page's first read finds it.
        await this.persist()
        await this.ctx.storage.setAlarm(Date.now() + Math.max(0, Math.min(delayMs, 3_600_000)))
      }
      return Response.json({ id })
    }
    return Response.json({ error: 'not_found' }, { status: 404 })
  }

  // The interrogation runs in the alarm handler, not in the request that started it: the request returns at once
  // (the page opens immediately) and the alarm has the wall-clock a minute of searching needs.
  async alarm() {
    const s = await this.load()
    if (!s || s.phase === 'done' || s.phase === 'error') return
    try {
      const url = normalizeUrl(s.url)
      if (!url) throw new Error('That does not look like a website address.')
      if (!s.profile) {
        const site = await readSite(this.env, url.toString())
        s.profile = await profileOf(this.env, url, site)
        if (s.profile.questions.length === 0) throw new Error('Could not work out what this site sells.')
        s.phase = 'asking'
        s.searches = s.profile.questions.flatMap((q, qi) =>
          COUNTRIES.map((country) => ({ id: `r1-${qi}-${country}`, query: q, country, round: 1 as const, status: 'queued' as const })),
        )
        await this.save()
      }
      const round1 = this.runRound(1)
      if (s.phase === 'asking') {
        const r1 = () => s.searches.filter((x) => x.round === 1)
        const settled = (x: Search) => x.status !== 'queued' && x.status !== 'running'
        await this.until(() => r1().filter(settled).length >= Math.ceil(r1().length * ROUND2_AFTER))
        const deeper = followUps(report(s.searches, s.profile))
        s.phase = 'deeper'
        s.searches.push(...deeper.map((q, i) => ({ id: `r2-${i}`, query: q, country: 'US' as const, round: 2 as const, status: 'queued' as const })))
        await this.save()
      }
      await Promise.all([round1, this.runRound(2)])
      if (!s.advice) {
        s.phase = 'advising'
        await this.save()
        const r = report(s.searches, s.profile)
        s.advice = r.answered > 0 ? ((await adviseOn(this.env, evidenceFor(s.searches, s.profile, r))) ?? fallbackAdvice(r, s.profile)) : undefined
      }
      s.phase = 'done'
      s.finishedAt = new Date().toISOString()
      await this.save()
    } catch (e) {
      s.phase = 'error'
      s.error = e instanceof Error ? e.message : 'Something went wrong.'
      await this.save()
    }
    await this.writing
  }

  // Every open search in the round, through the shared pool. US first: five different questions land in the first
  // wave, so the leaderboard means something sooner.
  private runRound(round: 1 | 2) {
    const todo = this.state!.searches
      .filter((x) => x.round === round && (x.status === 'queued' || x.status === 'running'))
      .sort((a, b) => (a.country === b.country ? 0 : a.country === 'US' ? -1 : 1))
    return Promise.all(todo.map((item) => this.slot(() => this.runSearch(item))))
  }

  private async runSearch(item: Search) {
    const t0 = Date.now()
    item.status = 'running'
    await this.save()
    const cached = await cachedAnswer(this.env, item.query, item.country, CACHE_SECONDS)
    if (cached) {
      item.status = 'done'
      item.answer = cached
      item.ms = Date.now() - t0
      item.note = 'from today’s shared answers'
      await this.save()
      return
    }
    // A public page that spends money per search: one ceiling across everyone, counted atomically in Postgres.
    if (!(await take(this.env, `budget:${new Date().toISOString().slice(0, 10)}`, Number(this.env.SEARCHES_PER_DAY || 400), 86400))) {
      item.status = 'failed'
      item.note = 'Today’s search budget is used up'
      await this.save()
      return
    }
    const asked = await askGoogle(this.env, item.query, item.country)
    if (asked.status !== 'done') {
      item.status = asked.status
      item.note = asked.note
    } else {
      const brands = asked.answer.present ? await brandsIn(this.env, item.query, asked.answer.text) : []
      item.answer = { ...asked.answer, brands }
      item.status = 'done'
      await storeAnswer(this.env, item.query, item.country, item.answer)
    }
    item.ms = Date.now() - t0
    await this.save()
  }
}
