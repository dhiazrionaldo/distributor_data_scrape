import type { DatabaseSync } from 'node:sqlite'
import { listCustomers, listPlaces, listMatches, latestRun } from '@/lib/zonasi/db/repository'
import type { RunRow } from '@/lib/zonasi/db/repository'
import { childrenOf } from '@/lib/zonasi/geo/areas'
import { binFor } from './bins'
import type { AreaLevel, LocatedKind, PlaceKind, ProvinceCode } from '@/lib/zonasi/types'

export interface Marker {
  id: string
  kind: 'customer' | 'prospect'
  name: string
  lat: number
  lng: number
  provinceCode: ProvinceCode
  kabCode: string | null
  kecCode: string | null
  located: LocatedKind
  city: string | null
  source: 'place' | 'customer'
  placeId: string | null
  customerId: number | null
  customerCode: string | null
  placeKind: PlaceKind | null
  address: string | null
  phone: string | null
  website: string | null
  rating: number | null
  ratingCount: number | null
  rawTypes: string[]
  approximate: boolean
  needsReview: boolean
}

export interface AreaSummary {
  code: string
  level: AreaLevel
  name: string
  customers: number
  prospects: number
  /** Shade index 0–5, driven by prospects. See ./bins. */
  bin: number
  /** Prospects but no customers: proven demand, no MGF presence. */
  whitespace: boolean
}

export interface UnplacedCustomer {
  id: number
  code: string
  name: string
  city: string
  provinceCode: ProvinceCode
}

export interface ZonesPayload {
  provinces: AreaSummary[]
  markers: Marker[]
  reviewCount: number
  /** Provinces with prospects and no customers, for the filter rail. */
  whitespaceCount: number
  unplacedCustomers: UnplacedCustomer[]
  lastRun: RunRow | null
}

const CODE_OF: Record<AreaLevel, (m: Marker) => string | null> = {
  province: (m) => m.provinceCode,
  kabupaten: (m) => m.kabCode,
  kecamatan: (m) => m.kecCode,
}

/**
 * Roll markers up to every child of `parentCode`, at `level`.
 *
 * `childrenOf(null)` returns the 38 provinces, so the national view is just
 * the `parentCode === null` case — no special path. Empty areas are returned
 * too: an area with no prospects is information, not absence of data.
 */
export function summarize(
  markers: Marker[],
  level: AreaLevel,
  parentCode: string | null,
): AreaSummary[] {
  const key = CODE_OF[level]
  const counts = new Map<string, { customers: number; prospects: number }>()

  for (const m of markers) {
    // A marker no polygon claimed cannot inflate or deflate a territory.
    if (m.located === 'none') continue
    const code = key(m)
    if (!code) continue
    const c = counts.get(code) ?? { customers: 0, prospects: 0 }
    if (m.kind === 'customer') c.customers++
    else c.prospects++
    counts.set(code, c)
  }

  return childrenOf(parentCode).map((area) => {
    const c = counts.get(area.code) ?? { customers: 0, prospects: 0 }
    return {
      code: area.code,
      level: area.level,
      name: area.name,
      customers: c.customers,
      prospects: c.prospects,
      bin: binFor(level, c.prospects),
      whitespace: c.prospects > 0 && c.customers === 0,
    }
  })
}

export function buildZonesPayload(db: DatabaseSync): ZonesPayload {
  const customers = listCustomers(db)
  const places = listPlaces(db)
  const matches = listMatches(db)

  const byPlace = new Map(matches.map((m) => [m.placeId, m]))
  const customerById = new Map(customers.map((c) => [c.id, c]))

  const markers: Marker[] = []
  // Customers already represented by a scraped place, so we do not draw them twice.
  const coveredCustomers = new Set<number>()
  let reviewCount = 0

  for (const p of places) {
    const m = byPlace.get(p.placeId)
    // 'rejected' means a human said this is NOT the customer, so it is a prospect.
    const linked =
      m && m.customerId !== null &&
      (m.status === 'auto' || m.status === 'confirmed' || m.status === 'review')
        ? customerById.get(m.customerId) ?? null
        : null

    if (m?.status === 'review') reviewCount++
    if (linked) coveredCustomers.add(linked.id)

    markers.push({
      id: `place:${p.placeId}`,
      kind: linked ? 'customer' : 'prospect',
      name: linked ? linked.name : p.name,
      lat: p.lat,
      lng: p.lng,
      provinceCode: p.provinceCode,
      kabCode: p.kabCode,
      kecCode: p.kecCode,
      located: p.located,
      city: p.city,
      source: 'place',
      placeId: p.placeId,
      customerId: linked?.id ?? null,
      customerCode: linked?.code ?? null,
      placeKind: p.kind,
      address: p.address,
      phone: p.phone ?? linked?.phone ?? null,
      website: p.website,
      rating: p.rating,
      ratingCount: p.ratingCount,
      rawTypes: p.rawTypes,
      approximate: false,
      needsReview: m?.status === 'review',
    })
  }

  const unplacedCustomers: UnplacedCustomer[] = []

  for (const c of customers) {
    if (coveredCustomers.has(c.id)) continue

    if (c.lat === null || c.lng === null) {
      unplacedCustomers.push({
        id: c.id, code: c.code, name: c.name, city: c.city, provinceCode: c.provinceCode,
      })
      continue
    }

    markers.push({
      id: `customer:${c.code}`,
      kind: 'customer',
      name: c.name,
      lat: c.lat,
      lng: c.lng,
      provinceCode: c.provinceCode,
      kabCode: c.kabCode,
      kecCode: c.kecCode,
      located: c.located,
      city: c.city,
      source: 'customer',
      placeId: null,
      customerId: c.id,
      customerCode: c.code,
      placeKind: null,
      address: [c.addr1, c.addr2, c.addr3].filter(Boolean).join(', ') || null,
      phone: c.phone,
      website: null,
      rating: null,
      ratingCount: null,
      rawTypes: [],
      approximate: c.geocodeStatus !== 'exact',
      needsReview: false,
    })
  }

  // Only the province level ships in the payload. Every marker carries all
  // three codes, so the client summarises deeper levels from the same array —
  // drilling costs a geometry fetch, never a counts round trip.
  const provinces = summarize(markers, 'province', null)

  return {
    provinces,
    markers,
    reviewCount,
    whitespaceCount: provinces.filter((p) => p.whitespace).length,
    unplacedCustomers,
    lastRun: latestRun(db),
  }
}
