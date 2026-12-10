import { describe, expect, test } from 'bun:test'
import { brandKey, cleanBrand, evidenceFor, fallbackAdvice, inText, cleanQuestions, companyName, domainRoot, foldVariants, followUps, mentionsYou, normalizeUrl, report, type Search } from './logic'

const you = { company: 'Shoebox', domain: 'getshoebox.com' }
const s = (id: string, brands: string[], text: string, citations: { url: string; domain: string }[] = [], over: Partial<Search> = {}): Search => ({
  id,
  query: id,
  country: 'US',
  round: 1,
  status: 'done',
  answer: { present: true, text, citations, brands },
  ...over,
})

describe('names', () => {
  test('one brand however it is written', () => {
    expect(brandKey('Ramp')).toBe('ramp')
    expect(brandKey('Ramp Inc.')).toBe('ramp')
    expect(brandKey('ramp.com')).toBe('ramp')
    expect(brandKey('Expensify’s')).toBe('expensify')
    expect(domainRoot('app.getshoebox.com')).toBe('getshoebox')
  })

  test('you are found by name or by domain, as a whole word', () => {
    expect(mentionsYou({ text: 'Try Shoebox for receipts.', brands: [] }, you)).toBe(true)
    expect(mentionsYou({ text: 'See getshoebox.com', brands: [] }, you)).toBe(true)
    expect(mentionsYou({ text: 'A shoeboxes-full of receipts', brands: [] }, you)).toBe(false)
    expect(mentionsYou({ text: '', brands: ['Shoebox Inc'] }, you)).toBe(true)
  })
})

describe('the report', () => {
  const searches: Search[] = [
    s('a', ['Ramp', 'Brex', 'Expensify'], 'Ramp, Brex and Expensify lead.', [{ url: 'https://g2.com/best', domain: 'g2.com' }, { url: 'https://reddit.com/r/x', domain: 'reddit.com' }]),
    s('b', ['Ramp', 'Brex'], 'Ramp or Brex.', [{ url: 'https://g2.com/best', domain: 'g2.com' }]),
    s('c', ['Ramp', 'Shoebox'], 'Ramp, and newcomer Shoebox.', [{ url: 'https://techcrunch.com/s', domain: 'techcrunch.com' }]),
    s('d', [], '', [], { answer: { present: false, text: '', citations: [], brands: [] } }),
    s('e', [], '', [], { status: 'blocked', answer: undefined }),
    s('f', [], '', [], { status: 'running', answer: undefined }),
  ]
  const r = report(searches, you)

  test('the verdict counts answers, not searches, and finds your rank', () => {
    expect(r.searched).toBe(5) // running is not yet searched
    expect(r.answered).toBe(3) // no AI answer and blocked do not count
    expect(r.recommended).toBe(1)
    expect(r.brands.map((b) => [b.name, b.mentions])).toEqual([['Ramp', 3], ['Brex', 2], ['Expensify', 1], ['Shoebox', 1]])
    expect(r.rank).toBe(4)
  })

  test('the map links brands named in the same answer, weighted by how often', () => {
    expect(r.edges[0]).toEqual({ a: 'brex', b: 'ramp', weight: 2 })
    expect(r.edges.some((e) => e.a === 'ramp' && e.b === 'shoebox')).toBe(true)
  })

  test('the gap is the pages cited where competitors were recommended and you were not', () => {
    expect(r.gap.map((g) => [g.url, g.count])).toEqual([['https://g2.com/best', 2], ['https://reddit.com/r/x', 1]])
    expect(r.gap[0]!.competitors).toEqual(['Ramp', 'Brex', 'Expensify'])
    expect(r.gap.some((g) => g.domain === 'techcrunch.com')).toBe(false) // you were named there
    expect(r.sources[0]).toEqual({ domain: 'g2.com', count: 2 })
  })

  test('never named: no rank, and the gap is everything cited', () => {
    const none = report(searches.slice(0, 2), you)
    expect(none.rank).toBeNull()
    expect(none.recommended).toBe(0)
  })

  test('going deeper interrogates the two leaders', () => {
    expect(followUps(r)).toEqual(['Ramp alternatives', 'Ramp vs Brex', 'Brex alternatives'])
  })
})

describe('inputs', () => {
  test('questions are cleaned and never name you', () => {
    expect(cleanQuestions(['1. best expense app for small teams?', 'Shoebox reviews', 'best expense app for small teams', '"receipt scanner Canada"', 'x'], you)).toEqual([
      'best expense app for small teams',
      'receipt scanner Canada',
    ])
  })

  test('a typed address becomes a URL; private addresses are refused', () => {
    expect(normalizeUrl('ramp.com')?.toString()).toBe('https://ramp.com/')
    expect(normalizeUrl('https://x.io/a#b')?.toString()).toBe('https://x.io/a')
    expect(normalizeUrl('localhost:3000')).toBeNull()
    expect(normalizeUrl('http://10.0.0.1')).toBeNull()
    expect(normalizeUrl('nope')).toBeNull()
  })
})

