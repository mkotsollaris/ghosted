// Google's AI solar system. Google's AI is the sun; every company it named is a planet wearing its own brand icon,
// bigger and closer the more answers it was named in, so the shortlist is literally the inner orbit. The top three
// get rings. If Google never named you, you float outside the system as a ghost. Inner planets orbit faster.
//
// Canvas 2D, no library. Each company keeps the angle it arrived at (golden-angle spacing, so neighbours in rank are
// far apart on the ring) and only its distance changes, which keeps the picture readable while it moves.

import { domainFor, iconFor } from './brand.js'
const TAU = Math.PI * 2
const GOLDEN = Math.PI * (3 - Math.sqrt(5))
const YOU = '#ff5a36'
const MAX_NODES = 12
const G = iconFor('google.com')
// Planet colours, spread around the wheel and kept clear of "you" orange.
const HUES = [205, 265, 165, 45, 320, 140, 188, 290, 228, 95, 345, 178, 250, 60]
const hueOf = (key) => {
  let h = 0
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return HUES[h % HUES.length]
}

export function createOrbit(canvas, opts = {}) {
  const maxNodes = opts.maxNodes ?? MAX_NODES
  const scale = opts.scale ?? 1
  const ctx = canvas.getContext('2d')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  const nodes = new Map() // key → { a, r, tr, size, tsize, name, mentions, you, close, pop }
  let edges = []
  let answered = 0
  let company = ''
  let ghosted = false
  let slots = 0
  let spin = 0
  let hover = null
  let picked = null
  let W = 0
  let H = 0
  let last = performance.now()
  let t = 0
  const stars = Array.from({ length: 70 }, (_, i) => ({ x: (Math.sin(i * 12.9898) * 43758.5453) % 1, y: (Math.sin(i * 78.233) * 12345.6789) % 1, s: (i % 3) * 0.4 + 0.4 }))

  const fit = () => {
    const dpr = window.devicePixelRatio || 1
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (!w || !h || (w === W && h === H)) return
    W = w
    H = h
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  new ResizeObserver(fit).observe(canvas)

  // Geometry: elliptical rings, wide on a wide screen.
  const geo = () => {
    const cx = W / 2
    const cy = H / 2
    const ryOut = H / 2 - (opts.pad ?? 42)
    const ryIn = Math.min(70, ryOut * (opts.inner ?? 0.38))
    const k = Math.max(1, Math.min(3.6, (W / 2 - (opts.side ?? 110)) / ryOut))
    return { cx, cy, ryIn, ryOut, k }
  }
  const place = (n, g) => {
    const R = g.ryIn + n.r * (g.ryOut - g.ryIn)
    const a = n.a + spin
    return { x: g.cx + Math.cos(a) * R * g.k, y: g.cy + Math.sin(a) * R }
  }

  function update(report, profile) {
    const all = report?.brands ?? []
    const brands = all.slice(0, maxNodes)
    const you = all.find((b) => b.you)
    if (you && !brands.includes(you)) brands.push(you)
    const max = Math.max(1, ...brands.map((b) => b.mentions))
    answered = report?.answered ?? 0
    company = profile?.company ?? ''
    ghosted = answered > 0 && !you && !!profile
    const keep = new Set()
    for (const [i, b] of brands.entries()) {
      keep.add(b.key)
      const close = b.mentions / max
      let n = nodes.get(b.key)
      if (!n) {
        // A newcomer arrives from beyond the outer ring, at the next golden-angle slot.
        n = { a: slots++ * GOLDEN - spin - Math.PI / 2, r: 1.5, size: 0, pop: 0.9, mentions: b.mentions }
        nodes.set(b.key, n)
      } else if (b.mentions > n.mentions) n.pop = 1
      Object.assign(n, { tr: 0.6 * (brands.length > 1 ? i / (brands.length - 1) : 0) + 0.4 * (1 - Math.pow(close, 0.75)), tsize: (10 + 20 * Math.sqrt(close)) * scale, icon: iconFor(domainFor(b.name, { you: !!b.you, profile, cited: (report.sources || []).map((x) => x.domain) })), name: b.name, mentions: b.mentions, you: !!b.you, close, ringed: i < 3, hue: hueOf(b.key), seed: (n.seed ?? Math.random() * 10) })
    }
    for (const k of [...nodes.keys()]) if (!keep.has(k)) nodes.delete(k)
    edges = (report?.edges ?? []).filter((e) => nodes.has(e.a) && nodes.has(e.b))
    if (reduce) for (const n of nodes.values()) Object.assign(n, { r: n.tr, size: n.tsize, pop: 0 })
  }

  // Which planet is under a point (canvas coordinates), if any.
  const hit = (mx, my) => {
    const g = geo()
    let key = null
    let best = 26
    for (const [k, n] of nodes) {
      const p = place(n, g)
      const d = Math.hypot(p.x - mx, p.y - my)
      if (d < Math.max(best, n.size + 6)) {
        best = d
        key = k
      }
    }
    return key
  }
  const local = (e) => {
    const box = canvas.getBoundingClientRect()
    return [e.clientX - box.left, e.clientY - box.top]
  }
  canvas.addEventListener('mousemove', (e) => {
    hover = hit(...local(e))
    canvas.style.cursor = hover ? 'pointer' : 'default'
  })
  canvas.addEventListener('mouseleave', () => (hover = null))
  // A click picks a planet: it stays lit and the page shows its card. A click on empty space clears it.
  canvas.addEventListener('click', (e) => {
    const k = hit(...local(e))
    picked = k
    if (k) {
      const p = place(nodes.get(k), geo())
      opts.onPick?.(k, { x: p.x, y: p.y, w: W, h: H })
    } else opts.onPick?.(null)
  })

  function frame(now) {
    const dt = Math.min(64, now - last)
    last = now
    t += dt
    const ease = 1 - Math.pow(0.9, dt / 16)
    for (const n of nodes.values()) {
      if (!reduce) n.a += dt * 0.00006 / Math.pow(0.35 + n.r, 1.5)
      n.r += (n.tr - n.r) * ease * 0.7
      n.size += (n.tsize - n.size) * ease
      n.pop = Math.max(0, n.pop - dt / 900)
    }
    fit()
    if (W && H) draw()
    requestAnimationFrame(frame)
  }

  function draw() {
    const focus = hover ?? picked
    const g = geo()
    ctx.clearRect(0, 0, W, H)

    // Space.
    const bg = ctx.createRadialGradient(g.cx, g.cy, 10, g.cx, g.cy, Math.max(W, H) * 0.7)
    bg.addColorStop(0, '#1d1410')
    bg.addColorStop(0.45, '#121110')
    bg.addColorStop(1, '#0b0b0a')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, W, H)
    for (const s of stars) {
      ctx.globalAlpha = 0.18 + 0.12 * Math.sin(t / 1400 + s.x * 40)
      ctx.fillStyle = '#fff'
      ctx.fillRect(Math.abs(s.x) * W, Math.abs(s.y) * H, s.s, s.s)
    }
    ctx.globalAlpha = 1

    // Rings, named.
    const rings = [
      [0, 'the shortlist'],
      [0.5, 'named sometimes'],
      [1, 'barely named'],
    ]
    ctx.setLineDash([3, 6])
    ctx.lineWidth = 1
    ctx.strokeStyle = 'rgba(255,90,54,0.4)'
    ctx.beginPath()
    ctx.ellipse(g.cx, g.cy, g.ryIn * g.k, g.ryIn, 0, 0, TAU)
    ctx.stroke()
    ctx.setLineDash([])

    const list = [...nodes.entries()].map(([k, n]) => ({ k, n, p: place(n, g) }))

    // Every planet's own orbit, faint; yours in your colour.
    for (const { n } of list) {
      const ry = g.ryIn + n.r * (g.ryOut - g.ryIn)
      ctx.strokeStyle = n.you ? 'rgba(255,90,54,0.35)' : `hsla(${n.hue},60%,70%,${0.05 + 0.08 * n.close})`
      ctx.lineWidth = n.you ? 1.5 : 1
      ctx.beginPath()
      ctx.ellipse(g.cx, g.cy, ry * g.k, ry, 0, 0, TAU)
      ctx.stroke()
    }

    // Beams from the core: brighter for the companies it names most.
    for (const { n, p } of list) {
      const a = n.you ? 0.6 : 0.02 + 0.2 * n.close * n.close
      const grad = ctx.createLinearGradient(g.cx, g.cy, p.x, p.y)
      grad.addColorStop(0, n.you ? `rgba(255,90,54,${a})` : `rgba(255,214,150,${a})`)
      grad.addColorStop(1, n.you ? 'rgba(255,90,54,0.05)' : 'rgba(255,255,255,0.01)')
      ctx.strokeStyle = grad
      ctx.lineWidth = n.you ? 2.5 : 1 + 2 * n.close
      ctx.beginPath()
      ctx.moveTo(g.cx, g.cy)
      ctx.lineTo(p.x, p.y)
      ctx.stroke()
    }

    // Who a focused company is named alongside.
    if (focus) {
      const max = Math.max(1, ...edges.map((e) => e.weight))
      for (const e of edges) {
        if (e.a !== focus && e.b !== focus) continue
        const A = list.find((x) => x.k === e.a)
        const B = list.find((x) => x.k === e.b)
        if (!A || !B) continue
        ctx.strokeStyle = `rgba(255,196,61,${0.25 + 0.6 * (e.weight / max)})`
        ctx.lineWidth = 1 + 3 * (e.weight / max)
        ctx.beginPath()
        ctx.moveTo(A.p.x, A.p.y)
        ctx.quadraticCurveTo((A.p.x + B.p.x) / 2 + (g.cx - (A.p.x + B.p.x) / 2) * 0.35, (A.p.y + B.p.y) / 2 + (g.cy - (A.p.y + B.p.y) / 2) * 0.35, B.p.x, B.p.y)
        ctx.stroke()
      }
    }

    // The sun: Google's AI. A corona that breathes, slow rays, a white-hot core.
    const pulse = 1 + 0.05 * Math.sin(t / 620)
    const corona = ctx.createRadialGradient(g.cx, g.cy, 0, g.cx, g.cy, 110 * pulse)
    corona.addColorStop(0, 'rgba(255,200,90,0.65)')
    corona.addColorStop(0.25, 'rgba(255,120,50,0.35)')
    corona.addColorStop(0.6, 'rgba(255,90,54,0.08)')
    corona.addColorStop(1, 'rgba(255,90,54,0)')
    ctx.fillStyle = corona
    ctx.beginPath()
    ctx.arc(g.cx, g.cy, 110 * pulse, 0, TAU)
    ctx.fill()
    ctx.save()
    ctx.translate(g.cx, g.cy)
    ctx.rotate(t / 9000)
    for (let i = 0; i < 12; i++) {
      ctx.rotate(TAU / 12)
      const len = 44 + 10 * Math.sin(t / 400 + i * 1.7)
      const ray = ctx.createLinearGradient(0, 0, len, 0)
      ray.addColorStop(0, 'rgba(255,210,120,0.5)')
      ray.addColorStop(1, 'rgba(255,140,60,0)')
      ctx.fillStyle = ray
      ctx.beginPath()
      ctx.moveTo(26, -3)
      ctx.lineTo(len, 0)
      ctx.lineTo(26, 3)
      ctx.fill()
    }
    ctx.restore()
    const sun = ctx.createRadialGradient(g.cx - 8, g.cy - 9, 2, g.cx, g.cy, 30)
    sun.addColorStop(0, '#fffbe6')
    sun.addColorStop(0.45, '#ffd36b')
    sun.addColorStop(1, '#ff7a2f')
    ctx.shadowColor = 'rgba(255,170,70,0.9)'
    ctx.shadowBlur = 30
    ctx.fillStyle = sun
    ctx.beginPath()
    ctx.arc(g.cx, g.cy, 30, 0, TAU)
    ctx.fill()
    ctx.shadowBlur = 0
    // Google's own G at the heart of the sun, the way every planet wears its brand; a letter until it loads.
    ctx.fillStyle = '#fff'
    ctx.beginPath()
    ctx.arc(g.cx, g.cy, 21, 0, TAU)
    ctx.fill()
    ctx.textAlign = 'center'
    if (G.ok) ctx.drawImage(G.img, g.cx - 14, g.cy - 14, 28, 28)
    else {
      ctx.font = '800 22px ui-sans-serif, -apple-system, system-ui, sans-serif'
      ctx.fillStyle = '#ff7a2f'
      ctx.fillText('G', g.cx, g.cy + 8)
    }

    // Companies, smallest first so the leaders sit on top.
    for (const { k, n, p } of list.sort((a, b) => a.n.close - b.n.close)) {
      const lit = focus ? focus === k || edges.some((e) => (e.a === focus && e.b === k) || (e.b === focus && e.a === k)) : true
      ctx.globalAlpha = lit ? 1 : 0.28
      if (n.pop > 0) {
        ctx.strokeStyle = n.you ? `rgba(255,90,54,${n.pop})` : `rgba(255,255,255,${n.pop * 0.8})`
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(p.x, p.y, n.size + (1 - n.pop) * 26, 0, TAU)
        ctx.stroke()
      }
      planet(p.x, p.y, Math.max(0.1, n.size), n, g)
      const label = (n.you ? `${n.name} (you)` : n.name.length > 22 ? n.name.slice(0, 21) + '…' : n.name) + ` · ${n.mentions}`
      ctx.font = `${n.you || n.close > 0.66 ? 750 : 600} ${n.you ? 13.5 : 12}px ui-sans-serif, -apple-system, system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.lineWidth = 4
      ctx.strokeStyle = 'rgba(12,11,10,0.85)'
      const ly = p.y + n.size + (n.ringed ? 20 : 15)
      ctx.strokeText(label, p.x, ly)
      ctx.fillStyle = n.you ? '#ff8a6b' : `rgba(255,255,255,${0.6 + 0.4 * n.close})`
      ctx.fillText(label, p.x, ly)
    }
    ctx.globalAlpha = 1

    // You, ghosted: outside the orbit, bobbing.
    if (ghosted) {
      // Beyond the outer ring, on the left, where it reads as "outside the circle".
      const x = Math.max(64, g.cx - g.ryOut * g.k - 46)
      const y = g.cy - 6 + Math.sin(t / 650) * 7
      ctx.globalAlpha = 0.75 + 0.2 * Math.sin(t / 900)
      ctx.font = '34px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('👻', x, y)
      ctx.font = '750 13px ui-sans-serif, -apple-system, system-ui, sans-serif'
      ctx.lineWidth = 4
      ctx.strokeStyle = 'rgba(12,11,10,0.85)'
      ctx.strokeText(`${company}: ghosted`, x, y + 24)
      ctx.fillStyle = '#ff8a6b'
      ctx.fillText(`${company}: ghosted`, x, y + 24)
      ctx.globalAlpha = 1
    }

    // Empty: the stage, waiting for the first answer.
    if (!list.length) {
      ctx.font = '500 14px ui-sans-serif, -apple-system, system-ui, sans-serif'
      ctx.fillStyle = 'rgba(255,255,255,0.55)'
      ctx.textAlign = 'center'
      ctx.fillText('Companies fly in as Google answers.', g.cx, g.cy + g.ryIn + 40)
    }

    // Tooltip.
    if (hover && hover !== picked) {
      const it = list.find((x) => x.k === hover)
      if (it) {
        const mates = edges
          .filter((e) => e.a === hover || e.b === hover)
          .sort((a, b) => b.weight - a.weight)
          .slice(0, 3)
          .map((e) => nodes.get(e.a === hover ? e.b : e.a)?.name)
          .filter(Boolean)
        const l1 = `${it.n.name}${it.n.you ? ' (you)' : ''}: named in ${it.n.mentions} of ${answered}`
        const l2 = mates.length ? `often with ${mates.join(', ')}` : 'named alone'
        ctx.font = '600 12.5px ui-sans-serif, -apple-system, system-ui, sans-serif'
        const w = Math.max(ctx.measureText(l1).width, ctx.measureText(l2).width) + 22
        const x = Math.min(W - w - 8, Math.max(8, it.p.x - w / 2))
        const y = it.p.y - it.n.size - 56 < 8 ? it.p.y + it.n.size + 24 : it.p.y - it.n.size - 56
        ctx.fillStyle = 'rgba(28,26,24,0.96)'
        ctx.strokeStyle = 'rgba(255,255,255,0.14)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(x, y, w, 44, 10)
        ctx.fill()
        ctx.stroke()
        ctx.textAlign = 'left'
        ctx.fillStyle = '#fff'
        ctx.fillText(l1, x + 11, y + 18)
        ctx.font = '500 12px ui-sans-serif, -apple-system, system-ui, sans-serif'
        ctx.fillStyle = 'rgba(255,255,255,0.6)'
        ctx.fillText(l2, x + 11, y + 35)
      }
    }
  }

  // A lit sphere: bright on the side facing the sun, dark on the far side, banded, with a ring for the top three.
  function planet(x, y, r, n, g) {
    const d = Math.hypot(g.cx - x, g.cy - y) || 1
    const lx = x + ((g.cx - x) / d) * r * 0.45
    const ly = y + ((g.cy - y) / d) * r * 0.45
    const [c0, c1, c2] = n.you ? ['#ffe0d4', '#ff5a36', '#4a0f04'] : [`hsl(${n.hue} 95% 84%)`, `hsl(${n.hue} 72% 55%)`, `hsl(${n.hue} 70% 14%)`]
    const ringColor = n.you ? 'rgba(255,170,140,0.8)' : `hsla(${n.hue},70%,82%,0.7)`
    const ring = (front) => {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(-0.42)
      ctx.strokeStyle = ringColor
      ctx.lineWidth = Math.max(1.5, r * 0.15)
      ctx.beginPath()
      ctx.ellipse(0, 0, r * 2.05, r * 0.55, 0, front ? 0 : Math.PI, front ? Math.PI : TAU)
      ctx.stroke()
      ctx.restore()
    }
    if (n.ringed) ring(false)
    ctx.shadowColor = n.you ? 'rgba(255,90,54,0.95)' : `hsla(${n.hue},90%,60%,${0.25 + 0.45 * n.close})`
    ctx.shadowBlur = n.you ? 34 : 6 + r * 0.9
    const body = ctx.createRadialGradient(lx, ly, r * 0.06, x, y, r * 1.08)
    body.addColorStop(0, c0)
    body.addColorStop(0.5, c1)
    body.addColorStop(1, c2)
    ctx.fillStyle = body
    ctx.beginPath()
    ctx.arc(x, y, r, 0, TAU)
    ctx.fill()
    ctx.shadowBlur = 0
    if (r > 8) {
      ctx.save()
      ctx.beginPath()
      ctx.arc(x, y, r, 0, TAU)
      ctx.clip()
      ctx.globalAlpha *= 0.16
      ctx.fillStyle = n.you ? '#fff1d6' : `hsl(${(n.hue + 30) % 360} 85% 88%)`
      for (let i = -2; i <= 2; i++) ctx.fillRect(x - r, y + i * r * 0.36 + Math.sin(n.seed + i * 2.1) * r * 0.07, r * 2, r * (0.08 + 0.05 * ((i + 5) % 2)))
      ctx.restore()
    }
    // The brand's own icon on a white disc, once it has loaded and turned out to be real.
    if (n.icon?.ok && r >= 9) {
      const d = r * 0.66
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.arc(x, y, d, 0, TAU)
      ctx.fill()
      ctx.save()
      ctx.beginPath()
      ctx.arc(x, y, d, 0, TAU)
      ctx.clip()
      const s = d * 1.3
      ctx.drawImage(n.icon.img, x - s / 2, y - s / 2, s, s)
      ctx.restore()
    }
    if (n.ringed) ring(true)
  }

  requestAnimationFrame(frame)
  return { update, unpick: () => (picked = null) }
}
