// Supabase in the browser: the live view of a check (Realtime), magic-link sign-in, tracking a startup, and the history
// of every check of a domain. Uses the publishable key; row-level security decides what it may read and write (see
// supabase/migrations).

const $ = (id) => document.getElementById(id)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

let sb = null
let user = null
const listeners = new Set()
export const onAuth = (fn) => (listeners.add(fn), fn(user))

let resolveReady
const ready = new Promise((r) => (resolveReady = r))

export async function initSupabase() {
  const client = await connect()
  resolveReady(client)
  return client
}

async function connect() {
  try {
    const [{ createClient }, cfg] = await Promise.all([import('https://esm.sh/@supabase/supabase-js@2.120.0'), fetch('/api/config').then((r) => r.json())])
    if (!cfg.supabaseUrl || !cfg.supabaseKey) return null
    sb = createClient(cfg.supabaseUrl, cfg.supabaseKey)
    const { data } = await sb.auth.getSession()
    user = data.session?.user ?? null
    sb.auth.onAuthStateChange((_e, session) => {
      user = session?.user ?? null
      renderAuth()
      listeners.forEach((fn) => fn(user))
    })
    if (!document.documentElement.classList.contains('readonly')) wireAuth()
    renderAuth()
    listeners.forEach((fn) => fn(user))
    return sb
  } catch (e) {
    console.warn('Supabase unavailable', e)
    return null
  }
}

// ── The live check: one read, then every change as it is written (Realtime) ───────────────────────────────────
const SESSION_COLS = 'id,url,phase,profile,report,advice,error,created_at,finished_at,updated_at'
const SEARCH_COLS = 'id,pos,query,country,round,status,present,brands,citations,answer_text,ms,note,updated_at'
const newer = (a, b) => (!a ? b : !b ? a : Date.parse(b.updated_at) >= Date.parse(a.updated_at) ? b : a)

export async function watchSession(id, onSnap) {
  const client = await ready
  if (!client) return onSnap(null, 'Can’t reach the database right now. Try again in a moment.')
  let session = null
  const searches = new Map()
  let frame = 0
  const emit = () => {
    if (frame || !session) return
    frame = requestAnimationFrame(() => {
      frame = 0
      onSnap({
        id: session.id,
        url: session.url,
        phase: session.phase,
        profile: session.profile,
        report: session.report,
        advice: session.advice,
        error: session.error,
        createdAt: session.created_at,
        finishedAt: session.finished_at,
        searches: [...searches.values()].sort((a, b) => a.pos - b.pos).map(toSearch),
      })
    })
  }
  const putSearch = (row) => searches.set(row.id, newer(searches.get(row.id), row))
  const channel = client
    .channel(`check:${id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'sessions', filter: `id=eq.${id}` }, ({ new: row }) => {
      if (!row?.id) return
      session = newer(session, row)
      emit()
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'searches', filter: `session_id=eq.${id}` }, ({ new: row }) => {
      if (!row?.id) return
      putSearch(row)
      emit()
    })
  // Subscribe first, then read: nothing written in between is missed, and `newer` settles any overlap.
  await new Promise((resolve) => channel.subscribe((status) => status !== 'CLOSED' && resolve()))
  const [{ data: s }, { data: rows }] = await Promise.all([
    client.from('sessions').select(SESSION_COLS).eq('id', id).maybeSingle(),
    client.from('searches').select(SEARCH_COLS).eq('session_id', id),
  ])
  if (!s && !session) {
    client.removeChannel(channel)
    return onSnap(null, 'No such check.')
  }
  session = newer(session, s)
  for (const row of rows ?? []) putSearch(row)
  emit()
  return () => client.removeChannel(channel)
}

const toSearch = (r) => ({
  id: r.id,
  query: r.query,
  country: r.country,
  round: r.round,
  status: r.status,
  ms: r.ms,
  note: r.note,
  at: r.updated_at,
  answer: r.status === 'done' ? { present: !!r.present, brands: r.brands ?? [], citations: r.citations ?? [], text: r.answer_text ?? '' } : undefined,
})

// ── The latest finished check of a domain (the examples on the landing open it instantly) ─────────────────────
export async function latestCheck(domain, withinDays) {
  const client = await ready
  if (!client) return null
  const since = new Date(Date.now() - withinDays * 86400000).toISOString()
  const { data } = await client.from('domain_history').select('id').eq('domain', domain).gte('created_at', since).order('created_at', { ascending: false }).limit(1)
  return data?.[0]?.id ?? null
}

// ── Live on Ghosted: the newest checks, updated over Realtime as they run and finish ─────────────────────
const PINNED = 'supabase.com'
export async function watchRecent(el) {
  const client = await ready
  if (!client) return
  const COLS = 'id,domain,company,phase,recommended,answered,rank,created_at,updated_at'
  const rows = new Map()
  const paint = () => {
    // Supabase is pinned first: its newest finished check (or a run in progress), then everyone else, newest first.
    const all = [...rows.values()].filter((r) => r.phase !== 'error').sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    const pin = all.find((r) => r.domain === PINNED && r.phase !== 'done') ?? all.find((r) => r.domain === PINNED)
    const list = (pin ? [pin, ...all.filter((r) => r.domain !== PINNED)] : all).slice(0, 8)
    el.hidden = !list.length
    el.querySelector('.ln-list').innerHTML = list
      .map((r) => {
        const running = r.phase !== 'done'
        const st = running ? 'checking now…' : r.answered ? `named in <em>${r.recommended ?? 0} of ${r.answered}</em>${r.rank ? ` · #${r.rank}` : ''}` : 'no AI answers'
        return `<a class="ln ${running ? 'running' : ''}${r === pin ? ' pinned' : ''}" href="/s/${esc(r.id)}"><img class="fav" src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(r.domain)}&sz=64" alt="" loading="lazy"><b>${esc(r.company || r.domain)}</b><span class="dom">${esc(r.domain)} · ${esc(day(r.created_at))}</span><span class="st">${st}</span></a>`
      })
      .join('')
  }
  client
    .channel('recent')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'sessions' }, ({ new: row }) => {
      if (!row?.id) return
      const { id, domain, company, phase, recommended, answered, rank, created_at, updated_at } = row
      rows.set(id, { id, domain, company, phase, recommended, answered, rank, created_at, updated_at })
      paint()
    })
    .subscribe()
  const { data } = await client.from('sessions').select(COLS).neq('phase', 'error').order('created_at', { ascending: false }).limit(8)
  for (const r of data ?? []) if (!rows.has(r.id)) rows.set(r.id, r)
  const { data: pinned } = await client.from('sessions').select(COLS).eq('domain', PINNED).eq('phase', 'done').order('created_at', { ascending: false }).limit(1)
  for (const r of pinned ?? []) if (!rows.has(r.id)) rows.set(r.id, r)
  paint()
}

