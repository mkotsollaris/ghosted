// Shortlisted: the page. No framework: the check's rows come from Supabase (one read, then Realtime), are folded into
// one snapshot, and every section is redrawn from it.

import { history, initSupabase, isTracked, onAuth, renderHistory, renderMine, setTracked, watchSession } from './supa.js'

const $ = (id) => document.getElementById(id)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const FLAG = { US: '🇺🇸', CA: '🇨🇦' }

// ── Routing ─────────────────────────────────────────────────────────────────────────────────────────────────
const sessionId = (/^\/s\/([a-z0-9]{6,20})\/?$/.exec(location.pathname) || [])[1]
if (sessionId) openSession(sessionId)
else showLanding()
initSupabase()

function showLanding() {
  $('landing').hidden = false
  onAuth(() => renderMine($('mine')))
  const form = $('go')
  const input = $('url')
  input.focus()
  document.querySelectorAll('.chip[data-url]').forEach((b) =>
    b.addEventListener('click', () => {
      input.value = b.dataset.url
      form.requestSubmit()
    }),
  )
  // Back from a session restores this page from the back/forward cache exactly as it was left — button disabled,
  // "Starting…". Reset it whenever the page is shown again, and as soon as the person edits the address.
  const reset = () => {
    const btn = form.querySelector('button')
    btn.disabled = false
    btn.textContent = 'Check'
  }
  window.addEventListener('pageshow', reset)
  input.addEventListener('input', reset)
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const btn = form.querySelector('button')
    const err = $('go-error')
    err.hidden = true
    btn.disabled = true
    btn.textContent = 'Starting…'
    try {
      const res = await fetch('/api/sessions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: input.value }) })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.id) throw new Error(body.error || 'Something went wrong. Try again.')
      location.href = `/s/${body.id}`
    } catch (ex) {
      err.textContent = ex.message
      err.hidden = false
      btn.disabled = false
      btn.textContent = 'Check'
    }
  })
}

// ── Live session ────────────────────────────────────────────────────────────────────────────────────────────
function openSession(id) {
  $('session').hidden = false
  const share = $('share')
  share.hidden = false
  share.addEventListener('click', async () => {
    await navigator.clipboard.writeText(location.href).catch(() => {})
    share.textContent = 'Copied'
    setTimeout(() => (share.textContent = 'Copy link'), 1400)
  })

  let domain = null
  let historyFor = null
  const track = $('track')
  const paintTrack = (on) => {
    track.classList.toggle('on', on)
    $('track-text').textContent = on ? 'Tracking weekly' : 'Track weekly'
  }
  track.addEventListener('click', async () => {
    const on = !track.classList.contains('on')
    if (await setTracked(domain, on)) paintTrack(on)
  })
  onAuth(async () => domain && paintTrack(await isTracked(domain)))
  watchSession(id, (snap, problem) => {
    if (!snap) {
      $('phase-text').textContent = problem || 'No such check.'
      $('phase').className = 'phase error'
      return
    }
    render(snap)
    if (!domain) {
      try {
        domain = new URL(snap.url).hostname.replace(/^www\./, '').toLowerCase()
      } catch {}
      if (domain) {
        track.hidden = false
        isTracked(domain).then(paintTrack)
      }
    }
    // A finished check is already in Postgres, so its place in the domain's history is there too.
    if (domain && snap.phase === 'done' && historyFor !== snap.id) {
      historyFor = snap.id
      history(domain).then((rows) => renderHistory($('history'), rows, snap.id))
    }
  })
}

const PHASE = {
  reading: 'Reading the site…',
  asking: 'Asking Google what your buyers ask…',
  deeper: 'Going deeper: interrogating the leaders…',
  advising: 'Writing your plan…',
  done: 'Done',
  error: 'Stopped',
}

