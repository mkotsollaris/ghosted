// 👻 The mascot. While a check runs, it floats in the corner and talks about what is actually happening: who Google
// keeps naming, which site it keeps citing, whether you've come up yet. Every line is built from the live data, so it
// is commentary, not filler. It reacts to the big moments, says something new when clicked, and every so often
// swoops across the screen.

const pick = (list) => list[Math.floor(Math.random() * list.length)]

export function createMascot() {
  const root = document.createElement('div')
  root.className = 'mascot'
  root.hidden = true
  root.innerHTML = '<div class="m-bubble" role="status" aria-live="polite"></div><button class="m-ghost" type="button" aria-label="The Ghosted mascot. Click for a comment.">👻</button>'
  document.body.append(root)
  const bubble = root.querySelector('.m-bubble')
  const ghost = root.querySelector('.m-ghost')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches

  let snap = null
  let watching = false
  let lastLine = ''
  let lastSaid = 0
  let hideTimer = 0
  let idle = 0
  let fly = 0

  function say(text, mood = '') {
    if (!text) return
    lastLine = text
    lastSaid = Date.now()
    bubble.innerHTML = text
    root.classList.add('talking')
    ghost.className = `m-ghost ${mood}`
    if (mood && !reduce) setTimeout(() => (ghost.className = 'm-ghost'), 1200)
    clearTimeout(hideTimer)
    hideTimer = setTimeout(() => root.classList.remove('talking'), 6500)
  }

  // Lines that are true right now, given the check as it stands.
  function lines() {
    const s = snap
    if (!s) return []
    const p = s.profile
    const r = s.report
    const you = p?.company ?? 'you'
    const settled = s.searches.filter((x) => x.status !== 'queued' && x.status !== 'running').length
    const running = s.searches.filter((x) => x.status === 'running').length
    const out = []
    if (s.phase === 'reading') out.push('Reading your homepage. Judging your hero copy a little. 👀', 'Working out what you sell, so I can ask Google like your buyers do.')
    if (running) out.push(`${running} real browsers are asking Google right now. Spooky, right?`, 'Google takes ~40 s to write each AI answer. Worth the wait, promise.', 'Don’t refresh. I’ll haunt you. 👻')
    if (r?.answered) {
      const leader = r.brands.find((b) => !b.you)
      const me = r.brands.find((b) => b.you)
      if (leader && leader.mentions > 1) out.push(`<b>${esc(leader.name)}</b> again? That’s ${leader.mentions} of ${r.answered} answers so far.`)
      if (!me && r.answered >= 2) out.push(`${r.answered} answers in and no <b>${esc(you)}</b> yet… 👀`, `Google’s AI hasn’t mentioned <b>${esc(you)}</b> once. Rude.`)
      if (me) out.push(r.rank === 1 ? `<b>${esc(you)}</b> is #1 right now. Don’t let it go to your head.` : `<b>${esc(you)}</b> is #${r.rank} of ${r.brands.length}. ${esc(leader?.name ?? 'Someone')} is ahead.`)
      const src = r.sources?.[0]
      if (src && src.count > 1) out.push(`Google keeps citing <b>${esc(src.domain)}</b> (${src.count}×). Remember that site. 📌`)
      if (r.brands.length > 8) out.push(`${r.brands.length} companies named so far. Crowded market!`)
      if (r.gap?.length) out.push(`I found ${r.gap.length} page${r.gap.length > 1 ? 's' : ''} that recommend your competitors and not you. They’re below. 👇`)
    }
    if (s.phase === 'deeper') out.push('Round 2: I’m grilling Google about the leaders. 🔦')
    if (s.phase === 'advising') out.push('All answers in. Writing your plan… ✍️')
    if (!settled && s.phase !== 'reading') out.push('Tip: pick your guess on the left before the answers land.')
    return out.filter((l) => l !== lastLine)
  }

  function swoop() {
    if (reduce) return
    const f = document.createElement('div')
    f.className = 'flyby'
    f.textContent = '👻'
    f.style.top = `${15 + Math.random() * 45}vh`
    if (Math.random() < 0.5) f.classList.add('rtl')
    document.body.append(f)
    setTimeout(() => f.remove(), 4200)
  }

  ghost.addEventListener('click', () => {
    const l = lines()
    say(l.length ? pick(l) : 'Boo! 👻', 'spin')
  })

  function start() {
    if (idle) return
    root.hidden = false
    // A comment every ~11 s if nothing else was said, and a swoop now and then.
    idle = setInterval(() => {
      if (!watching) return
      if (Date.now() - lastSaid > 10000) say(pick(lines()) ?? '')
    }, 2500)
    fly = setInterval(() => watching && Math.random() < 0.55 && swoop(), 16000)
    setTimeout(swoop, 2500)
  }

  function stop() {
    clearInterval(idle)
    clearInterval(fly)
    idle = fly = 0
  }

  return {
    update(s) {
      snap = s
      const finished = s.phase === 'done' || s.phase === 'error'
      if (!watching && !finished) {
        watching = true
        start()
        say(s.profile ? `Hi! I’m asking Google what buyers of ${esc(s.profile.category || 'your product')} ask. Let’s see if it knows you. 👻` : 'Hi! Reading your site first. 👻')
      }
      if (watching && finished) {
        watching = false
        stop()
      }
    },
    // The big moments, said by the ghost instead of only a toast.
    react(kind, data = {}) {
      if (kind === 'named') say(`Google named <b>${esc(data.company)}</b>! You are not ghosted. 🎉`, 'spin')
      else if (kind === 'leader') say(`Plot twist: <b>${esc(data.name)}</b> takes the lead.`, 'shake')
      else if (kind === 'up') say(`Up to #${data.rank}! Keep going. 📈`, 'spin')
      else if (kind === 'done') {
        const r = data.report
        say(
          !r?.answered ? 'Google showed no AI answers this time. Try again in a bit?' : r.recommended === 0 ? `Boo. Google ghosted <b>${esc(data.company)}</b> in all ${r.answered} answers. Your plan to fix it is below. 👇` : `Done! Named in ${r.recommended} of ${r.answered}. Your plan is below. 👇`,
          r?.recommended ? 'spin' : 'shake',
        )
        swoop()
        setTimeout(() => (root.hidden = true), 14000)
      }
    },
  }
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
