import { describe, it, expect, beforeEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import {
  openDb, migrate, upsertCustomers, upsertPlaces, putMatch,
  setCustomerGeocode, listCustomers, setPlaceLocation, setCustomerLocation,
  putPlaceScores, putVisitRulings,
} from '@/lib/zonasi/db/repository'
import { childrenOf } from '@/lib/zonasi/geo/areas'
import { buildZonesPayload, summarize } from './zones'
import type { Marker } from './zones'
import type { PlaceKind } from '@/lib/zonasi/types'

const JKT = 'dki-jakarta'
const JABAR = 'jawa-barat'

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})

const cust = (code: string, province = JKT) => ({
  code, title: null, name: `CUST ${code}`, nameNorm: `CUST ${code}`,
  addr1: null, addr2: null, addr3: null,
  city: 'JAKARTA', provinceCode: province, postal: null, phone: null,
})

const place = (id: string, province = JKT, kind: PlaceKind = 'distributor') => ({
  placeId: id, name: `PLACE ${id}`, nameNorm: `PLACE ${id}`,
  address: null, city: 'JAKARTA', provinceCode: province,
  lat: -6.2, lng: 106.8, phone: null, website: null,
  rating: null, ratingCount: null, rawTypes: [], kind,
})

/**
 * Upsert a place AND record its geometric location.
 *
 * Aggregates deliberately ignore rows with located='none', so a fixture that
 * skips this step would be counted nowhere — which is the behaviour asserted
 * by the located='none' test below.
 */
/**
 * Default `distributor`, the one trade that both appears on the map and counts
 * as a prospect. `unknown` and `retail` are drawn nowhere, and a `processor`
 * is drawn but is not an opening, so either default would leave the tests here
 * asserting against numbers that stay at zero for reasons they do not mean.
 */
function addPlaces(ids: string[], province = JKT, kind: PlaceKind = 'distributor'): void {
  upsertPlaces(db, ids.map((id) => place(id, province, kind)))
  for (const id of ids) {
    setPlaceLocation(db, id, {
      provinceCode: province, kabCode: null, kecCode: null, located: 'exact',
    })
  }
}

