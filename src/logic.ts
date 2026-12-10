// Shortlisted — the pure part: everything the product SAYS is computed here, from plain data, so it is tested
// without a network, a model or a browser.
//
// A session is: a startup (from its URL), the questions its buyers ask Google, and Google's AI answer to each (per
// country). From those answers come the four things the page shows: the VERDICT (in how many answers were you
// recommended), the LEADERBOARD (who was, and how often), the MAP (who is named alongside whom) and the GAP (the pages
// Google cited when it recommended competitors and not you — the to-do list).

export type Country = 'US' | 'CA'

export type Citation = { url: string; domain: string; title?: string; source?: string }

export type Answer = {
  present: boolean
  text: string
  citations: Citation[]
  // The companies/products the answer recommends or names as options, in order (from the model; see ai.ts).
  brands: string[]
}

export type SearchStatus = 'queued' | 'running' | 'done' | 'blocked' | 'failed'

export type Search = {
  id: string
  query: string
  country: Country
  round: 1 | 2
  status: SearchStatus
  answer?: Answer
  ms?: number
  note?: string
}

export type Profile = {
  company: string
  domain: string
  oneLiner: string
  category: string
  questions: string[]
  /** What the homepage itself tells a search engine: its title and meta description. */
  site?: { title: string; description: string }
}

// ── Names ───────────────────────────────────────────────────────────────────────────────────────────────────

const SUFFIX = /\b(inc|llc|ltd|corp|co|corporation|company|technologies|labs|app|hq|software|platform)\b\.?/g