function render(s) {
  const p = s.profile
  const r = s.report
  const host = (() => {
    try {
      return new URL(s.url).hostname.replace(/^www\./, '')
    } catch {
      return s.url
    }
  })()
  document.title = `${p?.company || host} — Shortlisted`
  $('phase').className = `phase ${s.phase === 'done' ? 'done' : s.phase === 'error' ? 'error' : ''}`
  const settled = s.searches.filter((x) => x.status !== 'queued' && x.status !== 'running').length
  const took = s.finishedAt ? ` in ${Math.max(1, Math.round((Date.parse(s.finishedAt) - Date.parse(s.createdAt)) / 1000))} s` : ''
  $('phase-text').textContent = s.phase === 'error' ? `Stopped: ${s.error || 'something failed'}` : s.phase === 'done' ? `Done — ${settled} searches${took}` : PHASE[s.phase]
  $('company').textContent = p?.company || host
  $('oneliner').textContent = p ? [...new Set([p.oneLiner, p.category].filter(Boolean).map((t) => t.trim()))].filter((t, i, a) => !a.some((o, j) => j !== i && o.toLowerCase() === t.toLowerCase() && j < i)).join(' · ') : s.url

  // Verdict
  const total = s.searches.length
  const finished = s.phase === 'done' || s.phase === 'error'
  $('progress').classList.toggle('wait', !finished && (settled === 0 || s.phase === 'advising'))
  $('progress-bar').style.width = total ? `${Math.round((settled / total) * 100)}%` : '0%'
  $('progress').hidden = finished
  $('count').hidden = finished || !total
  $('count-l').textContent = total ? `${settled} of ${total} answers in` : ''
  $('count-r').textContent = s.phase === 'deeper' ? 'round 2' : s.phase === 'advising' ? 'writing the plan' : 'round 1'
  if (!r || r.answered === 0) {
    $('verdict-big').innerHTML = s.phase === 'done' ? 'Google showed no AI answer for these questions.' : s.phase === 'reading' ? 'Working out what you sell…' : 'Asking Google…'
    $('verdict-sub').textContent = p ? `${p.questions.length} buyer questions × ${FLAG.US} US + ${FLAG.CA} Canada` : ' '
  } else {
    const name = esc(p.company)
    $('verdict-big').innerHTML =
      r.recommended === 0
        ? `Google's AI recommended <em>${name}</em> in <em>0</em> of ${r.answered} answers.`
        : `Google's AI recommended <em>${name}</em> in <em>${r.recommended}</em> of ${r.answered} answers.`
    const leader = r.brands.find((b) => !b.you)
    const parts = []
    if (r.rank) parts.push(`You're #${r.rank} of ${r.brands.length} companies it named.`)
    else parts.push(`It named ${r.brands.length} other ${r.brands.length === 1 ? 'company' : 'companies'} instead.`)
    if (leader) parts.push(r.rank === 1 ? `${leader.name} is next, in ${leader.mentions} of ${r.answered}.` : `${leader.name} leads, in ${leader.mentions} of ${r.answered}.`)
    if (r.gap.length && !r.rank) parts.push('Below: the pages that put them there.')
    $('verdict-sub').textContent = parts.join(' ')
  }

  renderPlan(s)
  renderBoard(r, p)
  renderMap(r)
  renderGap(r)
  renderQuestions(s)
  renderSources(r)
  renderLive(s)
}

function renderBoard(r, p) {
  const el = $('board')
  if (!r || !r.brands.length) {
    el.innerHTML =
      [92, 74, 61, 48, 36].map((w, i) => `<li class="skel"><span class="n">${i + 1}</span><span class="bar" style="width:${w}%"></span><span class="c"></span></li>`).join('') +
      '<li class="note">Names appear as Google answers.</li>'
    return
  }
  const top = r.brands.slice(0, 10)
  const max = top[0].mentions
  let html = top
    .map(
      (b, i) =>
        `<li class="${b.you ? 'you' : ''}"><span class="n">${i + 1}</span><span class="bar"><i style="width:${Math.max(8, (b.mentions / max) * 100)}%"></i><b>${esc(b.name)}${b.you ? ' (you)' : ''}</b></span><span class="c">${b.mentions}</span></li>`,
    )
    .join('')
  const you = r.brands.find((b) => b.you)
  if (you && !top.includes(you)) html += `<li class="you"><span class="n">${r.rank}</span><span class="bar"><i style="width:${Math.max(8, (you.mentions / max) * 100)}%"></i><b>${esc(you.name)} (you)</b></span><span class="c">${you.mentions}</span></li>`
  if (!you && p) html += `<li class="missing"><span class="n">—</span><span>${esc(p.company)}: not named yet</span></li>`
  el.innerHTML = html
}

