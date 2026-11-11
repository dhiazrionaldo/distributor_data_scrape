import { describe, it, expect } from 'vitest'
import { buildIdf, weightOf, isDistinctive, DISTINCTIVE_SHARE, canonicalToken, nameTokens, nameScore, levenshtein, addressScore, addressTokens } from './nameScore'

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

/**
 * The corpus for these assertions is the real shape of the data: a name is
 * mostly boilerplate, and the identity is one or two rare words.
 */
function tradeCorpus(): string[] {
  const names = [
    'TOKO ALUMINIUM RUKUN 59', 'Toko Kaca & Alumunium *Rukun 59*',
    'Toko aluminium dan kaca', 'Toko Kaca Permata dan Alumunium',
    'ADI JAYA ALUMINIUM', 'PD ANDI JAYA ALUMINIUM',
    'CV. NATUNA GLASS', 'Natuna Glass',
    'Sumber Kaca Toko', 'TOKO BESI SUMBER BARU',
    'Garuda Mandiri Kaca', 'GARUDA DEPOK',
  ]
  // Pad with boilerplate so TOKO, KACA, ALUMINIUM, DAN and JAYA are generic,
  // in the proportions the real 3014-name corpus has them: KACA 58.5%,
  // TOKO 33.2%, ALUMINIUM 29.3%, JAYA 13.3%, DAN 11.2%.
  //
  // DAN belongs in the padding and the reason is worth knowing. Left out, it
  // appears in two fixture names, counts as distinctive, and earns a full
  // weight — which lifts the 11.7 km pair below to 0.475 and breaks the
  // assertion that it must be rejected. A fixture corpus that makes a
  // conjunction rare is not a model of this data.
  for (let i = 0; i < 120; i++) names.push(`TOKO KACA ALUMINIUM DAN JAYA FILL${i}`)
  return names
}

describe('levenshtein', () => {
  it('counts one insertion', () => {
    expect(levenshtein('ADI', 'ANDI')).toBe(1)
  })

  it('is zero for identical strings and handles empties', () => {
    expect(levenshtein('KACA', 'KACA')).toBe(0)
    expect(levenshtein('', 'KACA')).toBe(4)
    expect(levenshtein('KACA', '')).toBe(4)
  })
})

describe('nameScore', () => {
  const idf = buildIdf(tradeCorpus())

  it('scores an identical name 1', () => {
    expect(nameScore('TOKO KACA RUKUN', 'TOKO KACA RUKUN', idf)).toBe(1)
  })

  it('ignores word order', () => {
    expect(nameScore('RUKUN KACA', 'KACA RUKUN', idf)).toBe(1)
  })

  it('is symmetric whichever way the pair is passed', () => {
    const a = 'Toko Kaca & Alumunium *Rukun 59*'
    const b = 'TOKO ALUMINIUM RUKUN 59'
    expect(nameScore(a, b, idf)).toBe(nameScore(b, a, idf))
  })

  it('is symmetric when both sides have the same number of tokens', () => {
    // The tie case. Both names have two tokens, so the old code drove the
    // alignment from whichever name came first. ADAD is one edit from both
    // ADAC and ADACD. Driven from the second name it takes ADACD (0.8); driven
    // from the first, ADAC claims ADAD (0.75) and ADACD goes unmatched. All
    // four tokens are unseen in the corpus, so all are distinctive.
    const a = 'ADAC ADACD'
    const b = 'ABABB ADAD'
    expect(nameScore(a, b, idf)).toBe(nameScore(b, a, idf))
  })

  it('rescues a pair that differs only in a legal form and casing', () => {
    // Measured duplicate: MT250036 / MT260134, same kecamatan, 3 m apart.
    expect(nameScore('CV. NATUNA GLASS', 'Natuna Glass', idf)).toBe(1)
  })

  it('rescues a one-letter difference in a distinctive word', () => {
    // ADI vs ANDI: one insertion in a 4-character distinctive token.
    expect(nameScore('ADI JAYA ALUMINIUM', 'PD ANDI JAYA ALUMINIUM', idf))
      .toBeGreaterThan(0.45)
  })

  it('rescues the pair the 120 m gate missed', () => {
    // Measured: 283 m apart, old Jaccard 0.50, below the 0.55 review floor,
    // so no row was written at all and nobody ever saw it.
    expect(nameScore('Toko Kaca & Alumunium *Rukun 59*', 'TOKO ALUMINIUM RUKUN 59', idf))
      .toBeGreaterThan(0.9)
  })

  it('rejects two unrelated shops that share only boilerplate', () => {
    // Measured 11.7 km apart. Plain character-level fuzziness without IDF
    // scored this 0.76 and would have linked them.
    expect(nameScore('Toko aluminium dan kaca', 'Toko Kaca Permata dan Alumunium', idf))
      .toBeLessThan(0.45)
  })

  it('rejects a hardware shop that shares one distinctive word', () => {
    expect(nameScore('Sumber Kaca Toko', 'TOKO BESI SUMBER BARU', idf))
      .toBeLessThan(0.45)
  })

  it('rejects a pair sharing one distinctive word and nothing else', () => {
    expect(nameScore('Garuda Mandiri Kaca', 'GARUDA DEPOK', idf))
      .toBeLessThan(0.45)
  })

  it('does not fuzzy-match generic words', () => {
    // KACA and RAYA are one edit apart. Both are boilerplate, and matching
    // them is exactly what produced the 11 km false positives.
    const score = nameScore('TOKO KACA', 'TOKO RAYA', buildIdf(
      Array.from({ length: 50 }, (_, i) => `TOKO KACA RAYA FILL${i}`),
    ))
    expect(score).toBeLessThan(0.45)
  })

  it('returns 0 when either side has no tokens', () => {
    expect(nameScore('', 'TOKO KACA RUKUN', idf)).toBe(0)
    expect(nameScore('TOKO KACA RUKUN', '', idf)).toBe(0)
    expect(nameScore('PT CV', 'TOKO KACA RUKUN', idf)).toBe(0)
  })
})