describe('cleaning what the model returns', () => {
  test('a leaked sentence is not a brand', () => {
    expect(cleanBrand(', so only Workday is extracted here')).toBeNull()
    expect(cleanBrand('https://ramp.com')).toBeNull()
    expect(cleanBrand(' Zoho Expense. ')).toBe('Zoho Expense')
  })
  test('product lines fold into the company when the company is named too', () => {
    const f = foldVariants(['bill', 'bill spend expense', 'bill divvy', 'quickbooks online', 'quickbooks', 'zoho expense'])
    expect(f.get('bill divvy')).toBe('bill')
    expect(f.get('quickbooks online')).toBe('quickbooks')
    expect(f.get('zoho expense')).toBe('zoho expense')
  })
  test('the report counts a company once across its product lines', () => {
    const r = report([s('a', ['BILL', 'BILL Divvy', 'Brex'], 'Try BILL, BILL Divvy or Brex.'), s('b', ['BILL Spend & Expense', ', so only X is extracted'], 'BILL Spend & Expense is popular.')], { company: 'Ramp', domain: 'ramp.com' })
    expect(r.brands.map((b) => [b.name, b.mentions])).toEqual([['BILL', 2], ['Brex', 1]])
  })
  test('a company name copied from the prompt falls back to the title', () => {
    expect(companyName('Website: https://ramp.com/', 'Spend Management, Corporate Cards | Ramp', 'ramp.com')).toBe('Ramp')
    expect(companyName('', 'Home', 'linear.app')).toBe('Linear')
    expect(companyName('Wealthsimple', 'x', 'wealthsimple.com')).toBe('Wealthsimple')
  })
})

test('review sites and stray quotes are not competitors', () => {
  expect(cleanBrand('Ratehub.ca')).toBeNull()
  expect(cleanBrand('NerdWallet Canada')).toBeNull()
  expect(cleanBrand('TFSA')).toBeNull()
  expect(cleanBrand('Wealthsimple”')).toBe('Wealthsimple')
})

test('the domain outranks a misread name', () => {
  expect(companyName('Liner', 'Linear – The product development system', 'linear.app')).toBe('Linear')
  expect(companyName('Ramp', 'Corporate cards', 'getramp.com')).toBe('Ramp')
  expect(companyName('Liner', 'Plan and build', 'linear.app')).toBe('Linear')
})

test('a brand keeps its proper capitals', () => {
  const r = report([s('a', ['github', 'Jira'], 'github and Jira'), s('b', ['GitHub', 'No', 'Gartner Peer Insights'], 'GitHub. No. Gartner Peer Insights says')], { company: 'Linear', domain: 'linear.app' })
  expect(r.brands.map((b) => b.name)).toEqual(['GitHub', 'Jira'])
})

describe('only what Google actually said', () => {
  test('a misspelled or invented brand is dropped', () => {
    expect(inText('Semitrush', 'Semrush and Ahrefs lead.')).toBe(false)
    expect(inText('Fidelity Investments', 'Fidelity is a good pick.')).toBe(true)
    const r = report([s('a', ['Semrush', 'Semitrush', 'Coogle Ads'], 'Semrush and Google Ads.')], { company: 'kwrds', domain: 'kwrds.ai' })
    expect(r.brands.map((b) => b.name)).toEqual(['Semrush'])
  })
})

describe('the plan', () => {
  const profile = { company: 'kwrds.ai', domain: 'kwrds.ai', oneLiner: '', category: 'SEO tool', questions: ['q'] }
  const searches = [
    s('a', ['Semrush', 'Ahrefs'], 'Semrush and Ahrefs are the best.', [{ url: 'https://zapier.com/best', domain: 'zapier.com' }]),
    s('b', ['Semrush'], 'Semrush.', [{ url: 'https://kwrds.ai/blog', domain: 'kwrds.ai' }]),
  ]
  test('evidence carries the numbers the advice may cite', () => {
    const r = report(searches, profile)
    const e = evidenceFor(searches, profile, r)
    expect(e.you).toEqual({ recommendedIn: 0, answers: 2, rank: null, companiesNamed: 2, answersCitingYourSite: 1 })
    expect(e.leaders[0]).toEqual({ name: 'Semrush', namedIn: 2 })
    expect(e.pagesThatPickedCompetitors[0]!.site).toBe('zapier.com')
  })
  test('without a model the plan still says why and what to do', () => {
    const a = fallbackAdvice(report(searches, profile), profile)
    expect(a.why[0]!.title).toContain('never names you')
    expect(a.actions.some((x) => x.target === 'https://zapier.com/best')).toBe(true)
    expect(a.actions.some((x) => x.title.includes('Semrush alternatives'))).toBe(true)
  })
})

test('a platform is not folded into its products', () => {
  const f = foldVariants(['google', 'google keyword planner', 'google ads', 'bill', 'bill divvy'])
  expect(f.get('google keyword planner')).toBe('google keyword planner')
  expect(f.get('bill divvy')).toBe('bill')
})
