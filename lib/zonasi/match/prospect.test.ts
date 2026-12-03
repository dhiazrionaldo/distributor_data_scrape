import { describe, it, expect } from 'vitest'
import { buildIdf } from './nameScore'
import {
  findProspectCandidates, linksFromMatches,
  PROSPECT_MAX_METRES, PROSPECT_CONTEST_METRES,
  type ExistingLink,
} from './prospect'
import type { CustomerRow, MatchRow, PlaceRow } from '@/lib/zonasi/db/repository'

const KEC = '3174031'
const KAB = '3174'

/** Metres-to-degrees at this latitude, close enough to place a fixture. */
const M = 1 / 110574

function place(over: Partial<PlaceRow> & { placeId: string; name: string }): PlaceRow {
  return {
    id: 1, nameNorm: over.name.toUpperCase(), address: null, city: 'JAKARTA',
    provinceCode: 'dki-jakarta', lat: -6.2, lng: 106.8, phone: null, website: null,
    rating: null, ratingCount: null, rawTypes: '[]', kind: 'unknown',
    firstSeenAt: 'now', lastSeenAt: 'now', kabCode: KAB, kecCode: KEC, located: 'exact',
    ...over,
  } as PlaceRow
}

function customer(over: Partial<CustomerRow> & { code: string; name: string }): CustomerRow {
  return {
    id: Number(String(over.code).replace(/\D/g, '')) || 1,
    title: null, nameNorm: over.name.toUpperCase(),
    addr1: null, addr2: null, addr3: null, city: 'JAKARTA',
    provinceCode: 'dki-jakarta', postal: null, phone: null,
    lat: -6.2, lng: 106.8, geocodeStatus: 'exact',
    kabCode: KAB, kecCode: KEC, located: 'exact',
    ...over,
  } as CustomerRow
}

function match(over: Partial<MatchRow> & { placeId: string }): MatchRow {
  return {
    customerId: null, score: 0, status: 'auto', reason: null, decidedAt: null,
    ...over,
  } as MatchRow
}

/** Boilerplate-heavy, in the proportions the real 3014-name corpus has. */
function idf() {
  const names = [
    'Toko QN Kaca', 'TOKO QN', 'Yuli Kaca & Aluminium', 'TOKO KACA YULI',
    'Mitra Mandiri', 'Toko Kaca & Aluminium Cahaya', 'Toko Kaca Cahaya',
    'Sultan Kaca', 'Toko Kaca Sinar Dunia', 'ISKANDAR ALI',
  ]
  for (let i = 0; i < 120; i++) names.push(`TOKO KACA ALUMINIUM DAN JAYA FILL${i}`)
  return buildIdf(names)
}

const none = new Set<string>()