describe('buildZonesPayload', () => {
  it('includes every province, even those with no data', () => {
    const p = buildZonesPayload(db)
    expect(p.provinces).toHaveLength(38)
    expect(p.provinces.every((x) => x.customers === 0)).toBe(true)
  })

  it('marks an unmatched place as a prospect', () => {
    addPlaces(['p1'])
    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(1)
    expect(p.markers[0].kind).toBe('prospect')
  })

  it('marks a matched place as a customer', () => {
    upsertCustomers(db, [cust('C1')])
    addPlaces(['p1'])
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 0.9, status: 'auto',
    })
    const p = buildZonesPayload(db)
    expect(p.markers[0].kind).toBe('customer')
    expect(p.provinces.find((x) => x.code === JKT)!.customers).toBe(1)
  })

  it('treats a rejected match as a prospect again', () => {
    upsertCustomers(db, [cust('C1')])
    addPlaces(['p1'])
    putMatch(db, { placeId: 'p1', customerId: null, score: 0, status: 'rejected' })
    expect(buildZonesPayload(db).markers[0].kind).toBe('prospect')
  })

  it('flags a review match so the marker can be drawn unconfirmed', () => {
    upsertCustomers(db, [cust('C1')])
    addPlaces(['p1'])
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 0.7, status: 'review',
    })
    const p = buildZonesPayload(db)
    expect(p.markers[0].needsReview).toBe(true)
    expect(p.reviewCount).toBe(1)
  })

  it('emits a marker for a geocoded customer with no scraped place', () => {
    upsertCustomers(db, [cust('C1')])
    setCustomerGeocode(db, 'C1', { lat: -6.1, lng: 106.7, status: 'exact' })
    const p = buildZonesPayload(db)
    // A customer we already know about must appear even if Places never
    // returned it — otherwise the map understates our own coverage.
    expect(p.markers).toHaveLength(1)
    expect(p.markers[0].source).toBe('customer')
    expect(p.markers[0].kind).toBe('customer')
  })

  it('does not double-count a customer that also has a matched place', () => {
    upsertCustomers(db, [cust('C1')])
    setCustomerGeocode(db, 'C1', { lat: -6.1, lng: 106.7, status: 'exact' })
    addPlaces(['p1'])
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 0.9, status: 'auto',
    })
    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(1)
    expect(p.markers[0].source).toBe('place')
    expect(p.provinces.find((x) => x.code === JKT)!.customers).toBe(1)
  })

  it('marks an approximate geocode', () => {
    upsertCustomers(db, [cust('C1')])
    setCustomerGeocode(db, 'C1', { lat: -6.1, lng: 106.7, status: 'city_centroid' })
    expect(buildZonesPayload(db).markers[0].approximate).toBe(true)
  })

  it('lists customers that could not be placed', () => {
    upsertCustomers(db, [cust('C1')])
    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(0)
    expect(p.unplacedCustomers).toHaveLength(1)
    expect(p.unplacedCustomers[0].code).toBe('C1')
  })

  it('counts prospects per province', () => {
    addPlaces(['p1', 'p2'], JABAR)
    addPlaces(['p3'], JKT)
    const p = buildZonesPayload(db)
    expect(p.provinces.find((x) => x.code === JABAR)!.prospects).toBe(2)
    expect(p.provinces.find((x) => x.code === JKT)!.prospects).toBe(1)
  })

  it('drops a prospect ruled unworthy, and stops counting it', () => {
    addPlaces(['p1', 'p2'])
    putVisitRulings(db, [{
      placeId: 'p2', verdict: 'tidak_layak', reason: 'sudah tutup',
      decidedAt: '2026-11-02T00:00:00.000Z',
    }])

    const p = buildZonesPayload(db)
    expect(p.markers.map((m) => m.placeId)).toEqual(['p1'])
    expect(p.provinces.find((x) => x.code === JKT)!.prospects).toBe(1)
  })

  // Whitespace is "prospects but no customers", and it drives the violet edge
  // on the zone fill. A province whose only prospect was ruled out is not
  // whitespace any more — it is a province with nothing worth visiting.
  it('clears whitespace when the last worthy prospect is ruled out', () => {
    addPlaces(['p1'])
    putVisitRulings(db, [{
      placeId: 'p1', verdict: 'tidak_layak', reason: 'tukang kaca rumahan',
      decidedAt: '2026-11-02T00:00:00.000Z',
    }])

    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(0)
    expect(p.provinces.find((x) => x.code === JKT)!.whitespace).toBe(false)
    expect(p.whitespaceCount).toBe(0)
  })

  it('carries a worthy ruling and its reason to the marker', () => {
    addPlaces(['p1'])
    putVisitRulings(db, [{
      placeId: 'p1', verdict: 'layak', reason: '340 ulasan, dekat gudang',
      decidedAt: '2026-11-02T00:00:00.000Z',
    }])

    const m = buildZonesPayload(db).markers[0]
    expect(m.visitVerdict).toBe('layak')
    expect(m.visitReason).toBe('340 ulasan, dekat gudang')
  })

  it('leaves both fields null when nobody has ruled', () => {
    addPlaces(['p1'])
    const m = buildZonesPayload(db).markers[0]
    expect(m.visitVerdict).toBeNull()
    expect(m.visitReason).toBeNull()
  })

  // A place can be ruled unworthy and later confirmed as a customer. The
  // customer must stay on the map: the ruling was about prospecting.
  it('keeps a customer on the map despite an unworthy ruling', () => {
    upsertCustomers(db, [cust('C1')])
    addPlaces(['p1'])
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 1, status: 'confirmed',
    })
    putVisitRulings(db, [{
      placeId: 'p1', verdict: 'tidak_layak', reason: 'ruled before the link',
      decidedAt: '2026-11-02T00:00:00.000Z',
    }])

    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(1)
    expect(p.markers[0].kind).toBe('customer')
    expect(p.provinces.find((x) => x.code === JKT)!.customers).toBe(1)
  })

  describe('score', () => {
    const scoreRow = (placeId: string) => ({
      placeId, businessType: 'distributor' as const, typeConfidence: 90,
      visitScore: 77, reason: 'Nama menyebut distributor kaca.',
      model: 'claude-opus-5-5', promptVersion: 1, inputHash: 'abc',
      scoredAt: '2026-10-22T00:00:00.000Z',
    })

    it('carries a stored score onto the prospect marker', () => {
      addPlaces(['p1'])
      putPlaceScores(db, [scoreRow('p1')])

      const marker = buildZonesPayload(db).markers.find((m) => m.placeId === 'p1')

      // Strict equality on purpose: the hash and the model stay on the server,
      // so any extra field here is payload weight nobody reads.
      expect(marker?.score).toEqual({
        businessType: 'distributor',
        typeConfidence: 90,
        visitScore: 77,
        reason: 'Nama menyebut distributor kaca.',
        scoredAt: '2026-10-22T00:00:00.000Z',
      })
    })

    it('leaves score null on a prospect that has not been scored', () => {
      addPlaces(['p1'])
      const marker = buildZonesPayload(db).markers.find((m) => m.placeId === 'p1')
      expect(marker?.kind).toBe('prospect')
      expect(marker?.score).toBeNull()
    })

    it('hides the stored score of a place that has become a customer', () => {
      upsertCustomers(db, [cust('C1')])
      addPlaces(['p1'])
      putPlaceScores(db, [scoreRow('p1')])
      putMatch(db, {
        placeId: 'p1', customerId: listCustomers(db)[0].id, score: 0.9, status: 'auto',
      })

      const marker = buildZonesPayload(db).markers.find((m) => m.placeId === 'p1')
      expect(marker?.kind).toBe('customer')
      expect(marker?.score).toBeNull()
    })

    it('leaves score null on a customer that has no scraped place', () => {
      upsertCustomers(db, [cust('C1')])
      setCustomerGeocode(db, 'C1', { lat: -6.1, lng: 106.7, status: 'exact' })

      const marker = buildZonesPayload(db).markers[0]
      expect(marker.source).toBe('customer')
      expect(marker.score).toBeNull()
    })
  })
})

