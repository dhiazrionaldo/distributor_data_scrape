import { describe, it, expect } from 'vitest'
import { buildIdf } from './nameScore'
import {
  canonicalNameKey, chooseWinner, filledFieldCount, findDuplicates,
} from './duplicates'
import type { CustomerRow } from '@/lib/zonasi/db/repository'

const KEC = '3174031'

function customer(over: Partial<CustomerRow> & { code: string; name: string }): CustomerRow {
  return {
    id: Number(String(over.code).replace(/\D/g, '')) || 1,
    title: null,
    nameNorm: over.nameNorm ?? over.name.toUpperCase(),
    addr1: null, addr2: null, addr3: null,
    city: 'JAKARTA',
    provinceCode: 'dki-jakarta',
    postal: null, phone: null,
    lat: null, lng: null,
    geocodeStatus: 'approximate',
    kabCode: '3174', kecCode: KEC, located: 'exact',
    ...over,
  } as CustomerRow
}

/** Boilerplate-heavy, like the real corpus. */
function idf() {
  const names = ['TOKO KACA SINAR RIAN', 'MATAHARI ANUGERAH SEJATI', 'YAYAN GLASS',
    'GARUDA KACA BINTARO', 'ANUGRAH JAYA', 'CV. NATUNA GLASS', 'BINTANG MAS']
  // Same padding as nameScore.test.ts, including DAN — see the note there.
  for (let i = 0; i < 120; i++) names.push(`TOKO KACA ALUMINIUM DAN JAYA FILL${i}`)
  return buildIdf(names)
}

describe('canonicalNameKey', () => {
  it('ignores word order, casing, punctuation and legal form', () => {
    expect(canonicalNameKey('CV. Natuna Glass')).toBe(canonicalNameKey('NATUNA GLASS'))
    expect(canonicalNameKey('GARUDA KACA BINTARO')).toBe(canonicalNameKey('Garuda kaca bintaro'))
  })

  it('separates two genuinely different names', () => {
    expect(canonicalNameKey('PUTRA MANUNGGAL KACA'))
      .not.toBe(canonicalNameKey('putra manunggal jaya'))
  })
})

describe('chooseWinner', () => {
  const none = new Set<number>()

  it('prefers the row with more filled fields', () => {
    const rich = customer({ code: '1102700', name: 'MATAHARI ANUGERAH SEJATI', addr1: 'A', phone: '021', postal: '63171' })
    const thin = customer({ code: '1100272', name: 'MATAHARI ANUGERAH SEJATI', addr1: 'A' })
    expect(chooseWinner(thin, rich, none)[0].code).toBe('1102700')
    expect(chooseWinner(rich, thin, none)[0].code).toBe('1102700')
  })

  it('prefers a row that already carries a place match when fields tie', () => {
    const plain = customer({ code: 'MT250098', name: 'SINAR CIRACAS', addr1: 'A' })
    const linkedRow = customer({ code: 'MT250254', name: 'SINAR CIRACAS', addr1: 'A' })
    const linked = new Set([linkedRow.id])
    expect(chooseWinner(plain, linkedRow, linked)[0].code).toBe('MT250254')
  })

  it('prefers an exact geocode when fields and matches tie', () => {
    const rough = customer({ code: 'MT250401', name: 'ANUGRAH JAYA', addr1: 'A', geocodeStatus: 'approximate' })
    const precise = customer({ code: 'MT250403', name: 'ANUGRAH JAYA', addr1: 'A', geocodeStatus: 'exact' })
    expect(chooseWinner(rough, precise, none)[0].code).toBe('MT250403')
  })

  it('falls back to the lowest code so two runs cannot disagree', () => {
    // Every measured marketing-visit pair ties on all three tiers above:
    // six filled fields each, no match, both exact. Without this the winner
    // depends on row order.
    const a = customer({ code: 'MT250055', name: 'TOKO KACA SINAR RIAN', addr1: 'A', geocodeStatus: 'exact' })
    const b = customer({ code: 'MT250287', name: 'TOKO KACA SINAR RIAN', addr1: 'A', geocodeStatus: 'exact' })
    expect(chooseWinner(a, b, none)[0].code).toBe('MT250055')
    expect(chooseWinner(b, a, none)[0].code).toBe('MT250055')
  })
})

describe('filledFieldCount', () => {
  it('counts only non-empty values', () => {
    // The factory above fills city, kabCode and kecCode, so the emptiest row
    // this helper can be handed still scores 3. `name` is not counted: both
    // rows of a duplicate pair always have one.
    expect(filledFieldCount(customer({ code: 'X1', name: 'N' }))).toBe(3)
  })

  it('treats an empty string as absent, not present', () => {
    expect(filledFieldCount(customer({ code: 'X2', name: 'N', addr1: '', phone: null }))).toBe(3)
    expect(filledFieldCount(customer({ code: 'X3', name: 'N', addr1: 'JL. A' }))).toBe(4)
  })
})

