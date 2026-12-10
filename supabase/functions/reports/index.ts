// The Monday report. Supabase Cron posts here (through pg_net) an hour after the weekly re-checks start; this reads
// every founder's tracked startups and their latest two checks from Postgres, gets the founder's address from Auth,
// and sends one email each through Resend.
//
//   POST /reports                     send this week's reports         (Authorization: Bearer REPORTS_SECRET)
//   POST /reports {"dry": true}       render them, send nothing        (same auth; returns the emails)
//   GET  /reports/unsubscribe?t=…     one-click opt-out from any report (no sign-in; the token is the key)
//   POST /reports/unsubscribe?t=…     the same, for mail clients' List-Unsubscribe-Post
//
// Secrets (supabase secrets set): REPORTS_SECRET, SITE_URL, RESEND_API_KEY, REPORT_FROM. Without RESEND_API_KEY or
// REPORT_FROM it renders but does not send. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.

import { createClient } from 'npm:@supabase/supabase-js@2.120.0'

const env = (k: string) => Deno.env.get(k) ?? ''
const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })

type History = { domain: string; id: string; company: string | null; recommended: number | null; answered: number | null; rank: number | null; leader: string | null; created_at: string }
type Action = { title: string; detail: string; target?: string }

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const monday = (d = new Date()) => {
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  m.setUTCDate(m.getUTCDate() - ((m.getUTCDay() + 6) % 7))
  return m.toISOString().slice(0, 10)
}
const same = (a: string, b: string) => {
  if (!a || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}
const page = (title: string, body: string, status = 200) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><body style="font:16px/1.5 -apple-system,system-ui,sans-serif;max-width:520px;margin:80px auto;padding:0 20px;color:#1a1916"><h1 style="font-size:24px">${esc(title)}</h1><p>${body}</p></body>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8' } },
  )

// ── One founder's email ─────────────────────────────────────────────────────────────────────────────────────

type Line = { domain: string; now?: History; before?: History; move?: Action }

function render(lines: Line[], unsubscribeUrl: string) {
  const site = env('SITE_URL')
  const moved = lines.filter((l) => l.now && l.before && (l.now.recommended ?? 0) !== (l.before.recommended ?? 0)).length
  const subject =
    lines.length === 1 && lines[0]!.now
      ? `${lines[0]!.now.company || lines[0]!.domain}: named in ${lines[0]!.now.recommended ?? 0} of ${lines[0]!.now.answered ?? 0} AI answers this week`
      : `Your startups in Google's AI this week${moved ? `: ${moved} moved` : ''}`
  const rows = lines
    .map(({ domain, now, before, move }) => {
      if (!now) return `<tr><td style="padding:18px 0;border-top:1px solid #e6e4dd"><b>${esc(domain)}</b><br><span style="color:#6b6a66">No finished check yet. It runs every Monday.</span></td></tr>`
      const rec = now.recommended ?? 0
      const d = before ? rec - (before.recommended ?? 0) : null
      const trend =
        d === null ? 'First check.' : d > 0 ? `<b style="color:#1f8a4c">Up ${d}</b> since ${day(before!.created_at)}.` : d < 0 ? `<b style="color:#d63b18">Down ${-d}</b> since ${day(before!.created_at)}.` : `No change since ${day(before!.created_at)}.`
      const standing = now.rank ? `#${now.rank}` : 'Not named'
      const leader = now.leader ? ` · ${esc(now.leader)} ${now.rank === 1 ? 'is next' : 'leads'}` : ''
      const action = move ? `<p style="margin:10px 0 0;padding:12px 14px;background:#f1f0ea;border-radius:10px"><span style="font-size:12px;color:#6b6a66;text-transform:uppercase;letter-spacing:.06em">This week's move</span><br><b>${esc(move.title)}</b><br><span style="color:#4a4945">${esc(move.detail)}</span></p>` : ''
      return `<tr><td style="padding:18px 0;border-top:1px solid #e6e4dd">
        <a href="${esc(site)}/s/${esc(now.id)}" style="color:#1a1916;font-size:18px;font-weight:700;text-decoration:none">${esc(now.company || domain)}</a>
        <span style="color:#9a9890"> ${esc(domain)}</span>
        <p style="margin:6px 0 0;font-size:16px">Named in <b style="color:#ff5a36">${rec} of ${now.answered ?? 0}</b> answers · ${standing}${leader}</p>
        <p style="margin:2px 0 0;color:#6b6a66">${trend}</p>${action}
        <p style="margin:10px 0 0"><a href="${esc(site)}/s/${esc(now.id)}" style="color:#d63b18">See the full check →</a></p>
      </td></tr>`
    })
    .join('')
  const html = `<!doctype html><html><body style="margin:0;background:#f7f6f2"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:18px;padding:28px;font:15px/1.5 -apple-system,system-ui,'Segoe UI',sans-serif;color:#1a1916">
      <tr><td><p style="margin:0;font-weight:800;font-size:15px">Shortlisted</p>
      <h1 style="margin:14px 0 4px;font-size:24px;letter-spacing:-.02em">Does Google's AI recommend you this week?</h1>
      <p style="margin:0 0 8px;color:#6b6a66">We asked Google your buyers' questions again on Monday.</p></td></tr>
      ${rows}
      <tr><td style="padding-top:22px;border-top:1px solid #e6e4dd;color:#9a9890;font-size:12.5px">
        You get this because you track these startups on <a href="${esc(site)}" style="color:#9a9890">Shortlisted</a>. Google's AI answers are provided by <a href="https://webfetch.run" style="color:#9a9890">webfetch.run</a>.
        <a href="${esc(unsubscribeUrl)}" style="color:#9a9890">Stop these emails</a>.
      </td></tr>
    </table></td></tr></table></body></html>`
  const text = [
    "Does Google's AI recommend you this week?",
    '',
    ...lines.map(({ domain, now, move }) =>
      now ? `${now.company || domain}: named in ${now.recommended ?? 0} of ${now.answered ?? 0} answers${now.rank ? `, #${now.rank}` : ''}.${move ? ` This week's move: ${move.title}.` : ''} ${site}/s/${now.id}` : `${domain}: no finished check yet.`,
    ),
    '',
    `Stop these emails: ${unsubscribeUrl}`,
  ].join('\n')
  return { subject, html, text }
}

