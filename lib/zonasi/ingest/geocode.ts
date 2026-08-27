import type { DatabaseSync } from 'node:sqlite'
import { listCustomers, setCustomerGeocode } from '@/lib/zonasi/db/repository'
import type { GeocodeStatus } from '@/lib/zonasi/types'
import type { RawCustomer } from './customers'

const ENDPOINT = 'https://maps.googleapis.com/maps/api/geocode/json'
const PLACES_ENDPOINT = 'https://places.googleapis.com/v1/places:searchText'

/**
 * Which Google product resolves an address to coordinates.
 *
 * 'geocoding' is the right default: purpose-built and roughly $5 per 1,000.
 * 'places' exists because the two APIs are enabled independently on a Google
 * Cloud project, and a project can have Places switched on while Geocoding is
 * still off. Places Text Search resolves the same addresses at roughly $32 per
 * 1,000 — about six times the price — so it is opt-in, never a silent
 * fallback. Spending six times more is the operator's call to make.
 */
export type GeocodeProvider = 'geocoding' | 'places'

/**
 * The account or key is wrong, not the address.
 *
 * These two failures used to look identical: a customer whose street could not
 * be found and a project with the Geocoding API switched off both returned
 * null, so a misconfigured key spent 242 requests and reported "121 failed"
 * with no reason. A configuration fault is the same on every row, so it aborts
 * on the first one and carries Google's own message.
 */
export class GeocodeConfigError extends Error {
  constructor(readonly status: string, apiMessage?: string) {
    super(`Geocoding API ${status}${apiMessage ? `: ${apiMessage}` : ''}`)
    this.name = 'GeocodeConfigError'
  }
}

const FATAL_STATUS = new Set([
  'REQUEST_DENIED',      // API not enabled, key invalid, or key restricted
  'OVER_QUERY_LIMIT',    // billing not enabled, or quota exhausted
  'OVER_DAILY_LIMIT',
])

export function buildAddressQuery(c: RawCustomer): string {
  return [c.addr1, c.addr2, c.addr3, c.city, c.postal, 'Indonesia']
    .filter((p): p is string => Boolean(p && p.trim()))
    .join(', ')
}

function mapLocationType(t: string): GeocodeStatus {
  switch (t) {
    case 'ROOFTOP':
      return 'exact'
    case 'RANGE_INTERPOLATED':
    case 'GEOMETRIC_CENTER':
      return 'approximate'
    default:
      return 'approximate'
  }
}

export async function geocodeOne(
  query: string,
  apiKey: string,
): Promise<{ lat: number; lng: number; status: GeocodeStatus } | null> {
  try {
    const url = `${ENDPOINT}?address=${encodeURIComponent(query)}&region=id&key=${apiKey}`
    const res = await fetch(url)
    if (!res.ok) return null

    const body = (await res.json()) as {
      status: string
      error_message?: string
      results: {
        geometry: { location: { lat: number; lng: number }; location_type: string }
      }[]
    }
    if (FATAL_STATUS.has(body.status)) {
      throw new GeocodeConfigError(body.status, body.error_message)
    }
    if (body.status !== 'OK' || !body.results.length) return null

    const g = body.results[0].geometry
    return {
      lat: g.location.lat,
      lng: g.location.lng,
      status: mapLocationType(g.location_type),
    }
  } catch (err) {
    // A configuration fault is not a per-address miss and must surface.
    if (err instanceof GeocodeConfigError) throw err
    // Everything else — a timeout, a transient 5xx — must never abort ingest.
    // The customer is recorded as unplaced and surfaced in the UI instead.
    return null
  }
}

/**
 * Resolve an address through Places Text Search.
 *
 * Places returns a matched establishment rather than an interpolated street
 * position, which for a company address is often the better answer — but it
 * reports no precision grade, so every hit is recorded as 'approximate' and
 * renders as a hollow ring. Claiming rooftop accuracy we cannot verify would
 * be worse than admitting the imprecision.
 */
export async function geocodeOneViaPlaces(
  query: string,
  apiKey: string,
): Promise<{ lat: number; lng: number; status: GeocodeStatus } | null> {
  try {
    const res = await fetch(PLACES_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'places.location',
      },
      body: JSON.stringify({
        textQuery: query,
        languageCode: 'id',
        regionCode: 'ID',
        maxResultCount: 1,
      }),
    })

    const body = (await res.json()) as {
      places?: { location?: { latitude: number; longitude: number } }[]
      error?: { status?: string; message?: string }
    }

    if (!res.ok) {
      // Same rule as the Geocoding path: a project or key fault is identical
      // on every row, so it aborts rather than looking like 121 bad addresses.
      throw new GeocodeConfigError(
        body.error?.status ?? String(res.status),
        body.error?.message,
      )
    }

    const loc = body.places?.[0]?.location
    if (!loc) return null
    return { lat: loc.latitude, lng: loc.longitude, status: 'approximate' }
  } catch (err) {
    if (err instanceof GeocodeConfigError) throw err
    return null
  }
}

export async function geocodeCustomers(
  db: DatabaseSync,
  apiKey: string,
  opts: { onlyMissing?: boolean; delayMs?: number; provider?: GeocodeProvider } = {},
): Promise<{ exact: number; approximate: number; cityCentroid: number; failed: number }> {
  const onlyMissing = opts.onlyMissing ?? true
  const delay = opts.delayMs ?? 60
  const lookup = opts.provider === 'places' ? geocodeOneViaPlaces : geocodeOne

  const tally = { exact: 0, approximate: 0, cityCentroid: 0, failed: 0 }

  for (const c of listCustomers(db)) {
    if (onlyMissing && c.lat !== null && c.geocodeStatus !== 'failed') continue

    let result = await lookup(buildAddressQuery(c), apiKey)
    let status: GeocodeStatus = result?.status ?? 'failed'

    // Fall back to the city alone. A city centroid is honest imprecision;
    // dropping the customer from the map is not.
    if (!result) {
      result = await lookup(`${c.city}, Indonesia`, apiKey)
      if (result) status = 'city_centroid'
    }

    if (result) {
      setCustomerGeocode(db, c.code, { lat: result.lat, lng: result.lng, status })
    } else {
      setCustomerGeocode(db, c.code, { lat: null, lng: null, status: 'failed' })
    }

    if (status === 'exact') tally.exact++
    else if (status === 'approximate') tally.approximate++
    else if (status === 'city_centroid') tally.cityCentroid++
    else tally.failed++

    if (delay) await new Promise((r) => setTimeout(r, delay))
  }

  return tally
}
