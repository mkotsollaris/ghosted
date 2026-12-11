// The outside world: the startup's own site, Google (through webfetch), and the model that reads them.

import { cleanBrand, cleanQuestions, companyName, googleUrl, inText, type Advice, type Answer, type Citation, type Country, type Profile } from './logic'

export type Env = {
  SESSIONS: DurableObjectNamespace
  AI: Ai
  ASSETS: Fetcher
  WEBFETCH_API_KEY: string
  WEBFETCH_API: string
  READ_ONLY?: string
  // Guards for a public page that spends money per search.
  SESSIONS_PER_IP_PER_HOUR: string
  SEARCHES_PER_DAY: string
  // Supabase: the record, the answer cache, the limits, live updates and sign-in.
  SUPABASE_URL: string
  SUPABASE_PUBLISHABLE_KEY: string
  SUPABASE_SECRET_KEY: string
  // Shared with Supabase Vault: authorises the Monday re-check that Supabase Cron posts to /api/recheck.
  RECHECK_SECRET: string
}

const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast'

const withTimeout = async <T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> => {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), ms)
  try {
    return await run(ctl.signal)
  } finally {
    clearTimeout(t)
  }
}

// ── The startup's site ──────────────────────────────────────────────────────────────────────────────────────

export type Site = { title: string; description: string; text: string }

const metaOf = (html: string, name: string): string =>
  new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*content=["']([^"']*)["']`, 'i').exec(html)?.[1] ??
  new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${name}["']`, 'i').exec(html)?.[1] ??
  ''

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')

const siteFromHtml = (html: string): Site => ({
  title: decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim(),
  description: decode(metaOf(html, 'description') || metaOf(html, 'og:description')).trim(),
  text: decode(
    html
      .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 5000),
})

/**
 * The site, fast first: a plain fetch answers most marketing sites in well under a second. Only when that is blocked
 * or empty (a JavaScript-only page, a bot wall) does it go through webfetch's browser, which takes seconds.
 */
