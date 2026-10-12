import { describe, it, expect } from 'vitest'
import { buildBrief } from './brief'
import { makeMarker, makePayload } from './fixtures'

const payload = makePayload({
  markers: [
    // Jambi: prospects only — the whitespace case.
    ...Array.from({ length: 3 }, (_, i) =>
      makeMarker({ id: `p:j${i}`, provinceCode: 'jambi', kind: 'prospect' }),
    ),
    // Bali: one of each.
    makeMarker({ id: 'p:b1', provinceCode: 'bali', kind: 'prospect' }),
    makeMarker({ id: 'c:b1', provinceCode: 'bali', kind: 'customer' }),
    // Located nowhere: must not be counted at all.
    makeMarker({ id: 'p:x', provinceCode: 'bali', located: 'none' }),
  ],
  lastRun: {
    id: 1,
    startedAt: '2026-09-09T09:00:00.000Z',
    finishedAt: '2026-09-09T09:30:00.000Z',
    requestsUsed: 10,
    placesFound: 5,
    status: 'ok',
    error: null,
  },
})

describe('buildBrief', () => {
  it('reports national totals from located markers only', () => {
    const brief = buildBrief(payload)
    expect(brief).toContain('4 prospek')
    expect(brief).toContain('1 Customer')
  })

  it('ranks provinces by prospects, most first', () => {
    const brief = buildBrief(payload)
    expect(brief.indexOf('Jambi')).toBeLessThan(brief.indexOf('Bali'))
  })

  it('flags a province with prospects and no customers', () => {
    const lines = buildBrief(payload).split('\n')
    const jambi = lines.find((l) => l.includes('Jambi'))
    const bali = lines.find((l) => l.includes('Bali'))
    expect(jambi).toContain('BELUM-DIGARAP')
    expect(bali).not.toContain('BELUM-DIGARAP')
  })

  it('names the MGF map, not the ceramics one', () => {
    const brief = buildBrief(payload)
    expect(brief).toContain('Peta Zonasi MGF')
    expect(brief).toContain('1 Customer MGF')
    expect(brief).not.toMatch(/MKR|keramik/i)
  })

  it('states the scrape timestamp', () => {
    expect(buildBrief(payload)).toContain('2026-09-09T09:30:00.000Z')
  })

  it('says so plainly when nothing has been scraped', () => {
    expect(buildBrief(makePayload())).toContain('belum pernah dipindai')
  })

  it('lists every province, including empty ones', () => {
    // childrenOf(null) is the full national set; an empty province is
    // information, not absence of data.
    const lines = buildBrief(payload).split('\n').filter((l) => l.includes('|'))
    // 38 provinces + 1 column-header line = 39 lines containing pipes
    expect(lines.length).toBe(39)
  })
})
