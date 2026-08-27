import { describe, it, expect } from 'vitest'
import {
  tokenSetScore, findMatch, metresBetween,
  AUTO_THRESHOLD, REVIEW_THRESHOLD,
} from './link'
import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'

const n = normalizeCompanyName

const JKT = 'dki-jakarta'
const JABAR = 'jawa-barat'
const JATIM = 'jawa-timur'

describe('tokenSetScore', () => {
  it('scores identical strings 1', () => {
    expect(tokenSetScore('KACA INDAH', 'KACA INDAH')).toBe(1)
  })

  it('ignores token order', () => {
    expect(tokenSetScore('KACA INDAH', 'INDAH KACA')).toBe(1)
  })

  it('scores disjoint strings 0', () => {
    expect(tokenSetScore('KACA INDAH', 'BAJA RINGAN')).toBe(0)
  })

  it('scores partial overlap between 0 and 1', () => {
    const s = tokenSetScore('KACA INDAH JAYA', 'KACA INDAH')
    expect(s).toBeGreaterThan(0)
    expect(s).toBeLessThan(1)
  })

  it('is symmetric', () => {
    expect(tokenSetScore('A B C', 'B C')).toBe(tokenSetScore('B C', 'A B C'))
  })

  it('handles empty input without dividing by zero', () => {
    expect(tokenSetScore('', '')).toBe(0)
    expect(tokenSetScore('KACA', '')).toBe(0)
  })
})

describe('findMatch', () => {
  const jakarta = { id: 1, nameNorm: n('PT ALAMKACA PRABAWA INDONESIA'), provinceCode: JKT }
  const bandung = { id: 2, nameNorm: n('CV KACA MAKMUR'), provinceCode: JABAR }
  const surabaya = { id: 3, nameNorm: n('CV KACA MAKMUR'), provinceCode: JATIM }

  it('auto-matches the real-world legal-form variation', () => {
    const r = findMatch(
      { nameNorm: n('Alamkaca Prabawa Indonesia, PT'), provinceCode: JKT },
      [jakarta, bandung],
    )
    expect(r).not.toBeNull()
    expect(r!.customerId).toBe(1)
    expect(r!.status).toBe('auto')
    expect(r!.score).toBeGreaterThanOrEqual(AUTO_THRESHOLD)
  })

  it('refuses to link across provinces even on an identical name', () => {
    // The single most important negative case: two unrelated CV KACA MAKMUR.
    const r = findMatch(
      { nameNorm: n('CV KACA MAKMUR'), provinceCode: JATIM },
      [bandung],
    )
    expect(r).toBeNull()
  })

  it('picks the same-province candidate when names tie', () => {
    const r = findMatch(
      { nameNorm: n('CV KACA MAKMUR'), provinceCode: JATIM },
      [bandung, surabaya],
    )
    expect(r!.customerId).toBe(3)
  })

  it('sends a middling score to review rather than auto', () => {
    const r = findMatch(
      { nameNorm: n('ALAMKACA PRABAWA'), provinceCode: JKT },
      [jakarta],
    )
    expect(r).not.toBeNull()
    expect(r!.status).toBe('review')
    expect(r!.score).toBeGreaterThanOrEqual(REVIEW_THRESHOLD)
    expect(r!.score).toBeLessThan(AUTO_THRESHOLD)
  })

  it('returns null below the review threshold', () => {
    const r = findMatch(
      { nameNorm: n('TOKO BESI SEJAHTERA'), provinceCode: JKT },
      [jakarta],
    )
    expect(r).toBeNull()
  })

  it('returns null for an empty candidate list', () => {
    expect(findMatch({ nameNorm: 'ANY', provinceCode: JKT }, [])).toBeNull()
  })

  it('returns the best of several same-province candidates', () => {
    const near = { id: 4, nameNorm: n('ALAMKACA PRABAWA INDO'), provinceCode: JKT }
    const r = findMatch(
      { nameNorm: n('PT ALAMKACA PRABAWA INDONESIA'), provinceCode: JKT },
      [near, jakarta],
    )
    expect(r!.customerId).toBe(1)
  })

  it('keeps thresholds ordered', () => {
    expect(REVIEW_THRESHOLD).toBeLessThan(AUTO_THRESHOLD)
  })
})