describe('findProspectCandidates', () => {
  it('queues a pair that agrees on name, address and location', () => {
    // Measured: Toko QN Kaca / TOKO QN, 18 m apart, address 1.00, name 0.94.
    const r = findProspectCandidates(
      [place({ placeId: 'p-qn', name: 'Toko QN Kaca', address: 'JL. KEBON JERUK NO.5' })],
      [customer({ code: 'MT250199', name: 'TOKO QN', addr1: 'JL. KEBON JERUK NO.5', lat: -6.2 + 18 * M })],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(1)
    expect(r.queued[0].customerCode).toBe('MT250199')
    expect(r.ambiguous).toHaveLength(0)
  })

  it('queues a pair whose names share nothing at all', () => {
    // Five of the seven human-confirmed matches score below 0.45 on name, so a
    // name floor would reject decisions a person already made. This is the
    // assertion that keeps the name out of the gate.
    const r = findProspectCandidates(
      [place({ placeId: 'p-murah', name: 'TOKO KACA MURAH', address: 'JL. RAYA CEGER NO.64' })],
      [customer({ code: 'MT250367', name: 'Jaya Mandiri Glass', addr1: 'JL. RAYA CEGER NO.64', lat: -6.2 + 10 * M })],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(1)
    expect(r.queued[0].nameScore).toBeLessThan(0.45)
  })

  it('rejects a pair that is too far apart however well the address reads', () => {
    // Measured: Toko Kaca Sinar Dunia / ISKANDAR ALI, 1125 m, address 0.50.
    const r = findProspectCandidates(
      [place({ placeId: 'p-dunia', name: 'Toko Kaca Sinar Dunia', address: 'JL. MERDEKA RAYA' })],
      [customer({ code: '1103295', name: 'ISKANDAR ALI', addr1: 'JL. MERDEKA RAYA', lat: -6.2 + 1125 * M })],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous).toHaveLength(0)
  })

  it('contests a near winner when a better-named rival sits outside the ceiling', () => {
    // THE case this rule exists for. Measured: distance picks Mitra Mandiri at
    // 142 m with name 0.00, while TOKO KACA YULI at 896 m scores 0.80. 1:1
    // unambiguity does not catch it, because 896 m is outside the 250 m
    // acceptance ceiling and so TOKO KACA YULI is never a candidate.
    const r = findProspectCandidates(
      [place({ placeId: 'p-yuli', name: 'Yuli Kaca & Aluminium', address: 'JL. PASAR MINGGU' })],
      [
        customer({ code: 'MT260083', name: 'Mitra Mandiri', addr1: 'JL. PASAR MINGGU', lat: -6.2 + 142 * M }),
        customer({ code: 'MT250352', name: 'TOKO KACA YULI', addr1: 'JL. PASAR MINGGU', lat: -6.2 + 896 * M }),
      ],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous).toHaveLength(1)
    expect(r.ambiguous[0].reason).toBe('rival')
    // Every candidate is carried, so the CSV can show the person both options.
    expect(r.ambiguous[0].candidates.map((c) => c.customerCode).sort())
      .toEqual(['MT250352', 'MT260083'])
    // The better-named one sorts first.
    expect(r.ambiguous[0].candidates[0].customerCode).toBe('MT250352')
  })

  it('contests the second measured case of the same shape', () => {
    // Found only once rule 5 was measured: distance picks Sultan Kaca at 160 m
    // (name 0.04) while Toko Kaca Cahaya at 638 m scores 0.85.
    const r = findProspectCandidates(
      [place({ placeId: 'p-cahaya', name: 'Toko Kaca & Aluminium Cahaya', address: 'JL. CILEDUG RAYA' })],
      [
        customer({ code: 'MT260037', name: 'Sultan Kaca', addr1: 'JL. CILEDUG RAYA', lat: -6.2 + 160 * M }),
        customer({ code: 'MT250351', name: 'Toko Kaca Cahaya', addr1: 'JL. CILEDUG RAYA', lat: -6.2 + 638 * M }),
      ],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous[0].reason).toBe('rival')
  })

  it('does not contest a rival beyond the contest radius', () => {
    const far = PROSPECT_CONTEST_METRES + 100
    const r = findProspectCandidates(
      [place({ placeId: 'p-far', name: 'Yuli Kaca & Aluminium', address: 'JL. PASAR MINGGU' })],
      [
        customer({ code: 'MT260083', name: 'Mitra Mandiri', addr1: 'JL. PASAR MINGGU', lat: -6.2 + 100 * M }),
        customer({ code: 'MT250352', name: 'TOKO KACA YULI', addr1: 'JL. PASAR MINGGU', lat: -6.2 + far * M }),
      ],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(1)
    expect(r.queued[0].customerCode).toBe('MT260083')
  })

  it('calls a place with two candidates inside the ceiling ambiguous', () => {
    const r = findProspectCandidates(
      [place({ placeId: 'p-two', name: 'Distributor kaca', address: 'JL. SATU' })],
      [
        customer({ code: 'MT250304', name: 'Berlian Kaca Tunggal', addr1: 'JL. SATU', lat: -6.2 + 52 * M }),
        customer({ code: 'MT250257', name: 'Glass World', addr1: 'JL. SATU', lat: -6.2 + 44 * M }),
      ],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous[0].reason).toBe('multiple')
  })

  it('refuses a customer that two different places both claim', () => {
    const r = findProspectCandidates(
      [
        place({ placeId: 'p-a', name: 'Toko Kaca A', address: 'JL. SATU' }),
        place({ placeId: 'p-b', name: 'Toko Kaca B', address: 'JL. SATU' }),
      ],
      [customer({ code: 'MT250001', name: 'Kaca Bersama', addr1: 'JL. SATU', lat: -6.2 + 20 * M })],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous).toHaveLength(2)
    expect(r.ambiguous.every((g) => g.reason === 'customer-claimed')).toBe(true)
  })

  it('never gates on a customer whose kecamatan is a guess', () => {
    // 82 customers carry a kabupaten-centre placement. Their kecamatan is an
    // artefact every row in that kabupaten shares, so it must not act as a gate.
    const r = findProspectCandidates(
      [place({ placeId: 'p-g', name: 'Toko Kaca Guess', address: 'JL. SATU' })],
      [customer({
        code: 'MT250005', name: 'Toko Kaca Guess', addr1: 'JL. SATU',
        lat: -6.2 + 10 * M, geocodeStatus: 'city_centroid',
      })],
      idf(), none, [],
    )
    // Reachable only by the kabupaten gate, and marked as such.
    expect(r.queued).toHaveLength(1)
    expect(r.queued[0].gate).toBe('kabupaten')
  })

  /**
   * Measured on the 2026-11 run: of 21 candidates the kabupaten gate queued,
   * 15 scored exactly 0.00 on name. One of them put a glass distributor in
   * Palopo onto a furniture shop and turned that kecamatan from prospect to
   * customer on the map. With no distance to corroborate it, an address score
   * built from tokens like "JALAN" and "KH" is not evidence on its own.
   */
  it('requires some name evidence when the kabupaten gate has no distance', () => {
    const r = findProspectCandidates(
      [place({ placeId: 'p-n', name: 'Mandiri Glass Kontruksi', address: 'JL. RAMBUTAN PALOPO' })],
      [customer({
        code: 'MT250007', name: 'Aldi Perkasa Meubel', addr1: 'JL. RAMBUTAN PALOPO',
        geocodeStatus: 'city_centroid',
      })],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous).toHaveLength(0)
  })

  // The kecamatan gate keeps its own rule: there, distance under 250 m is the
  // corroboration, and the seven human-confirmed pairs in this database score
  // a median of 0.20 on name — a name floor would throw most of them away.
  it('still accepts a weak name on the kecamatan gate, where distance corroborates', () => {
    const r = findProspectCandidates(
      [place({ placeId: 'p-w', name: 'Mandiri Glass Kontruksi', address: 'JL. RAMBUTAN PALOPO' })],
      [customer({
        code: 'MT250008', name: 'Aldi Perkasa Meubel', addr1: 'JL. RAMBUTAN PALOPO',
        lat: -6.2 + 10 * M,
      })],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(1)
    expect(r.queued[0].gate).toBe('kecamatan')
  })

  it('skips a customer no gate can reach', () => {
    const r = findProspectCandidates(
      [place({ placeId: 'p-x', name: 'Toko Kaca X', address: 'JL. SATU' })],
      [customer({ code: 'MT250092', name: 'Toko Kaca X', addr1: 'JL. SATU', kecCode: null, kabCode: null })],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(0)
    expect(r.skippedCustomers).toBe(1)
  })

  it('leaves a place that already has a match alone', () => {
    const r = findProspectCandidates(
      [place({ placeId: 'p-done', name: 'Toko QN Kaca', address: 'JL. SATU' })],
      [customer({ code: 'MT250199', name: 'TOKO QN', addr1: 'JL. SATU', lat: -6.2 + 18 * M })],
      idf(), new Set(['p-done']), [],
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous).toHaveLength(0)
  })

  it('requires the address to corroborate', () => {
    const r = findProspectCandidates(
      [place({ placeId: 'p-noaddr', name: 'Toko QN Kaca', address: 'JL. BERBEDA SEKALI' })],
      [customer({ code: 'MT250199', name: 'TOKO QN', addr1: 'JL. LAIN LAGI', lat: -6.2 + 5 * M })],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(0)
  })

  it('sorts the queue by name score, strongest evidence first', () => {
    const r = findProspectCandidates(
      [
        place({ placeId: 'p-1', name: 'TOKO KACA MURAH', address: 'JL. SATU' }),
        place({ placeId: 'p-2', name: 'Toko QN Kaca', address: 'JL. DUA' }),
      ],
      [
        customer({ code: 'MT250367', name: 'Jaya Mandiri Glass', addr1: 'JL. SATU', lat: -6.2 + 10 * M }),
        customer({ code: 'MT250199', name: 'TOKO QN', addr1: 'JL. DUA', lat: -6.2 + 18 * M }),
      ],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(2)
    expect(r.queued[0].customerCode).toBe('MT250199')
    expect(r.queued[0].nameScore).toBeGreaterThan(r.queued[1].nameScore)
  })

  it('accepts a pair just inside the acceptance ceiling', () => {
    // A metre inside: M and metresBetween do not round-trip exactly, so placing
    // it at the ceiling itself can land at 250.01 m.
    const at = findProspectCandidates(
      [place({ placeId: 'p-at', name: 'Toko QN Kaca', address: 'JL. SATU' })],
      [customer({ code: 'MT250199', name: 'TOKO QN', addr1: 'JL. SATU', lat: -6.2 + (PROSPECT_MAX_METRES - 1) * M })],
      idf(), none, [],
    )
    expect(at.queued).toHaveLength(1)
  })

  it('refuses a customer that another place lists inside an ambiguous group', () => {
    // Place A fits X alone and would queue. Place B fits X and Y, so it is
    // ambiguous, but X is still B's candidate: only one place can be X's listing.
    const r = findProspectCandidates(
      [
        place({ placeId: 'p-a', name: 'Toko Kaca A', address: 'JL. SATU' }),
        place({ placeId: 'p-b', name: 'Distributor kaca', address: 'JL. SATU', lat: -6.2 + 400 * M }),
      ],
      [
        customer({ code: 'MT250010', name: 'Toko Kaca A', addr1: 'JL. SATU', lat: -6.2 + 200 * M }),
        customer({ code: 'MT250011', name: 'Glass World', addr1: 'JL. SATU', lat: -6.2 + 500 * M }),
      ],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(0)
    const a = r.ambiguous.find((g) => g.placeId === 'p-a')
    expect(a?.reason).toBe('customer-claimed')
  })

  it('rejects a pair just outside the acceptance ceiling', () => {
    const r = findProspectCandidates(
      [place({ placeId: 'p-out', name: 'Toko QN Kaca', address: 'JL. SATU' })],
      [customer({ code: 'MT250199', name: 'TOKO QN', addr1: 'JL. SATU', lat: -6.2 + 260 * M })],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous).toHaveLength(0)
  })

  it('still contests a rival just inside the contest radius', () => {
    const r = findProspectCandidates(
      [place({ placeId: 'p-in', name: 'Yuli Kaca & Aluminium', address: 'JL. PASAR MINGGU' })],
      [
        customer({ code: 'MT260083', name: 'Mitra Mandiri', addr1: 'JL. PASAR MINGGU', lat: -6.2 + 100 * M }),
        customer({ code: 'MT250352', name: 'TOKO KACA YULI', addr1: 'JL. PASAR MINGGU', lat: -6.2 + 1950 * M }),
      ],
      idf(), none, [],
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous[0].reason).toBe('rival')
  })

  it('reports no distance for a kabupaten-gate candidate', () => {
    const r = findProspectCandidates(
      [place({ placeId: 'p-k', name: 'Toko Kaca Guess', address: 'JL. SATU' })],
      [customer({
        code: 'MT250005', name: 'Toko Kaca Guess', addr1: 'JL. SATU',
        lat: -6.2 + 10 * M, geocodeStatus: 'city_centroid',
      })],
      idf(), none, [],
    )
    expect(r.queued[0].metres).toBeNull()
  })

  describe('customers an earlier match row already speaks for', () => {
    const fixture = () => ({
      places: [place({ placeId: 'p-new', name: 'Toko QN Kaca', address: 'JL. KEBON JERUK NO.5' })],
      customers: [customer({ code: 'MT250199', name: 'TOKO QN', addr1: 'JL. KEBON JERUK NO.5', lat: -6.2 + 18 * M })],
    })
    const link: ExistingLink = {
      customerCode: 'MT250199', placeId: 'p-old', placeName: 'Rukun59 Jaya',
    }

    it('never queues a customer another match row already speaks for', () => {
      const { places, customers } = fixture()
      const r = findProspectCandidates(places, customers, idf(), none, [link])
      expect(r.queued).toHaveLength(0)
      expect(r.ambiguous).toHaveLength(1)
      expect(r.ambiguous[0].reason).toBe('customer-claimed')
      expect(r.ambiguous[0].candidates[0].customerCode).toBe('MT250199')
    })

    it('names the place that already claims the customer', () => {
      const { places, customers } = fixture()
      const r = findProspectCandidates(places, customers, idf(), none, [link])
      expect(r.ambiguous[0].claimedBy).toContain('Rukun59 Jaya')
      expect(r.ambiguous[0].claimedBy).not.toContain('Toko QN Kaca')
    })

    it('still queues when the only prior row for that customer was rejected', () => {
      // End to end through the link builder, because the exclusion that makes
      // this pass lives there: asserting an empty list queues cleanly would
      // hold against the unfixed code too, and guard nothing.
      const { places, customers } = fixture()
      const rejected = linksFromMatches(
        [match({ placeId: 'other', customerId: customers[0].id, status: 'rejected' })],
        customers, places,
      )
      expect(rejected).toHaveLength(0)
      const r = findProspectCandidates(places, customers, idf(), none, rejected)
      expect(r.queued).toHaveLength(1)
      expect(r.ambiguous).toHaveLength(0)
    })
  })
})

describe('linksFromMatches', () => {
  const cust = customer({ code: 'MT250199', name: 'TOKO QN' })
  const customers = [cust]
  const places = [place({ placeId: 'p-new', name: 'Toko QN Kaca' })]
  const pool = [...places, place({ placeId: 'other', name: 'Toko Lain' })]

  it('claims a customer for every status that asserts a live link', () => {
    for (const status of ['auto', 'confirmed', 'review'] as const) {
      const links = linksFromMatches(
        [match({ placeId: 'other', customerId: cust.id, status })], customers, pool,
      )
      expect(links, status).toEqual([
        { customerCode: cust.code, placeId: 'other', placeName: 'Toko Lain' },
      ])
    }
  })

  // A rejection says "not this place", never "this customer is taken".
  // Counting it would freeze the customer out of the queue permanently.
  it('ignores a rejected row', () => {
    expect(linksFromMatches(
      [match({ placeId: 'other', customerId: cust.id, status: 'rejected' })], customers, pool,
    )).toEqual([])
  })

  it('ignores a row that names no customer', () => {
    expect(linksFromMatches(
      [match({ placeId: 'other', customerId: null, status: 'auto' })], customers, pool,
    )).toEqual([])
  })

  // A merge or an edit-delete drops the customer from `listCustomers`, and
  // its claim has to die with it or the place it held stays unofferable.
  it('ignores a row whose customer no longer exists', () => {
    expect(linksFromMatches(
      [match({ placeId: 'other', customerId: 99999, status: 'confirmed' })], customers, pool,
    )).toEqual([])
  })

  it('falls back to the place id when the place is not in the pool', () => {
    const links = linksFromMatches(
      [match({ placeId: 'gone', customerId: cust.id, status: 'auto' })], customers, places,
    )
    expect(links).toEqual([
      { customerCode: cust.code, placeId: 'gone', placeName: 'gone' },
    ])
  })
})