/** A brand's identity for counting: "Ramp", "Ramp Inc." and "ramp.com" are one brand. */
export const brandKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\.(com|io|ai|co|app|ca|net|org|dev)\b.*$/, '')
    .replace(/[’']s\b/g, '')
    .replace(SUFFIX, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/** The registrable-ish root of a domain: "app.getramp.com" → "getramp". */
export const domainRoot = (domain: string): string => {
  const parts = domain.toLowerCase().replace(/^www\./, '').split('.').filter(Boolean)
  return parts.length >= 2 ? parts[parts.length - 2]! : (parts[0] ?? '')
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Does this answer name YOU? By company name or domain root, as whole words, case-insensitive. */
export const mentionsYou = (answer: Pick<Answer, 'text' | 'brands'>, profile: Pick<Profile, 'company' | 'domain'>): boolean => {
  const you = new Set([brandKey(profile.company), brandKey(domainRoot(profile.domain))].filter((k) => k.length >= 3))
  if (answer.brands.some((b) => you.has(brandKey(b)))) return true
  const text = answer.text.toLowerCase()
  for (const k of you) if (new RegExp(`(^|[^a-z0-9])${escapeRe(k)}([^a-z0-9]|$)`).test(text)) return true
  return false
}

// ── The report ──────────────────────────────────────────────────────────────────────────────────────────────

export type BrandRow = { name: string; key: string; mentions: number; you: boolean }
export type Edge = { a: string; b: string; weight: number }
export type GapPage = { url: string; domain: string; title?: string; source?: string; count: number; competitors: string[] }
export type SourceRow = { domain: string; count: number }

export type Report = {
  searched: number
  answered: number // searches where Google showed an AI answer
  recommended: number // answers that named you
  rank: number | null // your place on the leaderboard, 1-based; null when never named
  brands: BrandRow[]
  edges: Edge[]
  gap: GapPage[]
  sources: SourceRow[]
  youCited: number // answers that cited a page on your own site
}

export const MAP_BRANDS = 14

/** A brand the model returned, or null when it is not one: a leaked sentence, a URL, a fragment. */
// Publishers, review sites and forums: Google cites them, they are not who a buyer picks.
const NOT_VENDORS = new Set(
  'nerdwallet ratehub wowa moneysense forbes forbes advisor investopedia reddit youtube g2 capterra gartner trustpilot getapp software advice techradar pcmag wikipedia quora linkedin medium bankrate the motley fool motley fool business insider cnbc tsx nyse nasdaq tfsa rrsp fhsa crypto no yes ci cd'.split(' ').concat(['gartner peer insights', 'ci cd', 'forbes advisor', 'software advice', 'motley fool', 'business insider']),
)

export const cleanBrand = (raw: string): string | null => {
  const b = raw.replace(/\s+/g, ' ').trim().replace(/^["'“”‘’]+|["'“”‘’.,;:]+$/g, '').trim()
  if (NOT_VENDORS.has(brandKey(b).replace(/ (canada|us|usa|uk)$/, ''))) return null
  if (b.length < 2 || b.length > 40) return null
  if (!/^[\p{L}\p{N}]/u.test(b)) return null
  if (b.split(' ').length > 5 || /https?:|\b(extracted|mentioned|answer|none|n\/a)\b/i.test(b)) return null
  return b
}

/**
 * Only brands the answer actually contains. The model sometimes misspells ("Semitrush", "Coogle Ads") or invents; a
 * name that is not in Google's text is not a recommendation. A multi-word name passes on its first word ("Fidelity
 * Investments" when the text says "Fidelity").
 */
export const inText = (brand: string, text: string): boolean => {
  const t = text.toLowerCase()
  const b = brand.toLowerCase()
  if (t.includes(b)) return true
  const first = b.split(/\s+/)[0]!
  return first.length >= 4 && first !== b && new RegExp(`(^|[^a-z0-9])${escapeRe(first)}([^a-z0-9]|$)`).test(t)
}

/**
 * Product lines folded into their company: "BILL Spend & Expense", "BILL Divvy" → "BILL"; "QuickBooks Online" →
 * "QuickBooks", when the shorter one is named somewhere too. Returns key → canonical key.
 */
// Giants whose products compete as separate things: "Google Keyword Planner" and "Google Ads" are not "Google".
const PLATFORMS = new Set(['google', 'microsoft', 'amazon', 'apple', 'meta', 'adobe', 'ibm', 'oracle', 'sap', 'salesforce', 'zoho', 'intuit', 'atlassian', 'hubspot', 'bing', 'aws', 'azure'])

export const foldVariants = (keys: Iterable<string>): Map<string, string> => {
  const all = [...new Set(keys)].sort((a, b) => a.length - b.length)
  const out = new Map<string, string>()
  for (const k of all) {
    const parent = all.find((p) => p.length >= 3 && p.length < k.length && k.startsWith(`${p} `) && !PLATFORMS.has(p))
    out.set(k, parent ? (out.get(parent) ?? parent) : k)
  }
  return out
}

/**
 * The company's name. The page title's piece that matches the domain wins ("… | Ramp" on ramp.com); then the model's
 * guess, but only when it agrees with the domain ("Ramp" for getramp.com) — a model misreading "Linear" as "Liner" would
 * otherwise list the founder as their own competitor; then the domain itself.
 */
export const companyName = (guess: string, title: string, domain: string): string => {
  const root = domainRoot(domain)
  const flat = (x: string) => brandKey(x).replace(/ /g, '')
  const piece = title.split(/\s[|\-–—:·]\s|\||:/).map((x) => x.trim()).find((x) => x && flat(x) === root)
  if (piece) return piece
  const g = guess.replace(/\s+/g, ' ').trim()
  const sane = g && g.length <= 40 && !/[:/]|https?|www\.|website/i.test(g)
  if (sane && flat(g).length >= 3 && (root.includes(flat(g)) || flat(g).includes(root))) return g
  return root ? root[0]!.toUpperCase() + root.slice(1) : domain
}

export const report = (searches: readonly Search[], profile: Pick<Profile, 'company' | 'domain'>): Report => {
  const done = searches.filter((s) => s.status === 'done' && s.answer)
  const answered = done.filter((s) => s.answer!.present)
  const youOwn = brandKey(profile.company)
  const tally = new Map<string, BrandRow>()
  const pair = new Map<string, Edge>()
  const gap = new Map<string, GapPage>()
  const sources = new Map<string, number>()
  let recommended = 0
  let youCited = 0
  const yourRoot = domainRoot(profile.domain)
  const brandsOf = (a: Answer) => a.brands.map((b) => cleanBrand(b)).filter((b): b is string => !!b && (!a.text || inText(b, a.text)))
  const fold = foldVariants(answered.flatMap((s) => brandsOf(s.answer!).map(brandKey)).concat(youOwn))
  const youKey = fold.get(youOwn) ?? youOwn
  const names = new Map<string, string>() // canonical key → the name it was first given

  for (const s of answered) {
    const a = s.answer!
    const isYou = mentionsYou(a, profile)
    if (isYou) recommended++
    // One mention per brand per answer: a brand named three times in one answer is one recommendation.
    const seen = new Map<string, string>()
    for (const clean of brandsOf(a)) {
      const own = brandKey(clean)
      const key = fold.get(own) ?? own
      if (!key || seen.has(key)) continue
      const had = names.get(key)
      if (own === key && (!had || (had === had.toLowerCase() && clean !== clean.toLowerCase()))) names.set(key, clean)
      seen.set(key, names.get(key) ?? clean)
    }
    if (isYou && !seen.has(youKey)) seen.set(youKey, profile.company)
    for (const [key, name] of seen) {
      const row = tally.get(key) ?? { name, key, mentions: 0, you: key === youKey }
      row.mentions++
      tally.set(key, row)
    }
    const keys = [...seen.keys()]
    for (let i = 0; i < keys.length; i++)
      for (let j = i + 1; j < keys.length; j++) {
        const [x, y] = [keys[i]!, keys[j]!].sort()
        const id = `${x}\u0000${y}`
        const e = pair.get(id) ?? { a: x!, b: y!, weight: 0 }
        e.weight++
        pair.set(id, e)
      }
    if (a.citations.some((c) => domainRoot(c.domain) === yourRoot)) youCited++
    for (const c of a.citations) sources.set(c.domain, (sources.get(c.domain) ?? 0) + 1)
    // The gap: Google recommended others here, not you. Every page it cited is a page to get onto.
    const competitors = [...seen.entries()].filter(([k]) => k !== youKey).map(([, n]) => n)
    if (!isYou && competitors.length > 0) {
      for (const c of a.citations) {
        if (domainRoot(c.domain) === yourRoot) continue // your own page is not a reason they won
        const g = gap.get(c.url) ?? { url: c.url, domain: c.domain, title: c.title, source: c.source, count: 0, competitors: [] }
        g.count++
        for (const n of competitors) if (!g.competitors.includes(n)) g.competitors.push(n)
        gap.set(c.url, g)
      }
    }
  }

  for (const row of tally.values()) row.name = row.you ? profile.company : (names.get(row.key) ?? row.name)
  const brands = [...tally.values()].sort((a, b) => b.mentions - a.mentions || a.name.localeCompare(b.name))
  const youIndex = brands.findIndex((b) => b.you)
  const onMap = new Set(brands.slice(0, MAP_BRANDS).map((b) => b.key).concat(youIndex >= 0 ? [youKey] : []))
  return {
    searched: searches.filter((s) => s.status !== 'queued' && s.status !== 'running').length,
    answered: answered.length,
    recommended,
    rank: youIndex >= 0 ? youIndex + 1 : null,
    brands,
    edges: [...pair.values()].filter((e) => onMap.has(e.a) && onMap.has(e.b)).sort((a, b) => b.weight - a.weight),
    gap: [...gap.values()].sort((a, b) => b.count - a.count || b.competitors.length - a.competitors.length).slice(0, 8),
    sources: [...sources.entries()].map(([domain, count]) => ({ domain, count })).sort((a, b) => b.count - a.count).slice(0, 10),
    youCited,
  }
}

// ── Going deeper ────────────────────────────────────────────────────────────────────────────────────────────

/** Round two: interrogate the leaders. Who does Google list as their alternatives, and how does it compare them? */
export const followUps = (r: Pick<Report, 'brands'>, max = 3): string[] => {
  const leaders = r.brands.filter((b) => !b.you).slice(0, 2).map((b) => b.name)
  const out: string[] = []
  if (leaders[0]) out.push(`${leaders[0]} alternatives`)
  if (leaders[0] && leaders[1]) out.push(`${leaders[0]} vs ${leaders[1]}`)
  if (leaders[1]) out.push(`${leaders[1]} alternatives`)
  return out.slice(0, max)
}

/** The questions a buyer types, cleaned: no duplicates, none that name you (that is a different question), 3–60 chars. */
export const cleanQuestions = (qs: readonly string[], profile: Pick<Profile, 'company' | 'domain'>, max = 5): string[] => {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of qs) {
    const q = raw.replace(/^["'\-\d.\s]+|["'?.\s]+$/g, '').replace(/\s+/g, ' ').trim()
    if (q.length < 3 || q.length > 60) continue
    if (mentionsYou({ text: q, brands: [] }, profile)) continue
    const k = q.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    out.push(q)
    if (out.length >= max) break
  }
  return out
}

export const googleUrl = (query: string): string => `https://www.google.com/search?q=${encodeURIComponent(query).replace(/%20/g, '+')}`

/** A URL a person typed, made fetchable: "ramp.com" → "https://ramp.com/". Null when it is not a public web address. */
export const normalizeUrl = (input: string): URL | null => {
  const raw = input.trim()
  if (!raw) return null
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || /^(localhost|\d+\.\d+\.\d+\.\d+)$/.test(u.hostname)) return null
    u.hash = ''
    return u
  } catch {
    return null
  }
}

// ── The plan: why you're missing, and what to do ───────────────────────────────────────────────────────────

export type Reason = { title: string; evidence: string }
export type Action = { title: string; detail: string; target?: string }
export type Advice = { why: Reason[]; actions: Action[] }

/** Everything the advice may draw on, small enough for a prompt: it can only cite what is here. */
export const evidenceFor = (searches: readonly Search[], profile: Profile, r: Report) => {
  const answered = searches.filter((s) => s.status === 'done' && s.answer?.present)
  return {
    company: profile.company,
    domain: profile.domain,
    category: profile.category,
    you: { recommendedIn: r.recommended, answers: r.answered, rank: r.rank, companiesNamed: r.brands.length, answersCitingYourSite: r.youCited },
    leaders: r.brands.filter((b) => !b.you).slice(0, 6).map((b) => ({ name: b.name, namedIn: b.mentions })),
    questions: answered.map((s) => ({ search: s.query, country: s.country, namedYou: mentionsYou(s.answer!, profile), named: s.answer!.brands.slice(0, 6) })),
    pagesThatPickedCompetitors: r.gap.slice(0, 6).map((g) => ({ title: g.title ?? g.domain, site: g.domain, url: g.url, cited: g.count, recommends: g.competitors.slice(0, 4) })),
    mostCitedSites: r.sources.slice(0, 6),
    excerpts: answered
      .filter((s) => !mentionsYou(s.answer!, profile))
      .slice(0, 3)
      .map((s) => ({ search: s.query, answer: s.answer!.text.replace(/\s+/g, ' ').slice(0, 450) })),
  }
}

/** The plan without a model: plain rules over the same evidence. Used when the model fails, so the section never empties. */
export const fallbackAdvice = (r: Report, profile: Pick<Profile, 'company'>): Advice => {
  const leader = r.brands.find((b) => !b.you)
  const why: Reason[] = []
  if (r.recommended === 0) why.push({ title: 'Google’s AI never names you', evidence: `0 of ${r.answered} answers mention ${profile.company}; it named ${r.brands.length} companies instead.` })
  else why.push({ title: 'You’re named, but not first', evidence: `${profile.company} appears in ${r.recommended} of ${r.answered} answers${leader ? `; ${leader.name} appears in ${leader.mentions}` : ''}.` })
  if (r.youCited === 0) why.push({ title: 'Your own site is never a source', evidence: `None of the ${r.answered} answers cited a page on your site.` })
  if (r.gap[0]) why.push({ title: 'The lists it reads leave you out', evidence: `“${r.gap[0].title ?? r.gap[0].domain}” (${r.gap[0].domain}) was cited ${r.gap[0].count}× and recommends ${r.gap[0].competitors.slice(0, 3).join(', ')}.` })
  const actions: Action[] = r.gap.slice(0, 3).map((g) => ({ title: `Get onto “${g.title ?? g.domain}”`, detail: `Google cited it ${g.count}× for your buyers' questions. Pitch the author an entry or an update that includes ${profile.company}.`, target: g.url }))
  if (leader) actions.push({ title: `Publish “${leader.name} alternatives” and “${profile.company} vs ${leader.name}”`, detail: `Google answers these searches about the leader; a clear, honest comparison page on your site gives it something of yours to cite.` })
  return { why: why.slice(0, 3), actions: actions.slice(0, 5) }
}
