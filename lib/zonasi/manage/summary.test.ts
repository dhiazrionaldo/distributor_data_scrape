import { describe, it, expect } from 'vitest'
import {
  locationOf, summarizeCustomers, filterCustomers,
  summarizePlaces, filterPlaces, PLACE_TAGS,
  filterByVerdict, summarizeVisits, VISIT_FILTERS,
} from './summary'
import type { MarkerState } from '@/lib/zonasi/matchState'
import type { VisitVerdict } from '@/lib/zonasi/visit/verdict'
import type { MatchRow } from '@/lib/zonasi/db/repository'
import type { PlaceKind } from '@/lib/zonasi/types'

const cust = (over: Partial<{
  code: string; provinceCode: string; lat: number | null; lng: number | null
  geocodeStatus: 'exact' | 'approximate' | 'city_centroid' | 'failed'
}> = {}) => ({
  code: 'C1', provinceCode: 'bali', lat: -8.6, lng: 115.2, geocodeStatus: 'exact' as const, ...over,
})

describe('locationOf', () => {
  it('is missing whenever a coordinate is absent, whatever the status says', () => {
    expect(locationOf(cust({ lat: null, lng: null, geocodeStatus: 'exact' }))).toBe('missing')
  })

  it('is missing when geocoding failed', () => {
    expect(locationOf(cust({ geocodeStatus: 'failed' }))).toBe('missing')
  })

  it('maps the geocoder statuses', () => {
    expect(locationOf(cust())).toBe('exact')
    expect(locationOf(cust({ geocodeStatus: 'approximate' }))).toBe('approximate')
    expect(locationOf(cust({ geocodeStatus: 'city_centroid' }))).toBe('city')
  })
})

describe('summarizeCustomers', () => {
  const rows = [
    cust({ code: 'A', provinceCode: 'bali' }),
    cust({ code: 'B', provinceCode: 'bali', geocodeStatus: 'approximate' }),
    cust({ code: 'C', provinceCode: 'jambi', geocodeStatus: 'city_centroid' }),
    cust({ code: 'M-0001', provinceCode: 'jambi', lat: null, lng: null }),
  ]

  it('counts location quality, sources and provinces', () => {
    expect(summarizeCustomers(rows, new Set(['B']))).toEqual({
      total: 4, provinces: 2, onMap: 3,
      exact: 1, approximate: 1, city: 1, missing: 1,
      manual: 1, edited: 1,
    })
  })

  it('is all zeros for no rows', () => {
    expect(summarizeCustomers([], new Set()).total).toBe(0)
  })
})

describe('filterCustomers', () => {
  const rows = [
    cust({ code: 'A' }),
    cust({ code: 'B', geocodeStatus: 'approximate' }),
    cust({ code: 'C', geocodeStatus: 'city_centroid' }),
    cust({ code: 'M-0001', lat: null, lng: null }),
  ]
  const codes = (view: Parameters<typeof filterCustomers>[1]) =>
    filterCustomers(rows, view, new Set(['C'])).map((r) => r.code)

  it('passes everything through for "all" and unknown views', () => {
    expect(codes('all')).toEqual(['A', 'B', 'C', 'M-0001'])
    expect(codes('nonsense' as never)).toEqual(['A', 'B', 'C', 'M-0001'])
  })

  it('"check" is approximate and city-centre locations together', () => {
    expect(codes('check')).toEqual(['B', 'C'])
  })

  it('"missing" is rows the map cannot plot', () => {
    expect(codes('missing')).toEqual(['M-0001'])
  })

  it('"changed" is hand edits and hand-made rows', () => {
    expect(codes('changed')).toEqual(['C', 'M-0001'])
  })
})

const place = (placeId: string, kind: PlaceKind) => ({ placeId, kind })
const match = (placeId: string, status: MatchRow['status'], customerId: number | null = 7): MatchRow =>
  ({ placeId, status, customerId, score: 0.9, decidedAt: null, reason: null })

