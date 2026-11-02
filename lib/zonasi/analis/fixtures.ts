/**
 * Test-only builders. Not imported by any runtime module.
 *
 * `Marker` has 22 fields and only a handful matter to any given assertion, so
 * these default the rest out of the way.
 */
import type { Marker, ZonesPayload } from '@/lib/zonasi/query/summarize'

export function makeMarker(patch: Partial<Marker> = {}): Marker {
  return {
    id: 'place:x',
    kind: 'prospect',
    name: 'PT Contoh Kaca',
    lat: -6.2,
    lng: 106.8,
    provinceCode: 'dki-jakarta',
    kabCode: null,
    kecCode: null,
    located: 'exact',
    city: 'Jakarta',
    source: 'place',
    placeId: 'x',
    customerId: null,
    customerCode: null,
    placeKind: 'distributor',
    address: 'Jl. Contoh 1',
    phone: null,
    website: null,
    rating: null,
    ratingCount: null,
    rawTypes: [],
    approximate: false,
    needsReview: false,
    origin: 'scrape',
    state: 'prospect-none',
    matchReason: null,
    matchMetres: null,
    score: null,
    visitVerdict: null,
    visitReason: null,
    ...patch,
  }
}

export function makePayload(patch: Partial<ZonesPayload> = {}): ZonesPayload {
  return {
    provinces: [],
    markers: [],
    reviewCount: 0,
    whitespaceCount: 0,
    unplacedCustomers: [],
    lastRun: null,
    ...patch,
  }
}