function renderPlan(s) {
  const r = s.report
  const a = s.advice
  const leader = r?.brands.find((b) => !b.you)
  $('why-title').textContent = !r || !r.rank ? 'Why you’re not on the shortlist' : r.rank === 1 ? 'Why you lead, and where you’re exposed' : `Why ${leader ? leader.name : 'others'} beat${leader ? 's' : ''} you`
  if (!a) {
    const finished = s.phase === 'done' || s.phase === 'error'
    if (finished) {
      $('plan').hidden = true
      return
    }
    $('plan').hidden = false
    $('why').innerHTML = '<li class="skel"></li><li class="skel"></li><li class="skel"></li>'
    $('actions').innerHTML = '<li class="skel"></li><li class="skel"></li><li class="skel"></li><li class="skel"></li>'
    return
  }
  $('plan').hidden = false
  $('why').innerHTML = a.why.map((w) => `<li><b>${esc(w.title)}</b><span>${esc(w.evidence)}</span></li>`).join('')
  $('actions').innerHTML = a.actions
    .map((x) => {
      let link = ''
      if (x.target) {
        let label = x.target
        try {
          const u = new URL(x.target)
          label = u.hostname === 'www.google.com' ? `Find it: ${decodeURIComponent(u.searchParams.get('q') || '').replace(/^site:\S+\s*/, '')}` : u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/$/, '')
        } catch {}
        link = `<a href="${esc(x.target)}" target="_blank" rel="noopener">${esc(label)} ↗</a>`
      }
      return `<li><div><b>${esc(x.title)}</b><p>${esc(x.detail)}</p>${link}</div></li>`
    })
    .join('')
}

function renderGap(r) {
  const el = $('gap')
  if (!r || !r.gap.length) {
    el.innerHTML = `<li class="empty">${r && r.answered ? 'Nothing yet: every answer so far that named a competitor also named you.' : 'Appears once Google answers.'}</li>`
    return
  }
  el.innerHTML = r.gap
    .map((g, i) => {
      const who = g.competitors.slice(0, 3).join(', ') + (g.competitors.length > 3 ? ` +${g.competitors.length - 3}` : '')
      return `<li><span class="rank">${String(i + 1).padStart(2, '0')}</span><div><a href="${esc(g.url)}" target="_blank" rel="noopener">${esc(g.title || g.domain)}</a><div class="meta">${esc(g.domain)} · recommends ${esc(who)}</div></div><span class="times">cited ${g.count}×</span></li>`
    })
    .join('')
}

function renderQuestions(s) {
  const el = $('questions')
  if (!s.searches.length) {
    el.innerHTML = s.profile ? '' : '<p class="empty">The questions appear once the site is read.</p>'
    return
  }
  const byQuery = new Map()
  for (const x of s.searches) {
    if (!byQuery.has(x.query)) byQuery.set(x.query, [])
    byQuery.get(x.query).push(x)
  }
  el.innerHTML = [...byQuery.entries()]
    .map(([q, rows]) => {
      const round = rows[0].round === 2 ? '<div class="round">Round 2 · deeper</div>' : ''
      const body = rows
        .map((x) => {
          let cell
          if (x.status === 'queued' || x.status === 'running') cell = '<span class="shimmer"></span>'
          else if (x.status === 'blocked') cell = '<span class="state blocked">Google didn’t answer this time</span>'
          else if (x.status === 'failed') cell = `<span class="state">Couldn’t ask${x.note ? `: ${esc(x.note)}` : ''}</span>`
          else if (!x.answer?.present) cell = '<span class="state">No AI answer shown</span>'
          else if (!x.answer.brands.length) cell = '<span class="state">Answered, named no companies</span>'
          else
            cell = `<div class="chips">${x.answer.brands
              .slice(0, 8)
              .map((b) => `<span class="b ${isYou(b, s.profile) ? 'you' : ''}">${esc(b)}</span>`)
              .join('')}</div>`
          const took = x.ms != null && x.status === 'done' ? `<div class="took">${x.ms < 50 ? 'cached' : `${(x.ms / 1000).toFixed(1)} s`}</div>` : ''
          return `<div class="row"><span class="cc">${FLAG[x.country] || ''} ${x.country}</span><div>${cell}${took}</div></div>`
        })
        .join('')
      return `<article class="q${rows[0].round === 2 ? ' deeper' : ''}">${round}<h3>“${esc(q)}”</h3>${body}</article>`
    })
    .join('')
}