// ── Sign-in ─────────────────────────────────────────────────────────────────────────────────────────────────
function wireAuth() {
  $('auth').hidden = false
  $('signin-open').addEventListener('click', () => openSignin())
  $('signout').addEventListener('click', () => sb.auth.signOut())
  $('signin-close').addEventListener('click', () => ($('signin').hidden = true))
  $('signin').addEventListener('submit', async (e) => {
    e.preventDefault()
    const email = $('signin-email').value.trim()
    const btn = $('signin').querySelector('button[type=submit]')
    btn.disabled = true
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.href } })
    btn.disabled = false
    $('signin-msg').textContent = error ? error.message : `Check ${email}: the link signs you in right here.`
    $('signin-msg').className = error ? 'signin-msg err' : 'signin-msg ok'
  })
}

export function openSignin(why) {
  $('signin').hidden = false
  $('signin-why').textContent = why || 'Track your startups: every Monday we ask Google again and email you how its AI sees you.'
  $('signin-msg').textContent = ''
  $('signin-email').focus()
}

function renderAuth() {
  $('signin-open').hidden = !!user
  $('me').hidden = !user
  $('me-email').textContent = user?.email ?? ''
  if (user) $('signin').hidden = true
}

// ── Tracking ────────────────────────────────────────────────────────────────────────────────────────────────
export async function isTracked(domain) {
  if (!sb || !user) return false
  const { data } = await sb.from('tracked').select('domain').eq('domain', domain).maybeSingle()
  return !!data
}

export async function setTracked(domain, on) {
  if (!sb) return false
  if (!user) {
    openSignin(`Sign in to track ${domain}: every Monday we ask Google again and email you whether its AI recommends you, and what to do next.`)
    return false
  }
  const { error } = on ? await sb.from('tracked').insert({ domain }) : await sb.from('tracked').delete().eq('domain', domain)
  return !error || /duplicate/i.test(error.message)
}

