import type { DatabaseSync } from 'node:sqlite'
import { listCustomers, listPlaces, listMatches, latestRun } from '@/lib/zonasi/db/repository'
import type { RunRow } from '@/lib/zonasi/db/repository'
import { allProvinces } from '@/lib/zonasi/provinces'
import type { PlaceKind, ProvinceCode } from '@/lib/zonasi/types'

/** Fixed lower bounds, so a shade means the same thing across re-scrapes. */
export const DENSITY_BINS = [0, 1, 3, 8, 20, 50] as const

export function binFor(customers: number): number {
  let bin = 0
  for (let i = 1; i < DENSITY_BINS.length; i++) {
    if (customers >= DENSITY_BINS[i]) bin = i
  }
  return bin
}

export interface Marker {
  id: string
  kind: 'customer' | 'prospect'
  name: string
  lat: number
  lng: number
  provinceCode: ProvinceCode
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

export interface ProvinceSummary {
  code: ProvinceCode
  name: string
  customers: number
  prospects: number
  bin: number
}

export interface UnplacedCustomer {
  id: number
  code: string
  name: string
  city: string
  provinceCode: ProvinceCode
}

export interface ZonesPayload {
  provinces: ProvinceSummary[]
  markers: Marker[]
  reviewCount: number
  unplacedCustomers: UnplacedCustomer[]
  lastRun: RunRow | null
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

  const provinces: ProvinceSummary[] = allProvinces().map((p) => {
    const mine = markers.filter((m) => m.provinceCode === p.code)
    const customerCount = mine.filter((m) => m.kind === 'customer').length
    return {
      code: p.code,
      name: p.name,
      customers: customerCount,
      prospects: mine.filter((m) => m.kind === 'prospect').length,
      bin: binFor(customerCount),
    }
  })

  return {
    provinces,
    markers,
    reviewCount,
    unplacedCustomers,
    lastRun: latestRun(db),
  }
}