describe('summarizePlaces', () => {
  it('counts kinds, human tags, and pending suggestions', () => {
    const places = [
      place('P1', 'distributor'), place('P2', 'retail'), place('P3', 'retail'),
      place('P4', 'unknown'), place('P5', 'processor'),
    ]
    const matches = new Map([
      ['P1', match('P1', 'confirmed')],
      ['P2', match('P2', 'rejected', null)],
      ['P3', match('P3', 'auto')],
      ['P4', match('P4', 'review')],
    ])
    expect(summarizePlaces(places, matches, new Set([7]))).toEqual({
      total: 5, distributor: 1, processor: 1, retail: 2, unknown: 1,
      prospects: 2, customer: 1, rejected: 1, belum: 3, suggested: 2,
    })
  })

  it('does not count a suggestion that names no customer', () => {
    const out = summarizePlaces([place('P1', 'retail')], new Map([['P1', match('P1', 'review', null)]]), new Set([7]))
    expect(out.suggested).toBe(0)
  })

  it('counts prospects exactly as the map draws them', () => {
    const places = [place('P1', 'retail'), place('P2', 'retail'), place('P3', 'retail'), place('P4', 'retail')]
    const matches = new Map([
      ['P1', match('P1', 'auto')], // linked: a customer on the map
      ['P2', match('P2', 'rejected', null)], // a human said no: a prospect
      ['P3', match('P3', 'confirmed', 99)], // names a customer that no longer exists: a prospect
    ])
    expect(summarizePlaces(places, matches, new Set([7])).prospects).toBe(3)
  })
})

describe('filterPlaces', () => {
  const places = [place('P1', 'retail'), place('P2', 'retail'), place('P3', 'retail'), place('P4', 'retail')]
  const matches = new Map([
    ['P1', match('P1', 'confirmed')],
    ['P2', match('P2', 'auto')],
    ['P4', match('P4', 'rejected', null)],
  ])
  const ids = (tag: string) => filterPlaces(places, tag, matches, new Set([7])).map((p) => p.placeId)

  it('filters by human tag', () => {
    expect(ids('customer')).toEqual(['P1'])
    expect(ids('bukan')).toEqual(['P4'])
    expect(ids('belum')).toEqual(['P2', 'P3'])
  })

  it('"prospek" is what the map shows as prospects', () => {
    expect(ids('prospek')).toEqual(['P3', 'P4'])
  })

  it('"saran" is untagged rows the matcher has a customer for', () => {
    expect(ids('saran')).toEqual(['P2'])
  })

  it('passes everything through for an empty or unknown tag', () => {
    expect(ids('')).toEqual(['P1', 'P2', 'P3', 'P4'])
    expect(ids('x')).toEqual(['P1', 'P2', 'P3', 'P4'])
  })
})