const keyOf = (n) =>
  String(n)
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\.(com|io|ai|co|app|ca|net|org|dev)\b.*$/, '')
    .replace(/\b(inc|llc|ltd|corp|co|corporation|company|technologies|labs|app|hq|software|platform)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
function isYou(name, p) {
  if (!p) return false
  const k = keyOf(name)
  const root = (p.domain || '').toLowerCase().replace(/^www\./, '').split('.').slice(-2, -1)[0] || ''
  return k === keyOf(p.company) || (root.length >= 3 && k === keyOf(root))
}

function renderSources(r) {
  const el = $('sources')
  if (!r || !r.sources.length) {
    el.innerHTML = '<li class="empty">Appears once Google answers.</li>'
    return
  }
  el.innerHTML = r.sources.map((x) => `<li><span>${esc(x.domain)}</span><span class="c">${x.count}</span></li>`).join('')
}

// ── The wait: a guess to make, a clock, and every answer as it lands ─────────────────────────────────────────
const GUESS = { none: 'None', low: 'Under half', high: 'Half or more', all: 'Nearly all' }
const bucketOf = (rec, answered) => (rec === 0 ? 'none' : rec / answered < 0.5 ? 'low' : rec / answered < 0.9 ? 'high' : 'all')
let live = null // { id, startedAt, seen:Set, guess, timer }

function renderLive(s) {
  const finished = s.phase === 'done' || s.phase === 'error'
  if (!live || live.id !== s.id) {
    live = { id: s.id, seen: new Set(), guess: localStorage.getItem(`guess:${s.id}`), timer: null, startedAt: Date.parse(s.createdAt) }
    // Opening a finished check later: nothing to wait for, so no guessing game either.
    live.watching = !finished
    wireGuess()
  }
  live.snap = s
  $('live').hidden = !live.watching
  if (!live.watching) return
  if (s.profile) $('guess-name').textContent = s.profile.company
  paintGuess()
  if (finished) {
    clearInterval(live.timer)
    live.timer = null
    $('clock').textContent = s.finishedAt ? `done in ${fmt(Date.parse(s.finishedAt) - live.startedAt)}` : ''
  } else if (!live.timer) {
    tick()
    live.timer = setInterval(tick, 1000)
  }
  renderFeed(s)
}

function wireGuess() {
  document.querySelectorAll('#guess-opts button').forEach((b) =>
    (b.onclick = () => {
      if (live.guess) return
      live.guess = b.dataset.b
      localStorage.setItem(`guess:${live.id}`, live.guess)
      paintGuess()
    }),
  )
}

function paintGuess() {
  const s = live.snap
  const r = s.report
  const done = s.phase === 'done' && r && r.answered > 0
  document.querySelectorAll('#guess-opts button').forEach((b) => {
    b.classList.toggle('on', b.dataset.b === live.guess)
    b.disabled = !!live.guess || done
  })
  const msg = $('guess-msg')
  if (!live.guess) {
    msg.textContent = done ? '' : 'Pick one. We’ll tell you how close you were.'
    return
  }
  if (!done) {
    msg.innerHTML = `You said <b>${esc(GUESS[live.guess].toLowerCase())}</b>. Watch the answers come in…`
    return
  }
  const actual = bucketOf(r.recommended, r.answered)
  const order = ['none', 'low', 'high', 'all']
  const diff = order.indexOf(actual) - order.indexOf(live.guess)
  const verdict = diff === 0 ? 'Spot on.' : diff > 0 ? 'Better than you thought.' : 'Worse than you thought. The plan below is how to fix it.'
  msg.innerHTML = `You said <b>${esc(GUESS[live.guess].toLowerCase())}</b>. It was <b>${r.recommended} of ${r.answered}</b>. ${verdict}`
}

const fmt = (ms) => {
  const t = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}

// Time left, from how long this check's own searches are taking (Google's speed varies by the hour).
function eta(s) {
  const timed = s.searches.filter((x) => x.status !== 'queued' && x.status !== 'running' && x.ms > 50).map((x) => x.ms).sort((a, b) => a - b)
  const per = timed.length ? timed[Math.floor(timed.length / 2)] : 30000
  const open = s.searches.filter((x) => x.status === 'queued' || x.status === 'running')
  // The current wave ends about `per` after its oldest search started.
  const started = open.filter((x) => x.status === 'running' && x.at).map((x) => Date.parse(x.at))
  const thisRound = open.length ? Math.max(5000, per - (started.length ? Date.now() - Math.min(...started) : 0)) : 0
  const later = { reading: 2 * per + 8000, asking: per + 8000, deeper: 8000, advising: 0 }[s.phase] ?? 0
  return thisRound + later + (s.phase === 'advising' ? 6000 : 0)
}

function tick() {
  const s = live.snap
  const left = eta(s)
  const elapsed = fmt(Date.now() - live.startedAt)
  $('clock').textContent = left < 8000 ? `${elapsed} · almost there` : `${elapsed} · about ${left < 60000 ? `${Math.round(left / 5000) * 5} s` : `${Math.round(left / 60000)} min`} left`
}

const reEsc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The opening of Google's answer, with every brand it named in bold, and you in your colour.
function snippet(x, profile) {
  let text = (x.answer?.text || '').replace(/\s+/g, ' ').trim()
  if (text.length > 230) text = text.slice(0, 230).replace(/\s+\S*$/, '') + '…'
  let html = esc(text)
  const brands = [...(x.answer?.brands || [])].sort((a, b) => b.length - a.length)
  for (const b of brands) {
    const e = esc(b)
    if (!e) continue
    html = html.replace(new RegExp(`(?<![\\w>])${reEsc(e)}(?![\\w<])`, 'i'), (m) => `<b class="${isYou(b, profile) ? 'you' : ''}">${m}</b>`)
  }
  return html
}

function renderFeed(s) {
  const settled = s.searches.filter((x) => x.status !== 'queued' && x.status !== 'running').sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0))
  const asking = s.searches.filter((x) => x.status === 'running').slice(0, 2)
  const item = (x) => {
    const isNew = !live.seen.has(x.id)
    live.seen.add(x.id)
    const named = x.answer?.brands?.length || 0
    const you = x.answer && x.answer.brands.some((b) => isYou(b, s.profile))
    let body, tag
    if (x.status === 'blocked') (body = 'Google didn’t answer this time.'), (tag = 'no answer')
    else if (x.status === 'failed') (body = x.note || 'Couldn’t ask.'), (tag = 'skipped')
    else if (!x.answer?.present) (body = 'Google showed no AI answer for this one.'), (tag = 'no AI answer')
    else (body = snippet(x, s.profile) || 'Answered.'), (tag = you ? 'named you' : named ? `named ${named}, not you` : 'named no one')
    return `<li class="${isNew ? 'new' : ''}${you ? ' you' : ''}"><span class="fl">${FLAG[x.country] || ''}</span><div><div class="fq">“${esc(x.query)}”</div><div class="ft">${body}</div><span class="tag">${esc(tag)}</span></div></li>`
  }
  const askingHtml = asking.map((x) => `<li class="asking"><span class="fl">${FLAG[x.country] || ''}</span><div><div class="fq">Asking Google: “${esc(x.query)}”</div><span class="ft"></span></div></li>`)
  const html = [...askingHtml, ...settled.slice(0, 6).map(item)].join('')
  $('feed').innerHTML = html || `<li class="asking"><span class="fl">🔎</span><div><div class="fq">${s.phase === 'reading' ? 'Reading the site to work out what your buyers ask…' : 'Asking Google…'}</div><span class="ft"></span></div></li>`
}