describe('summarize', () => {
  const m = (over: Partial<Marker>): Marker => ({
    id: 'x', kind: 'prospect', name: 'X', lat: 0, lng: 0,
    provinceCode: JABAR, kabCode: '32.16', kecCode: '32.16.05',
    located: 'exact', city: null, source: 'place', placeId: 'p', customerId: null,
    // A prospect marker always carries a trade in production — `zones.ts`
    // draws no place without one — and only a distributor is an opening.
    customerCode: null, placeKind: 'distributor', address: null, phone: null, website: null,
    rating: null, ratingCount: null, rawTypes: [], approximate: false,
    needsReview: false, origin: 'scrape', state: 'prospect-none',
    matchReason: null, matchMetres: null, score: null,
    visitVerdict: null, visitReason: null, ...over,
  })

  it('flags an area with prospects and no customers as whitespace', () => {
    const rows = summarize(
      [m({ id: 'a' }), m({ id: 'b' }), m({ id: 'c' })],
      'kecamatan', '32.16',
    )
    const target = rows.find((r) => r.code === '32.16.05')!
    expect(target.prospects).toBe(3)
    expect(target.customers).toBe(0)
    expect(target.whitespace).toBe(true)
  })

  it('does not flag an area that has a customer', () => {
    const rows = summarize(
      [m({ id: 'a' }), m({ id: 'b', kind: 'customer' })],
      'kecamatan', '32.16',
    )
    expect(rows.find((r) => r.code === '32.16.05')!.whitespace).toBe(false)
  })

  it('does not flag an empty area as whitespace', () => {
    const rows = summarize([], 'kecamatan', '32.16')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.whitespace === false)).toBe(true)
  })

  it('returns every child of the parent, including empty ones', () => {
    const rows = summarize([], 'kabupaten', JABAR)
    expect(rows).toHaveLength(childrenOf(JABAR).length)
  })

  it('bins by prospects, not customers', () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      m({ id: `c${i}`, kind: 'customer' }))
    const rows = summarize(many, 'kecamatan', '32.16')
    const target = rows.find((r) => r.code === '32.16.05')!
    expect(target.customers).toBe(20)
    expect(target.bin).toBe(0)
  })

  it('excludes a located=none marker from every aggregate', () => {
    const rows = summarize(
      [m({ id: 'ghost', located: 'none', kabCode: null, kecCode: null })],
      'kabupaten', JABAR,
    )
    expect(rows.every((r) => r.prospects === 0)).toBe(true)
  })
})