// ── Everyone's reports ──────────────────────────────────────────────────────────────────────────────────────

async function send(dry: boolean) {
  const week = monday()
  const { data: tracked, error } = await db.from('tracked').select('user_id,domain,unsubscribe_token').eq('weekly_email', true)
  if (error) throw error
  if (!tracked?.length) return { week, users: 0, sent: 0 }

  const domains = [...new Set(tracked.map((t) => t.domain))]
  const { data: hist } = await db.from('domain_history').select('domain,id,company,recommended,answered,rank,leader,created_at').in('domain', domains).order('created_at', { ascending: false })
  const byDomain = new Map<string, History[]>()
  for (const h of (hist ?? []) as History[]) byDomain.set(h.domain, [...(byDomain.get(h.domain) ?? []), h])
  const latestIds = [...byDomain.values()].map((h) => h[0]!.id)
  const { data: advice } = latestIds.length ? await db.from('sessions').select('id,advice').in('id', latestIds) : { data: [] }
  const firstMove = new Map((advice ?? []).map((a: { id: string; advice: { actions?: Action[] } | null }) => [a.id, a.advice?.actions?.[0]]))

  const { data: done } = await db.from('report_runs').select('user_id').eq('week', week).eq('status', 'sent')
  const already = new Set((done ?? []).map((r) => r.user_id))

  const users = new Map<string, { domains: string[]; token: string }>()
  for (const t of tracked) {
    const u = users.get(t.user_id) ?? { domains: [], token: t.unsubscribe_token }
    u.domains.push(t.domain)
    users.set(t.user_id, u)
  }

  const canSend = !!env('RESEND_API_KEY') && !!env('REPORT_FROM')
  const fnBase = `${env('SUPABASE_URL')}/functions/v1/reports`
  const out: unknown[] = []
  let sent = 0
  for (const [userId, u] of users) {
    if (!dry && already.has(userId)) continue
    const { data: who } = await db.auth.admin.getUserById(userId)
    const email = who?.user?.email
    if (!email) continue
    const lines: Line[] = u.domains.map((domain) => {
      const h = byDomain.get(domain) ?? []
      return { domain, now: h[0], before: h[1], move: h[0] ? firstMove.get(h[0].id) : undefined }
    })
    const unsubscribeUrl = `${fnBase}/unsubscribe?t=${u.token}`
    const mail = render(lines, unsubscribeUrl)
    if (dry || !canSend) {
      out.push({ to: email.replace(/^(.).*(@.*)$/, '$1…$2'), subject: mail.subject, html: dry ? mail.html : undefined })
      if (!dry) await db.from('report_runs').insert({ user_id: userId, week, domains: u.domains, status: 'skipped', error: 'RESEND_API_KEY / REPORT_FROM not set' })
      continue
    }
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env('RESEND_API_KEY')}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: env('REPORT_FROM'),
        to: [email],
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      }),
    })
    const ok = res.ok
    if (ok) sent++
    await db.from('report_runs').insert({ user_id: userId, week, domains: u.domains, status: ok ? 'sent' : 'failed', error: ok ? null : (await res.text()).slice(0, 300) })
  }
  return { week, users: users.size, sent, sending: canSend, ...(out.length ? { rendered: out } : {}) }
}

async function unsubscribe(token: string) {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return page('That link is not valid', 'It may have been cut off. Sign in on Shortlisted to change your emails.', 400)
  const { data: row } = await db.from('tracked').select('user_id').eq('unsubscribe_token', token).maybeSingle()
  if (!row) return page('That link is not valid', 'Sign in on Shortlisted to change your emails.', 404)
  await db.from('tracked').update({ weekly_email: false }).eq('user_id', row.user_id)
  return page('You’re unsubscribed', `No more Monday reports. Your startups are still tracked: <a href="${esc(env('SITE_URL'))}">turn the emails back on</a> any time.`)
}

Deno.serve(async (req) => {
  const url = new URL(req.url)
  if (url.pathname.endsWith('/unsubscribe')) return unsubscribe(url.searchParams.get('t') ?? '')
  if (req.method !== 'POST') return new Response('not found', { status: 404 })
  if (!same(req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '', env('REPORTS_SECRET'))) return Response.json({ error: 'unauthorized' }, { status: 401 })
  const body = (await req.json().catch(() => ({}))) as { dry?: boolean }
  try {
    return Response.json(await send(!!body.dry))
  } catch (e) {
    console.error(e)
    return Response.json({ error: String(e) }, { status: 500 })
  }
})
