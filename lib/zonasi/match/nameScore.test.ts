import { describe, it, expect } from 'vitest'
import { buildIdf, weightOf, isDistinctive, DISTINCTIVE_SHARE, canonicalToken, nameTokens } from './nameScore'

describe('canonicalToken', () => {
  it('folds the measured spellings of aluminium onto one token', () => {
    // Corpus counts over 3014 names: ALUMINIUM 882, ALUMUNIUM 279, ALMUNIUM 44.
    // Left apart, a shop spelled one way never matches the same shop spelled
    // the other, which is the single most common name difference in this data.
    for (const v of ['ALUMUNIUM', 'ALMUNIUM', 'ALMANIUM', 'ALUMINUM']) {
      expect(canonicalToken(v)).toBe('ALUMINIUM')
    }
  })

  it('leaves KACA and GLASS alone', () => {
    // Different words. Folding them together would make every name in a
    // glass-trade corpus more alike, which is the opposite of the point.
    expect(canonicalToken('KACA')).toBe('KACA')
    expect(canonicalToken('GLASS')).toBe('GLASS')
  })

  it('passes through a token it has never heard of', () => {
    expect(canonicalToken('RUKUN')).toBe('RUKUN')
  })
})

describe('nameTokens', () => {
  it('upper-cases, strips punctuation and drops legal forms', () => {
    expect(nameTokens('CV. Natuna Glass')).toEqual(['NATUNA', 'GLASS'])
    expect(nameTokens('PD ANDI JAYA ALUMINIUM')).toEqual(['ANDI', 'JAYA', 'ALUMINIUM'])
  })

  it('canonicalises variants while tokenising', () => {
    expect(nameTokens('Toko Kaca & Alumunium')).toEqual(['TOKO', 'KACA', 'ALUMINIUM'])
  })

  it('is idempotent on an already normalised name', () => {
    // Production passes `name_norm`, which normalizeCompanyName has already
    // been over. Raw `name` is passed by the dedupe CLI. Both must work.
    expect(nameTokens(nameTokens('CV. Natuna Glass').join(' ')))
      .toEqual(['NATUNA', 'GLASS'])
  })

  it('keeps a legal form that is only part of a word', () => {
    expect(nameTokens('PTIK JAYA')).toEqual(['PTIK', 'JAYA'])
  })

  it('returns an empty array for empty input', () => {
    expect(nameTokens('')).toEqual([])
    expect(nameTokens('   ')).toEqual([])
  })
})

/**
 * Shaped like the real corpus: KACA is in 58.5% of 3014 names, TOKO 33.2%,
 * ALUMINIUM 29.3%, and the median name is three tokens. A distinctive word
 * like RUKUN appears once or twice.
 */
function corpus(): string[] {
  const names: string[] = []
  for (let i = 0; i < 100; i++) {
    names.push(i < 59 ? `TOKO KACA SHOP${i}` : `GUDANG SHOP${i}`)
  }
  names.push('TOKO KACA RUKUN')
  return names
}

describe('buildIdf', () => {
  it('weights a word in most names far below a word in one', () => {
    const idf = buildIdf(corpus())
    expect(weightOf(idf, 'KACA')).toBeLessThan(weightOf(idf, 'RUKUN'))
  })

  it('calls a frequent word generic and a rare word distinctive', () => {
    const idf = buildIdf(corpus())
    expect(isDistinctive(idf, 'KACA')).toBe(false)
    expect(isDistinctive(idf, 'TOKO')).toBe(false)
    expect(isDistinctive(idf, 'RUKUN')).toBe(true)
  })

  it('sets the distinctive floor from the share, independent of corpus size', () => {
    // ln(1/0.05) = ln 20. A token in exactly 5% of names sits on the floor
    // whether the corpus holds 100 names or 100000.
    expect(buildIdf(corpus()).distinctiveFloor)
      .toBeCloseTo(Math.log(1 / DISTINCTIVE_SHARE), 10)
    expect(buildIdf(['A B', 'C D']).distinctiveFloor)
      .toBeCloseTo(Math.log(1 / DISTINCTIVE_SHARE), 10)
  })

  it('counts a token once per name, not once per occurrence', () => {
    const idf = buildIdf(['KACA KACA KACA', 'GUDANG'])
    expect(weightOf(idf, 'KACA')).toBeCloseTo(Math.log(2 / 1), 10)
  })

  it('treats a token it never saw as maximally distinctive', () => {
    const idf = buildIdf(corpus())
    expect(isDistinctive(idf, 'NEVERSEEN')).toBe(true)
  })

  it('counts variants together, because tokenising canonicalises first', () => {
    const idf = buildIdf(['ALUMINIUM', 'ALUMUNIUM', 'GUDANG'])
    expect(weightOf(idf, 'ALUMINIUM')).toBeCloseTo(Math.log(3 / 2), 10)
  })

  it('survives an empty corpus without dividing by zero', () => {
    const idf = buildIdf([])
    expect(Number.isFinite(weightOf(idf, 'ANY'))).toBe(true)
  })
})