describe('whitespace and unlocated markers in the payload', () => {
  it('keeps a located=none marker in markers but out of the counts', () => {
    addPlaces(['p1'], JABAR)
    upsertPlaces(db, [place('ghost', JABAR)])   // never located
    const payload = buildZonesPayload(db)

    expect(payload.markers).toHaveLength(2)
    expect(payload.markers.some((k) => k.located === 'none')).toBe(true)

    const total = payload.provinces.reduce((s, p) => s + p.customers + p.prospects, 0)
    expect(total).toBe(payload.markers.length - 1)
  })

  it('counts a province with prospects and no customers as whitespace', () => {
    addPlaces(['p1'], JABAR)
    const payload = buildZonesPayload(db)
    expect(payload.provinces.find((p) => p.code === JABAR)!.whitespace).toBe(true)
    expect(payload.whitespaceCount).toBe(1)
  })

  it('carries the kabupaten and kecamatan codes onto a customer marker', () => {
    upsertCustomers(db, [cust('C1')])
    setCustomerGeocode(db, 'C1', { lat: -6.1, lng: 106.7, status: 'exact' })
    setCustomerLocation(db, 'C1', {
      provinceCode: JKT, kabCode: '31.71', kecCode: '31.71.08', located: 'exact',
    })
    const marker = buildZonesPayload(db).markers[0]
    expect(marker.kabCode).toBe('31.71')
    expect(marker.kecCode).toBe('31.71.08')
    expect(marker.located).toBe('exact')
  })
})

describe('marker origin, state and distance', () => {
  beforeEach(() => {
    addPlaces(['bare', 'linked-visit', 'review-linked', 'non-review-linked', 'review-deleted'])
    upsertCustomers(db, [cust('MT250111'), cust('MT250999'), cust('1100001'), cust('MT250222')])
    for (const code of ['MT250111', 'MT250999', '1100001']) {
      // place() puts every fixture place at -6.2 / 106.8. These customers are co-located.
      setCustomerGeocode(db, code, { lat: -6.2, lng: 106.8, status: 'exact' })
      setCustomerLocation(db, code, {
        provinceCode: JKT, kabCode: null, kecCode: null, located: 'exact',
      })
    }
    // MT250222 is offset by -0.001 degrees latitude and +0.001 degrees longitude.
    // At lat -6.2: latitude offset yields ~110.574m, longitude offset yields ~111.3m.
    // Combined distance: ~155.6 metres. This offset detects both lat/lng and coordinate swaps.
    const mt250222Id = listCustomers(db).find((c) => c.code === 'MT250222')!.id
    setCustomerGeocode(db, 'MT250222', { lat: -6.201, lng: 106.801, status: 'exact' })
    setCustomerLocation(db, 'MT250222', {
      provinceCode: JKT, kabCode: null, kecCode: null, located: 'exact',
    })

    const mt250111Id = listCustomers(db).find((c) => c.code === 'MT250111')!.id
    // 'linked-visit' points to the offset customer to test non-zero distance.
    putMatch(db, { placeId: 'linked-visit', customerId: mt250222Id, score: 0.3, status: 'auto' })

    // A review match whose customer exists: should set needsReview true and reviewCount 1.
    putMatch(db, { placeId: 'review-linked', customerId: mt250111Id, score: 0.7, status: 'review' })

    // A non-review match: should not increment reviewCount.
    putMatch(db, { placeId: 'non-review-linked', customerId: mt250111Id, score: 0.3, status: 'auto' })

    // A review match to a customer ID that doesn't exist (simulating deleted customer).
    // Temporarily disable foreign key constraints to insert this.
    db.exec('PRAGMA foreign_keys = OFF')
    putMatch(db, { placeId: 'review-deleted', customerId: 999, score: 0.7, status: 'review' })
    db.exec('PRAGMA foreign_keys = ON')
  })

  it('gives a bare scraped place origin scrape and state prospect-none', () => {
    const marker = buildZonesPayload(db).markers.find((m) => m.placeId === 'bare')
    expect(marker?.origin).toBe('scrape')
    expect(marker?.state).toBe('prospect-none')
    expect(marker?.matchMetres).toBeNull()
  })

  it('gives a place linked to an MT customer origin visit, not scrape', () => {
    const marker = buildZonesPayload(db).markers.find((m) => m.placeId === 'linked-visit')
    expect(marker?.origin).toBe('visit')
    expect(marker?.state).toBe('customer-auto')
    // Customer offset: lat -0.001° (south), lng +0.001° (east).
    // At latitude -6.2°: mPerDegLat = 110574, mPerDegLng = 111320*cos(-6.2°*π/180) ≈ 110573.
    // dy = -0.001 * 110574 = -110.574, dx = 0.001 * 110573 = 110.573.
    // distance = sqrt(110.574² + 110.573²) ≈ 156.44 metres.
    expect(marker?.matchMetres).toBeCloseTo(156.44, 1)
  })

  it('gives an ERP customer with no place its own origin', () => {
    const marker = buildZonesPayload(db).markers.find((m) => m.id === 'customer:1100001')
    expect(marker?.origin).toBe('erp')
    expect(marker?.matchMetres).toBeNull()
  })

  it('gives a standalone visit customer origin visit and a null distance', () => {
    const marker = buildZonesPayload(db).markers.find((m) => m.id === 'customer:MT250999')
    expect(marker?.origin).toBe('visit')
    expect(marker?.state).toBe('prospect-none')
    expect(marker?.matchMetres).toBeNull()
  })

  it('sets needsReview and state to customer-review when review match exists', () => {
    const payload = buildZonesPayload(db)
    const marker = payload.markers.find((m) => m.placeId === 'review-linked')
    expect(marker?.state).toBe('customer-review')
    expect(marker?.needsReview).toBe(true)
  })

  it('increments reviewCount only for review matches, not for auto matches', () => {
    const payload = buildZonesPayload(db)
    // Only the review-linked match (status 'review') should increment reviewCount.
    expect(payload.reviewCount).toBe(1)
  })

  it('does not count review matches whose customer was deleted', () => {
    const payload = buildZonesPayload(db)
    const marker = payload.markers.find((m) => m.placeId === 'review-deleted')
    // The match has status 'review' but customerId 999 is not in the customer set,
    // simulating a deleted customer. State should be prospect-none, not customer-review.
    expect(marker?.state).toBe('prospect-none')
    // needsReview must be false when the customer doesn't exist, even though
    // the match row has status 'review'. This guards against the bug where
    // needsReview checked only m?.status instead of the derived state.
    expect(marker?.needsReview).toBe(false)
    // reviewCount must stay 1 (only review-linked counted), not 2. It derives
    // from state === 'customer-review', not from needsReview, so reverting
    // needsReview alone leaves it unchanged: the needsReview assertion above
    // is the one that guards that revert, and this one guards the count.
    expect(payload.reviewCount).toBe(1)
  })
})