describe('findDuplicates', () => {
  const linked = new Set<number>()

  it('puts a certain duplicate in auto even when 845 m apart', () => {
    // MATAHARI ANUGERAH SEJATI 1100272/1102700. Both ERP rows, both
    // approximate geocodes, and the gap is geocode error: the addresses agree
    // completely. Distance must not be able to veto this.
    const pairs = findDuplicates([
      customer({ code: '1100272', name: 'MATAHARI ANUGERAH SEJATI',
        addr1: 'JALAN RAYA PONOROGO KM 6 KERTOSARI', lat: -7.6, lng: 111.5 }),
      customer({ code: '1102700', name: 'MATAHARI ANUGERAH SEJATI',
        addr1: 'JL RAYA PONOROGO KM 6 RT.003 RW.001 KEL.KERTOSARI KEC.GEGER MADIUN',
        lat: -7.6076, lng: 111.5, phone: '0351' }),
    ], idf(), linked)

    expect(pairs).toHaveLength(1)
    expect(pairs[0].klass).toBe('auto')
    expect(pairs[0].addressScore).toBe(1)
    expect(pairs[0].metres).toBeGreaterThan(500)
  })

  it('holds back an identical name whose addresses name different streets', () => {
    // GARUDA KACA BINTARO MT250164/MT260086, 184 m apart. Either two shops
    // with one name or one shop with a bad coordinate, and no machine can say.
    const pairs = findDuplicates([
      customer({ code: 'MT250164', name: 'GARUDA KACA BINTARO',
        addr1: 'JL. JOMBANG RAYA NO. 55', lat: -6.25, lng: 106.7, geocodeStatus: 'exact' }),
      customer({ code: 'MT260086', name: 'Garuda kaca bintaro',
        addr1: 'Jl. Arya Kemuning No.7, RT.003/RW.003, Periuk',
        lat: -6.2516, lng: 106.7, geocodeStatus: 'exact' }),
    ], idf(), linked)

    expect(pairs).toHaveLength(1)
    expect(pairs[0].klass).toBe('confirm')
    expect(pairs[0].addressScore).toBe(0)
  })

  it('holds back a pair 3 m apart whose addresses disagree', () => {
    // CV. NATUNA GLASS MT250036/MT260134: [CAMAN] against [JATIBENING].
    // Both are true at different granularity, which is precisely why
    // proximity is not an alternative route into auto.
    const pairs = findDuplicates([
      customer({ code: 'MT250036', name: 'CV. NATUNA GLASS',
        addr1: 'JL. CAMAN RAYA NO.11-7 RT.002 RW.003', lat: -6.28, lng: 106.95, geocodeStatus: 'exact' }),
      customer({ code: 'MT260134', name: 'Natuna Glass',
        addr1: 'Jl. Jatibening', lat: -6.28003, lng: 106.95, geocodeStatus: 'exact' }),
    ], idf(), linked)

    expect(pairs[0].nameScore).toBe(1)
    expect(pairs[0].metres).toBeLessThan(10)
    expect(pairs[0].klass).toBe('confirm')
  })

  it('auto-merges on proximity only when no address can be compared', () => {
    const pairs = findDuplicates([
      customer({ code: 'MT250386', name: 'mandiri decorindo', lat: -7.2, lng: 107.9, geocodeStatus: 'exact' }),
      customer({ code: 'MT250387', name: 'mandiri decorindo', lat: -7.2, lng: 107.9, geocodeStatus: 'exact' }),
    ], idf(), linked)

    expect(pairs[0].addressScore).toBeNull()
    expect(pairs[0].klass).toBe('auto')
  })

  it('holds back an addressless pair that is far apart', () => {
    const pairs = findDuplicates([
      customer({ code: 'MT250500', name: 'mandiri decorindo', lat: -7.2, lng: 107.9 }),
      customer({ code: 'MT250501', name: 'mandiri decorindo', lat: -7.3, lng: 107.9 }),
    ], idf(), linked)

    expect(pairs[0].klass).toBe('confirm')
  })

  it('holds back an addressless pair with no coordinates at all', () => {
    const pairs = findDuplicates([
      customer({ code: 'MT250600', name: 'mandiri decorindo' }),
      customer({ code: 'MT250601', name: 'mandiri decorindo' }),
    ], idf(), linked)

    expect(pairs[0].klass).toBe('confirm')
  })

  it('offers a near-miss name as confirm, never as auto', () => {
    const pairs = findDuplicates([
      customer({ code: 'MT260068', name: 'Makmur Jaya Sentosa', addr1: 'JL. KEBON JERUK' }),
      customer({ code: 'MT260095', name: 'Makmur Jaya Sentosa Kaca', addr1: 'JL. KEBON JERUK' }),
    ], idf(), linked)

    expect(pairs[0].nameScore).toBeLessThan(1)
    expect(pairs[0].klass).toBe('confirm')
  })

  it('ignores a pair whose names are not close enough to consider', () => {
    const pairs = findDuplicates([
      customer({ code: 'MT250137', name: 'Sumber Kaca Toko', addr1: 'JL. A' }),
      customer({ code: 'MT250252', name: 'TOKO BESI SUMBER BARU', addr1: 'JL. B' }),
    ], idf(), linked)

    expect(pairs).toHaveLength(0)
  })

  it('never pairs rows in different kecamatan', () => {
    const pairs = findDuplicates([
      customer({ code: 'MT250700', name: 'TOKO KACA SINAR RIAN', kecCode: '3174031' }),
      customer({ code: 'MT250701', name: 'TOKO KACA SINAR RIAN', kecCode: '3275010' }),
    ], idf(), linked)

    expect(pairs).toHaveLength(0)
  })

  it('skips rows with no kecamatan rather than guessing', () => {
    // 85 of 740 customers have no kec_code. They are reported as skipped.
    const pairs = findDuplicates([
      customer({ code: 'MT250800', name: 'TOKO KACA SINAR RIAN', kecCode: null }),
      customer({ code: 'MT250801', name: 'TOKO KACA SINAR RIAN', kecCode: null }),
    ], idf(), linked)

    expect(pairs).toHaveLength(0)
  })
})