describe('summarizePlaces — the cards must not move', () => {
  function m(over: Partial<MatchRow>): MatchRow {
    return {
      placeId: 'x', customerId: 7, score: 0.9, status: 'auto',
      decidedAt: null, reason: null, ...over,
    }
  }
  const places = [
    { placeId: 'confirmed', kind: 'retail' as const },
    { placeId: 'auto', kind: 'retail' as const },
    { placeId: 'review', kind: 'retail' as const },
    { placeId: 'rejected', kind: 'retail' as const },
    { placeId: 'bare', kind: 'retail' as const },
    { placeId: 'orphan', kind: 'retail' as const },
    { placeId: 'staleSuggestion', kind: 'retail' as const },
  ]
  const matches = new Map<string, MatchRow>([
    ['confirmed', m({ placeId: 'confirmed', status: 'confirmed' })],
    ['auto', m({ placeId: 'auto', status: 'auto' })],
    ['review', m({ placeId: 'review', status: 'review' })],
    ['rejected', m({ placeId: 'rejected', status: 'rejected' })],
    // Two deliberate behaviour changes in this refactor, both about a match
    // that names a customer which no longer exists (id 999):
    //  1. a `confirmed` one used to count as `customer` AND `prospects`; now it
    //     is a prospect only.
    //  2. an `auto`/`review` one used to count as `suggested` (the old predicate
    //     checked customerId !== null but never that the customer existed); now
    //     it is `belum` and a prospect, not a suggestion.
    ['orphan', m({ placeId: 'orphan', status: 'confirmed', customerId: 999 })],
    ['staleSuggestion', m({ placeId: 'staleSuggestion', status: 'auto', customerId: 999 })],
  ])
  const customerIds = new Set([7])

  it('counts each state once and only once', () => {
    const s = summarizePlaces(places, matches, customerIds)
    expect(s.total).toBe(7)
    expect(s.customer).toBe(1)   // only the live confirmed one
    expect(s.suggested).toBe(2)  // auto + review
    expect(s.rejected).toBe(1)
    expect(s.belum).toBe(5)      // auto, review, bare, orphan, staleSuggestion
    expect(s.prospects).toBe(4)  // rejected, bare, orphan, staleSuggestion
  })

  // The bug this refactor closes: before, `orphan` was counted in BOTH
  // `customer` (tagFor ignored existence) and `prospects` (isProspect did not).
  it('does not count a confirmed match to a deleted customer as a customer', () => {
    const s = summarizePlaces(places, matches, customerIds)
    expect(s.customer).toBe(1)
  })

  it('does not count a suggestion naming a deleted customer as a suggestion', () => {
    const only = summarizePlaces(
      [{ placeId: 'staleSuggestion', kind: 'retail' as const }], matches, customerIds,
    )
    expect(only.suggested).toBe(0)
    expect(only.belum).toBe(1)
    expect(only.prospects).toBe(1)
  })

  // The five states partition every place: customer-confirmed -> customer,
  // auto/review -> suggested, rejected/none -> prospects. Each row lands in
  // exactly one of these three counters. (The old double-count broke this.)
  it('puts every place in exactly one of customer, suggested, prospects', () => {
    const s = summarizePlaces(places, matches, customerIds)
    expect(s.customer + s.suggested + s.prospects).toBe(s.total) // 1 + 2 + 4 = 7
  })
})

describe('filterPlaces — matches naming a deleted customer', () => {
  // Customer 99 is absent from `customerIds`, as after deleteCustomer.
  const places = [
    place('live', 'retail'), place('gone-confirmed', 'retail'),
    place('gone-auto', 'retail'), place('gone-rejected', 'retail'),
    place('bare', 'retail'),
  ]
  const matches = new Map([
    ['live', match('live', 'confirmed', 7)],
    ['gone-confirmed', match('gone-confirmed', 'confirmed', 99)],
    ['gone-auto', match('gone-auto', 'auto', 99)],
    ['gone-rejected', match('gone-rejected', 'rejected', 99)],
  ])
  const customerIds = new Set([7])
  const ids = (tag: string) => filterPlaces(places, tag, matches, customerIds).map((p) => p.placeId)

  it('a confirmed match to a deleted customer is not a customer', () => {
    expect(ids('customer')).toEqual(['live'])
  })

  it('it is a prospect with no decision, like a place with no match', () => {
    expect(ids('prospek')).toEqual(['gone-confirmed', 'gone-auto', 'gone-rejected', 'bare'])
    expect(ids('belum')).toEqual(['gone-confirmed', 'gone-auto', 'bare'])
  })

  it('an auto match to a deleted customer is not a suggestion', () => {
    expect(ids('saran')).toEqual([])
  })

  it('a rejection survives its customer being deleted', () => {
    expect(ids('bukan')).toEqual(['gone-rejected'])
  })

  // The module's reason to exist: a card's number is its filter's row count.
  it.each(PLACE_TAGS)('the "%s" card counts exactly the rows its filter returns', (tag) => {
    const s = summarizePlaces(places, matches, customerIds)
    const count = {
      prospek: s.prospects, customer: s.customer, saran: s.suggested,
      belum: s.belum, bukan: s.rejected,
    }[tag]
    expect(filterPlaces(places, tag, matches, customerIds)).toHaveLength(count)
  })
})