describe('addressTokens', () => {
  it('drops street boilerplate and house numbers', () => {
    expect(addressTokens('JL. JOGLO RAYA NO.22 RT.8 RW.4')).toEqual(['JOGLO'])
  })

  it('keeps a postal code, which is four digits or more', () => {
    expect(addressTokens('Banten 15146')).toEqual(['BANTEN', '15146'])
  })

  it('de-duplicates repeated tokens', () => {
    expect(addressTokens('JAKARTA JAKARTA BARAT')).toEqual(['JAKARTA', 'BARAT'])
  })

  it('returns nothing for empty, null and undefined', () => {
    expect(addressTokens('')).toEqual([])
    expect(addressTokens(null)).toEqual([])
    expect(addressTokens(undefined)).toEqual([])
  })
})

describe('addressScore', () => {
  it('scores a short address fully contained in a verbose one as 1', () => {
    // The decisive measured case, MATAHARI ANUGERAH SEJATI 1100272/1102700:
    // the ERP row is a complete subset of the visit row. Jaccard gives 0.33
    // and would have sent a certain duplicate to the confirm queue; this is
    // the whole reason the measure is containment.
    const erp = 'JALAN RAYA PONOROGO KM 6 KERTOSARI'
    const visit = 'JL RAYA PONOROGO KM 6 RT.003 RW.001 KEL.KERTOSARI KEC.GEGER MADIUN, JAWA TIMUR'
    expect(addressScore(erp, visit)).toBe(1)
  })

  it('is symmetric', () => {
    const a = 'JALAN RAYA PONOROGO KM 6 KERTOSARI'
    const b = 'JL RAYA PONOROGO KM 6 KEL.KERTOSARI KEC.GEGER MADIUN'
    expect(addressScore(a, b)).toBe(addressScore(b, a))
  })

  it('scores two addresses on different streets 0', () => {
    // GARUDA KACA BINTARO MT250164/MT260086 — 184 m apart, identical names,
    // and the only evidence that they may be two different shops.
    expect(addressScore('JL. JOMBANG RAYA NO. 55', 'Jl. Arya Kemuning No.7, RT.003/RW.003, Periuk'))
      .toBe(0)
  })

  it('scores the measured boundary pair at exactly 0.5', () => {
    // BINTANG MAS MT250062/MT250354. [JATINEGARA TIMUR] against
    // [JAN JATI NEGARA TIMUR] shares only TIMUR, one of two tokens on the
    // shorter side. Pinned so that adding TIMUR to the stop words — which
    // would drop this pair out of the auto class — is a visible decision.
    expect(addressScore('JL. JATINEGARA TIMUR NO. 29 RT.8 RW.4', 'Jan jati negara timur'))
      .toBe(0.5)
  })

  it('answers null, not 0, when either side has no address', () => {
    // "I do not know" and "not similar" lead to different classifications.
    expect(addressScore(null, 'JL. JOGLO RAYA NO.22')).toBeNull()
    expect(addressScore('JL. JOGLO RAYA NO.22', '')).toBeNull()
    expect(addressScore(null, null)).toBeNull()
    expect(addressScore('JL. NO. 22', 'RT.8 RW.4')).toBeNull()
  })
})