export const readSite = async (env: Env, url: string): Promise<Site> => {
  try {
    const html = await withTimeout(5000, async (signal) => {
      const res = await fetch(url, { signal, redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (compatible; Ghosted/1.0)', accept: 'text/html' } })
      return res.ok ? await res.text() : ''
    })
    const site = siteFromHtml(html)
    if (site.text.length >= 300 || site.description) return site
  } catch {
    // fall through to the browser
  }
  const res = await callWebfetch(env, { url, formats: ['html'], onlyMainContent: false, location: { country: 'US' } }, 45_000)
  const html = typeof res?.data?.html === 'string' ? res.data.html : ''
  return siteFromHtml(html)
}

// ── Google, through webfetch ────────────────────────────────────────────────────────────────────────────────

type WebfetchResponse = { success?: boolean; error?: string; message?: string; data?: Record<string, any> }

const callWebfetch = (env: Env, body: unknown, ms: number): Promise<WebfetchResponse | null> =>
  withTimeout(ms, async (signal) => {
    const res = await fetch(`${env.WEBFETCH_API}/v1/scrape`, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', 'x-api-key': env.WEBFETCH_API_KEY },
      body: JSON.stringify(body),
    })
    return (await res.json().catch(() => null)) as WebfetchResponse | null
  }).catch(() => null)

// Google often cites a page by its site alone (siteOnly: the link is the site's home). A search for the exact title on
// that site lands on the page itself, which is what a founder needs to act on.
const pageUrl = (c: { url: string; domain?: string; title?: string; siteOnly?: boolean }): string => {
  if (!c.siteOnly || !c.title || !c.domain) return c.url
  const title = c.title.replace(/\s*(\.\.\.|…)\s*$/, '').replace(/\s+[|·–—-]\s+[^|·–—]+$/, '').trim()
  return googleUrl(`site:${c.domain} "${title}"`)
}

export type Asked = { status: 'done'; answer: Omit<Answer, 'brands'> } | { status: 'blocked' | 'failed'; note: string }

export const askGoogle = async (env: Env, query: string, country: Country): Promise<Asked> => {
  const res = await callWebfetch(env, { url: googleUrl(query), formats: ['ai_overview'], location: { country } }, 60_000)
  if (!res) return { status: 'failed', note: 'Google did not answer in time' }
  if (!res.success) {
    const blocked = /wall|captcha|blocked|challenge/i.test(`${res.error ?? ''} ${res.message ?? ''}`)
    return { status: blocked ? 'blocked' : 'failed', note: blocked ? 'Google asked for a CAPTCHA' : (res.message ?? res.error ?? 'failed') }
  }
  const ov = res.data?.ai_overview
  if (!ov?.present) return { status: 'done', answer: { present: false, text: '', citations: [] } }
  const citations: Citation[] = (Array.isArray(ov.citations) ? ov.citations : [])
    .filter((c: any) => typeof c?.url === 'string')
    .map((c: any) => ({ url: pageUrl(c), domain: String(c.domain ?? ''), ...(c.title ? { title: String(c.title) } : {}), ...(c.source ? { source: String(c.source) } : {}) }))
  return { status: 'done', answer: { present: true, text: String(ov.text ?? ov.markdown ?? ''), citations } }
}

// ── The model ───────────────────────────────────────────────────────────────────────────────────────────────

const parseJson = (out: unknown): any => {
  if (out && typeof out === 'object') return out
  const s = String(out ?? '')
  const m = /\{[\s\S]*\}/.exec(s)
  try {
    return m ? JSON.parse(m[0]) : null
  } catch {
    return null
  }
}

const ask = async (env: Env, system: string, user: string, schema: object, maxTokens = 600): Promise<any> => {
  const out = (await env.AI.run(MODEL as any, {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    max_tokens: maxTokens,
    temperature: 0.2,
    response_format: { type: 'json_schema', json_schema: schema },
  } as any)) as { response?: unknown }
  return parseJson(out?.response)
}

/** What the startup sells, in a line, and the questions its BUYERS type into Google (never naming the startup). */
export const profileOf = async (env: Env, url: URL, site: Site): Promise<Profile> => {
  const json = await ask(
    env,
    'You are a market analyst. From a startup website, identify the company and the questions its potential customers type into Google when looking for this KIND of product. Questions are short Google searches (3-8 words), like "best expense software for startups" or "receipt scanning app for small business". Never include the company name in a question. Mix: "best X for Y", a problem-to-solve search, and a category search with the buyer type. Reply with JSON only.',
    `Website: ${url.toString()}\nTitle: ${site.title}\nDescription: ${site.description}\nText: ${site.text.slice(0, 3500)}`,
    {
      type: 'object',
      properties: {
        company: { type: 'string' },
        oneLiner: { type: 'string', description: 'What it does, for whom, under 12 words' },
        category: { type: 'string', description: 'The product category in 2-4 words' },
        questions: { type: 'array', items: { type: 'string' }, minItems: 5, maxItems: 7 },
      },
      required: ['company', 'oneLiner', 'category', 'questions'],
    },
  ).catch(() => null)
  const domain = url.hostname.replace(/^www\./, '')
  const profile = { company: companyName(String(json?.company ?? ''), site.title, domain), domain }
  const category = /[a-z]{3}/i.test(String(json?.category ?? '')) ? String(json.category).trim() : ''
  const questions = cleanQuestions(Array.isArray(json?.questions) ? json.questions : [], profile, 5)
  if (questions.length < 3 && category) questions.push(...cleanQuestions([`best ${category}`, `${category} for small business`, `top ${category} tools`], profile, 5 - questions.length))
  return {
    ...profile,
    oneLiner: String(json?.oneLiner || site.description || '').replace(/^[\s,;:.\-–—]+/, '').trim().slice(0, 140),
    category,
    questions,
    site: { title: site.title.slice(0, 160), description: site.description.slice(0, 320) },
  }
}

/** The companies/products an answer recommends or names as options, in order. Company-independent, so it is cached. */
export const brandsIn = async (env: Env, query: string, text: string): Promise<string[]> => {
  if (!text.trim()) return []
  const json = await ask(
    env,
    'Extract the companies, products and brands that this AI search answer recommends or presents as options. Only commercial brands or products (e.g. "Ramp", "QuickBooks Online", "Notion"); never publishers, review or comparison sites, forums or media (e.g. NerdWallet, Ratehub, Forbes, Reddit, G2, YouTube), never stock exchanges, account types or generic terms, never features. Each brand once. Keep the order of first mention. Reply with JSON only.',
    `Search: ${query}\nAnswer:\n${text.slice(0, 6000)}`,
    { type: 'object', properties: { brands: { type: 'array', items: { type: 'string' }, maxItems: 20 } }, required: ['brands'] },
    400,
  ).catch(() => null)
  const list = Array.isArray(json?.brands) ? json.brands : []
  return list.map((b: unknown) => cleanBrand(String(b))).filter((b: string | null): b is string => !!b && inText(b, text))
}

/**
 * Why the startup is missing from Google's AI answers, and what would change that. Grounded: the model sees only this
 * session's evidence and must name the page, site, search or number behind every reason and step, so the plan is
 * about THIS market, not generic SEO advice.
 */
export const adviseOn = async (env: Env, evidence: object): Promise<Advice | null> => {
  const json = await ask(
    env,
    `You advise startup founders on Generative Engine Optimization: getting recommended by AI answers (Google AI Overviews). You get evidence from real Google AI answers for the founder's market. AI answers are assembled from the pages Google cites: listicles, comparison posts, review sites, Reddit and YouTube, and the vendors' own pages. A company gets recommended when those cited pages name it, and when its own site states plainly what it is, for whom, and how it compares.

Write:
- "why": exactly 3 reasons this company is missing (or behind the leader). Each has a short title (max 8 words) and "evidence": one sentence quoting a specific number, page, site, search or competitor from the evidence.
- "actions": 4-5 concrete steps, most impactful first. Each has a title (imperative, max 10 words), "detail" (1-2 sentences: what exactly to do and why it moves the AI, naming the specific page/site/search from the evidence), and "target": the URL from the evidence it is about, or "" if none.

The 3 reasons must be DIFFERENT causes, e.g. (a) the pages Google cites (name the top one) list competitors and not you, (b) your own site is never cited / does not use the words buyers search, (c) a leader dominates a specific search or source. Never restate "not named" three ways. Skip any evidence unrelated to the company's category.
Rules: use ONLY facts in the evidence; never invent numbers, pages or sites. No generic advice ("improve SEO", "post on social media"). If the company is already recommended often, the reasons explain why it is not FIRST. Reply with JSON only.`,
    JSON.stringify(evidence),
    {
      type: 'object',
      properties: {
        why: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, evidence: { type: 'string' } }, required: ['title', 'evidence'] }, minItems: 3, maxItems: 3 },
        actions: {
          type: 'array',
          items: { type: 'object', properties: { title: { type: 'string' }, detail: { type: 'string' }, target: { type: 'string' } }, required: ['title', 'detail'] },
          minItems: 4,
          maxItems: 5,
        },
      },
      required: ['why', 'actions'],
    },
    1400,
  ).catch(() => null)
  const str = (x: unknown, max: number) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
  const why = (Array.isArray(json?.why) ? json.why : []).map((w: any) => ({ title: str(w?.title, 90), evidence: str(w?.evidence, 320) })).filter((w: any) => w.title && w.evidence)
  const actions = (Array.isArray(json?.actions) ? json.actions : [])
    .map((a: any) => {
      const target = str(a?.target, 400)
      return { title: str(a?.title, 110), detail: str(a?.detail, 420), ...(/^https?:\/\//.test(target) ? { target } : {}) }
    })
    .filter((a: any) => a.title && a.detail)
  return why.length >= 2 && actions.length >= 3 ? { why: why.slice(0, 3), actions: actions.slice(0, 5) } : null
}
