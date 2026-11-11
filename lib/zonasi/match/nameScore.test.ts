import { describe, it, expect } from 'vitest'
import { canonicalToken, nameTokens } from './nameScore'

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
