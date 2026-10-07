/**
 * Pure decision logic for the marketing-visit import.
 *
 * Kept free of database, filesystem and network imports so every rule here is
 * unit-testable on plain objects — the same split `lib/zonasi/auth/token.ts`
 * exists for. `scripts/import-visits.ts` supplies the I/O.
 */

/** Rough land-and-water envelope for Indonesia. Wide on purpose: this rejects
 *  gross errors (a lost minus sign), not near-coast imprecision. */
export const INDONESIA_BOX = {
  latMin: -11.2, latMax: 6.1,
  lngMin: 94.9, lngMax: 141.1,
} as const

export type VisitIssue =
  | 'koordinat-tidak-terbaca'
  | 'luar-kotak-indonesia'
  | 'wilayah-tidak-ditemukan'
  | 'bentrok-kota'
  | 'provinsi-tidak-bisa-ditentukan'
  | 'dugaan-duplikat-erp'

/**
 * MySQL stores both coordinates as varchar(100), so nothing rejected junk on
 * the way in. Two real defects are handled here: a trailing comma, which makes
 * `Number()` return NaN, and a comma used as the decimal separator.
 */
export function parseCoord(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null
  const cleaned = String(raw).trim().replace(/[,;\s]+$/, '').replace(',', '.')
  if (cleaned === '') return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

export function readCoord(
  lat: string | null | undefined,
  lng: string | null | undefined,
): { lat: number; lng: number } | VisitIssue {
  const y = parseCoord(lat)
  const x = parseCoord(lng)
  if (y === null || x === null) return 'koordinat-tidak-terbaca'
  const b = INDONESIA_BOX
  if (y < b.latMin || y > b.latMax || x < b.lngMin || x > b.lngMax) {
    return 'luar-kotak-indonesia'
  }
  return { lat: y, lng: x }
}

/**
 * A comparison key for an Indonesian regency name.
 *
 * MySQL writes "KABUPATEN PANGKAJENE DAN KEPULAUAN" where `areas` writes
 * "Pangkajene Kepulauan", and "KABUPATEN MUKOMUKO" where `areas` writes
 * "Muko Muko". Dropping the tier prefix, the connective DAN and all spacing
 * makes both pairs agree.
 *
 * "KOTA BEKASI" and "KABUPATEN BEKASI" are different regencies, so the tier
 * prefix is removed only from the front and the remainder must still differ —
 * which it does, because the city is "Kota Bekasi" in `areas` too.
 */
export function kabKey(raw: string): string {
  const upper = String(raw).toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
  const withoutTier = upper
    .replace(/^KABUPATEN\s+/, '')
    .replace(/^KAB\s+/, '')
    .replace(/^KOTA\s+ADMINISTRASI\s+/, 'KOTA ')
  return withoutTier
    .split(' ')
    .filter((tok) => tok !== 'DAN' && tok.length > 0)
    .join('')
}

/** Regency key -> province code, built once from the `areas` table. */
export function buildRegencyIndex(
  areas: { name: string; level: string; parentCode: string | null }[],
): Map<string, string> {
  const index = new Map<string, string>()
  for (const a of areas) {
    if (a.level !== 'kabupaten' || a.parentCode === null) continue
    index.set(kabKey(a.name), a.parentCode)
  }
  return index
}

export function provinceOfRegency(
  index: Map<string, string>,
  kotaName: string | null | undefined,
): string | null {
  if (!kotaName) return null
  return index.get(kabKey(kotaName)) ?? null
}