// ── The map: a small force layout, kept between snapshots so nodes glide instead of jumping ──────────────
const nodes = new Map() // key → {x,y,vx,vy,name,mentions,you}
let edges = []
let running = false

function renderMap(r) {
  const canvas = $('map')
  if (!r) return
  const keep = new Set()
  const top = r.brands.slice(0, 14)
  const you = r.brands.find((b) => b.you)
  if (you && !top.includes(you)) top.push(you)
  for (const b of top) {
    keep.add(b.key)
    const n = nodes.get(b.key)
    if (n) Object.assign(n, { name: b.name, mentions: b.mentions, you: b.you })
    else nodes.set(b.key, { x: 320 + (Math.random() - 0.5) * 200, y: 210 + (Math.random() - 0.5) * 140, vx: 0, vy: 0, name: b.name, mentions: b.mentions, you: b.you })
  }
  for (const k of [...nodes.keys()]) if (!keep.has(k)) nodes.delete(k)
  edges = r.edges.filter((e) => nodes.has(e.a) && nodes.has(e.b))
  if (!running) {
    running = true
    let frames = 0
    const step = () => {
      frames++
      simulate()
      draw(canvas)
      if (frames < 240) requestAnimationFrame(step)
      else running = false
    }
    requestAnimationFrame(step)
  }
}

