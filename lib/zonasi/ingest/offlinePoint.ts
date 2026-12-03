/**
 * Coordinates for a customer without calling a geocoder.
 *
 * Both sources here are already in the database and already paid for: a point
 * on another row describing the same business, and the shipped administrative
 * boundaries. Neither reaches the network.
 *
 * What they cannot do is invent precision. A copied point is only as good as
 * its source, and a regency centre is explicitly a guess — callers record it
 * as `geocode_status = 'city_centroid'`, which is the marker the prospect
 * matcher reads before letting a customer into the kecamatan gate.
 */
import { metresBetween, SAME_SITE_METRES } from '@/lib/zonasi/match/link'
import { locate } from '@/lib/zonasi/geo/locate'
import { resolveKabupaten, type KabIndex } from './kota'
import type { Area, GeocodeStatus } from '@/lib/zonasi/types'

export interface TwinSource {
  code: string
  lat: number | null
  lng: number | null
  geocodeStatus: GeocodeStatus
  kabCode: string | null
}

export interface TwinPoint {
  lat: number
  lng: number
  fromCode: string
  status: GeocodeStatus
}

/** Only a geocode that claimed to find the building may be copied onto a second row. */
const COPYABLE: GeocodeStatus[] = ['exact', 'approximate']

/**
 * The point to copy from rows that name the same business, or null.
 *
 * Restricted to one regency by the caller's `kabCode`, because a generic trade
 * name repeats nationwide — the same gate `findDuplicates` and
 * `findProspectCandidates` rely on, for the same reason.
 */
export function pickTwinPoint(
  twins: readonly TwinSource[], kabCode: string,
): TwinPoint | null {
  const usable = twins.filter((t) =>
    t.kabCode === kabCode
    && t.lat !== null && t.lng !== null
    && COPYABLE.includes(t.geocodeStatus))

  for (const status of COPYABLE) {
    const tier = usable.filter((t) => t.geocodeStatus === status)
    if (tier.length === 0) continue

    // Equal standing and far apart means the rows disagree about where the
    // business is. This runs unattended, so it declines rather than picks.
    const [first, ...rest] = tier
    const scattered = rest.some((t) =>
      metresBetween(first.lat!, first.lng!, t.lat!, t.lng!) > SAME_SITE_METRES)
    if (scattered) return null

    return { lat: first.lat!, lng: first.lng!, fromCode: first.code, status }
  }

  return null
}

/**
 * The centre of a regency's bounding box, but only when it lands inside that
 * regency.
 *
 * The check is not decoration. `seed` runs `relocateAll`, which re-derives
 * kab/kec from whatever point a row holds, so a centre falling in the sea or
 * in the neighbouring regency would quietly overwrite the answer the
 * customer's own address gave. Refusing the point keeps the name-derived
 * regency and costs only a map pin.
 */
export function centroidFor(area: Area): { lat: number; lng: number } | null {
  const [w, s, e, n] = area.bbox
  const point = { lng: (w + e) / 2, lat: (s + n) / 2 }
  return locate(point.lng, point.lat).kabCode === area.code ? point : null
}

export interface PlacementInput {
  code: string
  /** The ERP `Kota` value, which may name a city, a town or a kecamatan. */
  city: string
  /** Already established by the ingest, and never contradicted here. */
  provinceCode: string
  nameNorm: string
  lat: number | null
  lng: number | null
}

export type OfflinePlan =
  /** Already placed by something better than a guess. */
  | { kind: 'skip' }
  /** A point copied from another row describing the same business. */
  | { kind: 'twin'; kabCode: string; lat: number; lng: number; fromCode: string }
  /** The regency centre, verified to fall inside that regency. */
  | { kind: 'centroid'; kabCode: string; lat: number; lng: number }
  /** The regency is known, but no honest point for it is available. */
  | { kind: 'kabupaten'; kabCode: string }
  /** The city value names no regency; the province stands alone. */
  | { kind: 'province' }

/**
 * What one customer can be given without calling a geocoder.
 *
 * The order is strongest evidence first: a real point another row already
 * paid for, then a verified regency centre, then the regency alone. Nothing
 * here overwrites an existing point — a row that is already placed is left
 * exactly as it is, because every source below it is weaker.
 *
 * `twins` are the located rows sharing this customer's canonical name; the
 * caller indexes them, `pickTwinPoint` decides whether any of them may speak.
 */
export function planOfflinePlacement(
  customer: PlacementInput, index: KabIndex, twins: readonly TwinSource[],
): OfflinePlan {
  if (customer.lat !== null && customer.lng !== null) return { kind: 'skip' }

  const kab = resolveKabupaten(index, customer.city, customer.provinceCode)
  if (!kab) return { kind: 'province' }

  const twin = pickTwinPoint(twins, kab.code)
  if (twin) {
    return {
      kind: 'twin', kabCode: kab.code,
      lat: twin.lat, lng: twin.lng, fromCode: twin.fromCode,
    }
  }

  const centre = centroidFor(kab)
  if (centre) return { kind: 'centroid', kabCode: kab.code, ...centre }

  return { kind: 'kabupaten', kabCode: kab.code }
}