describe('same-site proximity', () => {
  const JKT = 'dki-jakarta'
  // The real pair the audit found: 0.17 on names, identical coordinates.
  const mgf = {
    id: 1, nameNorm: 'MULIAGLASS DIVISI SAFETY GLASS', provinceCode: JKT,
    lat: -6.30586, lng: 107.1373,
  }

  it('scores the real pair far below the review threshold on names alone', () => {
    expect(tokenSetScore('MULIAGLASS CONTAINER DIV', mgf.nameNorm))
      .toBeLessThan(REVIEW_THRESHOLD)
  })

  it('still surfaces it for review when the coordinates coincide', () => {
    const m = findMatch(
      { nameNorm: 'MULIAGLASS CONTAINER DIV', provinceCode: JKT, lat: -6.30586, lng: 107.1373 },
      [mgf],
    )
    expect(m?.status).toBe('review')
    expect(m?.customerId).toBe(1)
  })

  it('never auto-links on proximity alone — a human decides', () => {
    const m = findMatch(
      { nameNorm: 'SOMETHING ELSE ENTIRELY', provinceCode: JKT, lat: -6.30586, lng: 107.1373 },
      [mgf],
    )
    expect(m?.status).toBe('review')
    expect(m?.status).not.toBe('auto')
  })

  it('leaves a strong name match on auto', () => {
    const m = findMatch(
      { nameNorm: 'MULIAGLASS DIVISI SAFETY GLASS', provinceCode: JKT, lat: -6.30586, lng: 107.1373 },
      [mgf],
    )
    expect(m?.status).toBe('auto')
  })

  it('ignores a customer a few hundred metres away', () => {
    // ~500m north: a different business on a different plot.
    const m = findMatch(
      { nameNorm: 'MULIAGLASS CONTAINER DIV', provinceCode: JKT, lat: -6.30136, lng: 107.1373 },
      [mgf],
    )
    expect(m).toBeNull()
  })

  it('prefers the co-located customer over a better-named distant one', () => {
    const distant = {
      id: 2, nameNorm: 'MULIAGLASS CONTAINER DIVISION', provinceCode: JKT,
      lat: -6.9, lng: 107.6,
    }
    const m = findMatch(
      { nameNorm: 'MULIAGLASS CONTAINER DIV', provinceCode: JKT, lat: -6.30586, lng: 107.1373 },
      [distant, mgf],
    )
    expect(m?.customerId).toBe(mgf.id)
  })

  it('behaves exactly as before when coordinates are absent', () => {
    const m = findMatch(
      { nameNorm: 'MULIAGLASS CONTAINER DIV', provinceCode: JKT },
      [{ id: 1, nameNorm: mgf.nameNorm, provinceCode: JKT }],
    )
    expect(m).toBeNull()
  })

  it('never crosses a province boundary, however close the points', () => {
    const m = findMatch(
      { nameNorm: 'MULIAGLASS CONTAINER DIV', provinceCode: 'jawa-barat', lat: -6.30586, lng: 107.1373 },
      [mgf],
    )
    expect(m).toBeNull()
  })
})

describe('metresBetween', () => {
  it('returns zero for identical points', () => {
    expect(metresBetween(-6.2, 106.8, -6.2, 106.8)).toBe(0)
  })

  it('measures a known short distance', () => {
    // 0.001 degrees of latitude is about 111 metres.
    expect(metresBetween(-6.2, 106.8, -6.201, 106.8)).toBeCloseTo(110.6, 0)
  })

  it('is symmetric enough at this scale', () => {
    const a = metresBetween(-6.2, 106.8, -6.21, 106.81)
    const b = metresBetween(-6.21, 106.81, -6.2, 106.8)
    expect(Math.abs(a - b)).toBeLessThan(1)
  })
})