// ── History: every finished check of a domain, from Postgres ─────────────────────────────────────────────────
export async function history(domain) {
  if (!sb) return []
  const { data } = await sb.from('domain_history').select('id,company,recommended,answered,rank,leader,created_at').eq('domain', domain).order('created_at', { ascending: false }).limit(12)
  return data ?? []
}

export function renderHistory(el, rows, currentId) {
  if (!rows.length) {
    el.hidden = true
    return
  }
  el.hidden = false
  const max = Math.max(1, ...rows.map((r) => r.answered || 0))
  const ordered = [...rows].reverse()
  const now = rows.find((r) => r.id === currentId) ?? rows[0]
  const before = rows.find((r) => r.id !== now.id && new Date(r.created_at) < new Date(now.created_at))
  // One check is not a trend: a slim line that says what this panel becomes, instead of a chart with one bar.
  el.classList.toggle('single', rows.length < 2)
  let delta = '📈 This is the first check. Track it and we re-check every Monday, so you can see your changes move Google’s AI.'
  if (before) {
    const d = (now.recommended ?? 0) - (before.recommended ?? 0)
    delta =
      d > 0
        ? `▲ +${d} since ${day(before.created_at)}: named in ${before.recommended} → ${now.recommended} answers.`
        : d < 0
          ? `▼ −${-d} since ${day(before.created_at)}: named in ${before.recommended} → ${now.recommended} answers.`
          : `No change since ${day(before.created_at)}: still ${now.recommended} of ${now.answered}.`
  }
  el.querySelector('.hist-delta').textContent = delta
  el.querySelector('.hist-bars').innerHTML = ordered
    .map((r) => {
      const h = Math.max(4, ((r.recommended ?? 0) / max) * 100)
      const cur = r.id === currentId ? ' cur' : ''
      return `<a class="hist-bar${cur}" href="/s/${esc(r.id)}" title="${esc(day(r.created_at))}: recommended in ${r.recommended ?? 0} of ${r.answered ?? 0}${r.rank ? `, #${r.rank}` : ''}"><span class="col"><i style="height:${h}%"></i></span><span class="v">${r.recommended ?? 0}/${r.answered ?? 0}</span><span class="d">${esc(day(r.created_at))}</span></a>`
    })
    .join('')
}

// ── Your startups (landing, signed in) ───────────────────────────────────────────────────────────────────────
export async function renderMine(el) {
  if (!sb || !user) {
    el.hidden = true
    return
  }
  const { data: tracked } = await sb.from('tracked').select('domain,created_at,weekly_email').order('created_at', { ascending: false })
  if (!tracked?.length) {
    el.hidden = true
    return
  }
  // The Monday email is one switch per founder (stored on each tracked row, so it follows new ones too).
  const box = $('mail-on')
  box.checked = tracked.some((t) => t.weekly_email)
  $('mail-to').textContent = `to ${user.email}`
  $('mail-opt').hidden = false
  box.onchange = async () => {
    box.disabled = true
    const { error } = await sb.from('tracked').update({ weekly_email: box.checked }).eq('user_id', user.id)
    if (error) box.checked = !box.checked
    box.disabled = false
  }
  const { data: latest } = await sb
    .from('domain_history')
    .select('id,domain,company,recommended,answered,rank,leader,created_at')
    .in('domain', tracked.map((t) => t.domain))
    .order('created_at', { ascending: false })
  const last = new Map()
  for (const r of latest ?? []) if (!last.has(r.domain)) last.set(r.domain, r)
  el.hidden = false
  el.querySelector('.mine-list').innerHTML = tracked
    .map((t) => {
      const r = last.get(t.domain)
      const line = r ? `${r.recommended}/${r.answered} answers${r.rank ? ` · #${r.rank}` : ' · not named'}${r.leader ? ` · ${esc(r.leader)} leads` : ''}` : 'Not checked yet'
      const href = r ? `/s/${esc(r.id)}` : '#'
      return `<a class="mine-card" href="${href}" data-domain="${esc(t.domain)}"><b>${esc(r?.company || t.domain)}</b><span class="dom">${esc(t.domain)}</span><span class="line">${line}</span><span class="when">${r ? `checked ${esc(day(r.created_at))}` : ''}</span></a>`
    })
    .join('')
  el.querySelectorAll('.mine-card[href="#"]').forEach((a) =>
    a.addEventListener('click', (e) => {
      e.preventDefault()
      $('url').value = a.dataset.domain
      $('go').requestSubmit()
    }),
  )
}
