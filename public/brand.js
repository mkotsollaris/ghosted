// Brand icons from a company's name. Google's favicon service needs a domain, and an AI answer gives only names, so
// the domain is a guess: your own domain if it's you, a cited domain whose name matches, or name.com. A guess that
// misses gets Google's 16-px default globe back, so anything smaller than asked for counts as "no icon" and the
// caller draws a letter instead.

const cache = new Map() // domain -> { img, ok: true|false|null }

export const faviconUrl = (domain) => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`

const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '')

export function domainFor(name, { you = false, profile = null, cited = [] } = {}) {
  if (you && profile?.domain) return profile.domain.replace(/^www\./, '')
  const k = squash(name.replace(/\b(inc|llc|ltd|corp|technologies|labs|software|hq)\b\.?/gi, ''))
  if (!k) return null
  for (const d of cited) {
    const root = squash(d.replace(/^www\./, '').split('.').slice(0, -1).join(''))
    if (root === k) return d.replace(/^www\./, '')
  }
  return `${k}.com`
}

// An <img> that resolves once loaded; ok says whether it was a real icon.
export function iconFor(domain) {
  if (!domain) return null
  let e = cache.get(domain)
  if (!e) {
    const img = new Image()
    e = { img, ok: null }
    img.onload = () => (e.ok = img.naturalWidth >= 32)
    img.onerror = () => (e.ok = false)
    img.src = faviconUrl(domain)
    cache.set(domain, e)
  }
  return e
}

// For HTML: an <img> that swaps itself for a letter avatar when the guess misses.
export function iconHtml(name, domain, cls = 'bi') {
  const letter = (String(name).trim()[0] || '?').toUpperCase()
  if (!domain) return `<span class="${cls} letter">${letter}</span>`
  return `<img class="${cls}" src="${faviconUrl(domain)}" alt="" loading="lazy" data-l="${letter}" onload="if(this.naturalWidth<32)this.replaceWith(Object.assign(document.createElement('span'),{className:'${cls} letter',textContent:this.dataset.l}))" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'${cls} letter',textContent:this.dataset.l}))">`
}
