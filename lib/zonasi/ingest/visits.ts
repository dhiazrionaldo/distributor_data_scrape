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