/**
 * One business, several Google listings.
 *
 * `matches.place_id` is the primary key, so one customer can hold any number
 * of match rows, and the live database has two that do: 1102465 with two
 * listings and 1100239 with three. Every one of those places becomes its own
 * `kind: 'customer'` marker, so the customer is counted once per listing in
 * the area card it sits in — +1 in Sulawesi Tengah and +2 in Kalimantan
 * Selatan. `buildZonesPayload` already says it means not to draw a customer
 * twice; that guard only stops the customer ROW being added beside a place.
 */
describe('a customer several places link to', () => {
  const linkTwo = () => {
    upsertCustomers(db, [cust('C1')])
    addPlaces(['p1', 'p2'])
    const id = listCustomers(db)[0].id
    putMatch(db, { placeId: 'p1', customerId: id, score: 0.9, status: 'auto' })
    putMatch(db, { placeId: 'p2', customerId: id, score: 0.9, status: 'auto' })
  }

  it('counts the customer once in the area card', () => {
    linkTwo()
    const p = buildZonesPayload(db)
    expect(p.provinces.find((x) => x.code === JKT)!.customers).toBe(1)
  })

  it('never lets one customer code hold more than one customer marker', () => {
    linkTwo()
    const codes = buildZonesPayload(db).markers
      .filter((m) => m.kind === 'customer')
      .map((m) => m.customerCode)
    expect(codes).toEqual(['C1'])
  })

  // The second listing is still a real place. It must not quietly become a
  // prospect either: it is the same business, already on the books.
  it('does not turn the surplus listing into a prospect', () => {
    linkTwo()
    const p = buildZonesPayload(db)
    expect(p.provinces.find((x) => x.code === JKT)!.prospects).toBe(0)
  })
})

/**
 * Which of a customer's listings survives the de-duplication.
 *
 * The review queue on the map is `markers.filter((m) => m.needsReview)`, so a
 * listing that is dropped takes its pending decision with it. Keeping the
 * undecided one costs nothing — the counts are identical either way, since
 * only one marker is drawn regardless — and it is the difference between a
 * human seeing the match to rule on and never being shown it.
 */
describe('de-duplicating a customer with a listing still under review', () => {
  const linkDecidedThenReview = () => {
    upsertCustomers(db, [cust('C1')])
    addPlaces(['p1', 'p2'])
    const id = listCustomers(db)[0].id
    putMatch(db, { placeId: 'p1', customerId: id, score: 0.9, status: 'auto' })
    putMatch(db, { placeId: 'p2', customerId: id, score: 0.7, status: 'review' })
  }

  it('still draws the customer exactly once', () => {
    linkDecidedThenReview()
    const cust = buildZonesPayload(db).markers.filter((m) => m.kind === 'customer')
    expect(cust).toHaveLength(1)
  })

  it('keeps the listing awaiting a verdict rather than the settled one', () => {
    linkDecidedThenReview()
    const p = buildZonesPayload(db)
    expect(p.markers.filter((m) => m.needsReview)).toHaveLength(1)
    expect(p.reviewCount).toBe(1)
  })
})

