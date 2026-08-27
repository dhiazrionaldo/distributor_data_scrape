import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'
import { inferKind } from './queryPlan'
import type { PlaceInput } from '@/lib/zonasi/db/repository'
import type { ProvinceCode } from '@/lib/zonasi/types'

const ENDPOINT = 'https://places.googleapis.com/v1/places:searchText'

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.nationalPhoneNumber',
  'places.websiteUri',
  'places.rating',
  'places.userRatingCount',
  'places.types',
  'nextPageToken',
].join(',')

export class MissingApiKeyError extends Error {
  constructor() {
    super('GOOGLE_MAPS_API_KEY is not set')
    this.name = 'MissingApiKeyError'
  }
}

interface RawPlace {
  id: string
  displayName?: { text?: string }
  formattedAddress?: string
  location?: { latitude?: number; longitude?: number }
  nationalPhoneNumber?: string
  websiteUri?: string
  rating?: number
  userRatingCount?: number
  types?: string[]
}

export interface SearchOpts {
  apiKey: string
  provinceCode: ProvinceCode
  term: string
  maxPages?: number
  retryDelayMs?: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function searchText(
  query: string,
  opts: SearchOpts,
): Promise<{ places: PlaceInput[]; requests: number }> {
  if (!opts.apiKey) throw new MissingApiKeyError()

  const maxPages = opts.maxPages ?? 3
  const baseDelay = opts.retryDelayMs ?? 1000

  const out: PlaceInput[] = []
  let requests = 0
  let pageToken: string | undefined

  for (let page = 0; page < maxPages; page++) {
    let res: Response | null = null

    for (let attempt = 0; attempt <= 3; attempt++) {
      res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': opts.apiKey,
          'X-Goog-FieldMask': FIELD_MASK,
        },
        body: JSON.stringify({
          textQuery: query,
          languageCode: 'id',
          regionCode: 'ID',
          ...(pageToken ? { pageToken } : {}),
        }),
      })
      requests++

      if (res.status !== 429 && res.status < 500) break
      if (attempt === 3) {
        throw new Error(`Places API failed with ${res.status} after 4 attempts`)
      }
      await sleep(baseDelay * 2 ** attempt)
    }

    if (!res || !res.ok) {
      // Carry Google's own explanation. A bare "failed with 403" cannot
      // distinguish a disabled API from a restricted key from missing
      // billing, and those need three different fixes.
      let detail = ''
      if (res) {
        const body = await res.json().catch(() => null) as
          { error?: { status?: string; message?: string } } | null
        const e = body?.error
        if (e?.status || e?.message) {
          detail = `: ${[e.status, e.message].filter(Boolean).join(' — ')}`
        }
      }
      throw new Error(
        `Places API failed with ${res?.status ?? 'no response'}${detail}`,
      )
    }

    const body = (await res.json()) as { places?: RawPlace[]; nextPageToken?: string }

    for (const raw of body.places ?? []) {
      const name = raw.displayName?.text
      const lat = raw.location?.latitude
      const lng = raw.location?.longitude
      // Without a name or coordinates there is nothing to put on a map.
      if (!name || lat === undefined || lng === undefined) continue

      const types = raw.types ?? []
      out.push({
        placeId: raw.id,
        name,
        nameNorm: normalizeCompanyName(name),
        address: raw.formattedAddress ?? null,
        city: null,
        provinceCode: opts.provinceCode,
        lat,
        lng,
        phone: raw.nationalPhoneNumber ?? null,
        website: raw.websiteUri ?? null,
        rating: raw.rating ?? null,
        ratingCount: raw.userRatingCount ?? null,
        rawTypes: types,
        kind: inferKind(name, opts.term, types),
      })
    }

    pageToken = body.nextPageToken
    if (!pageToken) break
  }

  return { places: out, requests }
}