function simulate() {
  const W = 640, H = 420
  const list = [...nodes.values()]
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j]
      let dx = a.x - b.x, dy = a.y - b.y
      const d2 = Math.max(dx * dx + dy * dy, 100)
      const f = 2600 / d2
      const d = Math.sqrt(d2)
      dx /= d; dy /= d
      a.vx += dx * f; a.vy += dy * f
      b.vx -= dx * f; b.vy -= dy * f
    }
  const maxW = Math.max(1, ...edges.map((e) => e.weight))
  for (const e of edges) {
    const a = nodes.get(e.a), b = nodes.get(e.b)
    const dx = b.x - a.x, dy = b.y - a.y
    const d = Math.sqrt(dx * dx + dy * dy) || 1
    const want = 150 - 60 * (e.weight / maxW)
    const f = (d - want) * 0.004 * (0.5 + e.weight / maxW)
    a.vx += (dx / d) * f; a.vy += (dy / d) * f
    b.vx -= (dx / d) * f; b.vy -= (dy / d) * f
  }
  for (const n of list) {
    n.vx += (W / 2 - n.x) * 0.002
    n.vy += (H / 2 - n.y) * 0.002
    n.vx *= 0.82; n.vy *= 0.82
    n.x = Math.min(W - 40, Math.max(40, n.x + n.vx))
    n.y = Math.min(H - 30, Math.max(30, n.y + n.vy))
  }
}

function radius(n, max) {
  return 7 + 20 * Math.sqrt(n.mentions / max)
}

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => draw($('map')))

function draw(canvas) {
  const dpr = window.devicePixelRatio || 1
  if (canvas.width !== 640 * dpr) {
    canvas.width = 640 * dpr
    canvas.height = 420 * dpr
  }
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, 640, 420)
  const list = [...nodes.values()]
  if (!list.length) {
    ctx.fillStyle = css('--faint')
    ctx.font = '14px ui-sans-serif, -apple-system, sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('The map draws itself as Google answers.', 320, 210)
    return
  }
  const ink = css('--ink'), you = css('--you'), youInk = css('--you-ink'), halo = css('--sunk')
  const maxW = Math.max(1, ...edges.map((e) => e.weight))
  for (const e of edges) {
    const a = nodes.get(e.a), b = nodes.get(e.b)
    const touchesYou = a.you || b.you
    ctx.globalAlpha = touchesYou ? 0.6 : 0.12 + 0.3 * (e.weight / maxW)
    ctx.strokeStyle = touchesYou ? you : ink
    ctx.lineWidth = 1 + 3 * (e.weight / maxW)
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  const max = Math.max(1, ...list.map((n) => n.mentions))
  for (const n of list.sort((a, b) => a.mentions - b.mentions)) {
    const rad = radius(n, max)
    ctx.beginPath()
    ctx.arc(n.x, n.y, rad, 0, Math.PI * 2)
    ctx.fillStyle = n.you ? you : ink
    ctx.fill()
    ctx.font = `${n.you ? 700 : 600} 12px ui-sans-serif, -apple-system, sans-serif`
    ctx.textAlign = 'center'
    ctx.lineWidth = 4
    ctx.strokeStyle = halo
    const label = n.name.length > 20 ? n.name.slice(0, 19) + '…' : n.name
    ctx.strokeText(label, n.x, n.y + rad + 14)
    ctx.fillStyle = n.you ? youInk : ink
    ctx.fillText(label, n.x, n.y + rad + 14)
  }
}