const rulingMap = (entries: [string, VisitVerdict][]) =>
  new Map(entries.map(([placeId, verdict]) => [placeId, { verdict }]))

const prospect = () => 'prospect-none' as const

describe('summarizeVisits', () => {
  const rows = [{ placeId: 'a' }, { placeId: 'b' }, { placeId: 'c' }, { placeId: 'd' }]
  const rulings = rulingMap([['a', 'layak'], ['b', 'tidak_layak'], ['c', 'tidak_layak']])

  it('counts each verdict and what is left undecided', () => {
    expect(summarizeVisits(rows, rulings, prospect)).toEqual({ layak: 1, tidakLayak: 2, belum: 1 })
  })

  // The invariant this file is built around: a card that says 2 and filters to
  // 1 teaches the operator to stop trusting every card on the page.
  it('agrees with the filter its card links to', () => {
    const s = summarizeVisits(rows, rulings, prospect)
    expect(filterByVerdict(rows, 'layak', rulings, prospect)).toHaveLength(s.layak)
    expect(filterByVerdict(rows, 'tidak-layak', rulings, prospect)).toHaveLength(s.tidakLayak)
    expect(filterByVerdict(rows, 'belum', rulings, prospect)).toHaveLength(s.belum)
  })
})

describe('filterByVerdict', () => {
  const rows = [{ placeId: 'a' }, { placeId: 'b' }]
  const rulings = rulingMap([['a', 'tidak_layak']])

  it('returns every row when no filter is set', () => {
    expect(filterByVerdict(rows, '', rulings, prospect)).toHaveLength(2)
    expect(filterByVerdict(rows, 'nonsense', rulings, prospect)).toHaveLength(2)
  })

  it('finds the hidden rows by their URL spelling', () => {
    expect(filterByVerdict(rows, 'tidak-layak', rulings, prospect).map((r) => r.placeId)).toEqual(['a'])
  })

  it('offers exactly the three filters the page links to', () => {
    expect([...VISIT_FILTERS]).toEqual(['layak', 'tidak-layak', 'belum'])
  })
})

describe('Kelayakan counts on customer rows', () => {
  const rows = [{ placeId: 'p' }, { placeId: 'c1' }, { placeId: 'c2' }, { placeId: 'x' }]
  const states: Record<string, MarkerState> = {
    p: 'prospect-none', c1: 'customer-confirmed', c2: 'customer-auto', x: 'prospect-none',
  }
  const stateOf = (r: { placeId: string }) => states[r.placeId]
  // c1: ruled unworthy before becoming a customer. c2: never ruled.
  const rulings = rulingMap([['p', 'tidak_layak'], ['c1', 'tidak_layak']])

  it('counts a tidak_layak customer in neither tidakLayak nor belum', () => {
    expect(summarizeVisits(rows, rulings, stateOf)).toEqual({ layak: 0, tidakLayak: 1, belum: 1 })
  })

  it('does not count an unruled customer as belum', () => {
    expect(filterByVerdict(rows, 'belum', rulings, stateOf).map((r) => r.placeId)).toEqual(['x'])
  })

  it('card and filter still agree, and tidakLayak is what the map hides', () => {
    const s = summarizeVisits(rows, rulings, stateOf)
    expect(filterByVerdict(rows, 'layak', rulings, stateOf)).toHaveLength(s.layak)
    expect(filterByVerdict(rows, 'tidak-layak', rulings, stateOf).map((r) => r.placeId)).toEqual(['p'])
    expect(filterByVerdict(rows, 'belum', rulings, stateOf)).toHaveLength(s.belum)
  })
})