/**
 * Trades this business does not sell to.
 *
 * It sells sheet glass to distributors and processors. A retail shop is not a
 * lead, so it is not a prospect, and counting it as one inflated every number
 * on the map: 664 of 2.102 prospects nationally, 42 of Jambi's 73.
 *
 * Dropped before the marker exists, like the other exclusions here, so the
 * area cards, the list tabs, the whitespace shading and the filter rail all
 * stop counting it together rather than one surface at a time.
 */
describe('a prospect in a trade the business does not sell to', () => {
  it('is not drawn and not counted', () => {
    addPlaces(['p1'], JKT, 'retail')
    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(0)
    expect(p.provinces.find((x) => x.code === JKT)!.prospects).toBe(0)
  })

  it('still counts a distributor prospect', () => {
    addPlaces(['p1'], JKT, 'distributor')
    expect(buildZonesPayload(db).provinces.find((x) => x.code === JKT)!.prospects).toBe(1)
  })

  // Drawn, but counted beside the openings rather than among them — see the
  // processor tests below.
  it('still draws a processor', () => {
    addPlaces(['p1'], JKT, 'processor')
    expect(buildZonesPayload(db).markers).toHaveLength(1)
  })

  // The trade only decides whether a SHOP is a lead. A retail place already
  // matched to a customer is that customer's shop, and dropping it would take
  // a distributor off the map.
  it('keeps a retail place that is already a customer', () => {
    upsertCustomers(db, [cust('C1')])
    addPlaces(['p1'], JKT, 'retail')
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 0.9, status: 'auto',
    })
    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(1)
    expect(p.markers[0].kind).toBe('customer')
    expect(p.provinces.find((x) => x.code === JKT)!.customers).toBe(1)
  })

  // Whitespace means "shops worth visiting and no distributor yet". An area
  // holding only retail is not an opportunity, so it must not be shaded as one.
  it('does not make an area whitespace on its own', () => {
    addPlaces(['p1'], JKT, 'retail')
    const p = buildZonesPayload(db)
    expect(p.provinces.find((x) => x.code === JKT)!.whitespace).toBe(false)
    expect(p.whitespaceCount).toBe(0)
  })
})

/**
 * A processor is on the map but is not an opening.
 *
 * MG sells sheet glass to distributors. A processor buys and works glass, so
 * a salesperson may well want to find one, and it keeps its marker and its
 * tab. What it must not do is count towards "prospek": 1.166 of the 1.238
 * shops on the live map are processors, and letting them in would leave the
 * territory shading and the whitespace rule measuring something nobody sells
 * to.
 */
describe('a processor', () => {
  it('is drawn on the map', () => {
    addPlaces(['p1'], JKT, 'processor')
    expect(buildZonesPayload(db).markers).toHaveLength(1)
  })

  it('is not counted as a prospect', () => {
    addPlaces(['p1'], JKT, 'processor')
    expect(buildZonesPayload(db).provinces.find((x) => x.code === JKT)!.prospects).toBe(0)
  })

  it('is counted on its own, so the area still says how many there are', () => {
    addPlaces(['p1', 'p2'], JKT, 'processor')
    expect(buildZonesPayload(db).provinces.find((x) => x.code === JKT)!.processors).toBe(2)
  })

  // Whitespace means "a distributor opening nobody has taken". An area whose
  // only glass trade is processors is not that.
  it('does not make an area whitespace on its own', () => {
    addPlaces(['p1'], JKT, 'processor')
    const p = buildZonesPayload(db)
    expect(p.provinces.find((x) => x.code === JKT)!.whitespace).toBe(false)
    expect(p.whitespaceCount).toBe(0)
  })

  it('leaves a distributor counted as the prospect it is', () => {
    addPlaces(['p1'], JKT, 'distributor')
    addPlaces(['p2'], JKT, 'processor')
    const area = buildZonesPayload(db).provinces.find((x) => x.code === JKT)!
    expect(area.prospects).toBe(1)
    expect(area.processors).toBe(1)
  })
})
