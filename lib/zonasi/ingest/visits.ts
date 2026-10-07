/**
 * Pure decision logic for the marketing-visit import.
 *
 * Kept free of database, filesystem and network imports so every rule here is
 * unit-testable on plain objects — the same split `lib/zonasi/auth/token.ts`
 * exists for. `scripts/import-visits.ts` supplies the I/O.
 */

import type { Located } from '@/lib/zonasi/geo/locate'
import type { LocatedKind } from '@/lib/zonasi/types'
import { normalizeCompanyName, type RawCustomer } from '@/lib/zonasi/ingest/customers'
import { metresBetween, SAME_SITE_METRES, tokenSetScore, AUTO_THRESHOLD } from '@/lib/zonasi/match/link'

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
 * KABUPATEN and KAB prefixes are stripped entirely. KOTA is preserved because
 * a city and its surrounding kabupaten are different regencies (e.g., "KOTA
 * BEKASI" and "KABUPATEN BEKASI" must remain distinct). KOTA ADMINISTRASI is
 * normalized to KOTA so DKI cities match (MySQL: "KOTA JAKARTA TIMUR", areas:
 * "Kota Administrasi Jakarta Timur").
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

/** Aliases for regency names that changed or spell differently in MySQL vs areas. */
const REGENCY_ALIASES = new Map<string, string>([
  // KABUPATEN KEPULAUAN SERIBU has "KABUPATEN" in MySQL but areas spells it "Administrasi Kepulauan Seribu"
  ['KEPULAUANSERIBU', 'dki-jakarta'],
  // KABUPATEN MAMUJU UTARA was renamed to Pasangkayu (official name change 2017)
  ['MAMUJUUTARA', 'sulawesi-barat'],
  // KABUPATEN TOBA SAMOSIR was renamed to Toba (official name change 2020)
  ['TOBASAMOSIR', 'sumatera-utara'],
])

export function provinceOfRegency(
  index: Map<string, string>,
  kotaName: string | null | undefined,
): string | null {
  if (!kotaName) return null
  const key = kabKey(kotaName)
  return index.get(key) ?? REGENCY_ALIASES.get(key) ?? null
}

/** One row of `ext_marketingsur_toko`, joined to its regency name. */
export interface VisitRow {
  extId: number
  noToko: string
  namaOutlet: string
  namaPemilik: string | null
  alamat: string | null
  noTlp: string | null
  jenisUsaha: string | null
  /** varchar in MySQL, hence string. */
  lat: string | null
  lng: string | null
  /** `ext_addr_regencies.name` via LEFT JOIN; null when unjoined. */
  kotaName: string | null
}

export type VisitVerdict =
  /** GPS verified against the stated regency. Imported with `exact`. */
  | {
      kind: 'clean'
      lat: number
      lng: number
      provinceCode: string
      kabCode: string | null
      kecCode: string | null
      located: LocatedKind
    }
  /** The shop is real and its address is good, but the GPS is not usable.
   *  Imported with a null coordinate for the geocoder to fill in later. */
  | { kind: 'address-only'; provinceCode: string; issue: VisitIssue; geoRegency: string | null }
  /** Cannot be imported at all. Reported in the CSV only. */
  | { kind: 'blocked'; issue: VisitIssue; geoRegency: string | null }

/**
 * `alamat` and `kota` are filled in by the surveyor independently of the GPS
 * fix, so when the coordinate's regency disagrees with the stated one, two
 * fields agree against one and the coordinate is the suspect. Measured on
 * 2026-10-07: 67 of 596 verifiable rows (11.2%) disagree, with longitudes
 * 20-40 km too far west.
 *
 * Conflict is tested at province level, not regency level: a shop near a
 * boundary can legitimately sit in the next regency, but not in the next
 * province.
 */
export function classifyVisit(input: {
  row: VisitRow
  /** `locate(lng, lat)`, or null when the coordinate was unusable. */
  located: Located | null
  /** Province derived from `row.kotaName`, or null when unresolvable. */
  statedProvince: string | null
  /** Regency name `locate()` landed in, for the CSV report. */
  geoRegencyName: string | null
  erpDuplicate: boolean
}): VisitVerdict {
  const { row, located, statedProvince, geoRegencyName, erpDuplicate } = input

  // Checked first: a duplicate must not be created however good its GPS is.
  if (erpDuplicate) {
    return { kind: 'blocked', issue: 'dugaan-duplikat-erp', geoRegency: geoRegencyName }
  }

  const addressOnly = (issue: VisitIssue): VisitVerdict =>
    statedProvince === null
      ? { kind: 'blocked', issue: 'provinsi-tidak-bisa-ditentukan', geoRegency: geoRegencyName }
      : { kind: 'address-only', provinceCode: statedProvince, issue, geoRegency: geoRegencyName }

  const coord = readCoord(row.lat, row.lng)
  if (typeof coord === 'string') return addressOnly(coord)
  if (located === null || located.provinceCode === null) {
    return addressOnly('wilayah-tidak-ditemukan')
  }

  // Only a province-level disagreement condemns the coordinate, and only when
  // the stated regency resolved at all — an unknown spelling proves nothing.
  if (statedProvince !== null && statedProvince !== located.provinceCode) {
    return addressOnly('bentrok-kota')
  }

  return {
    kind: 'clean',
    lat: coord.lat,
    lng: coord.lng,
    provinceCode: located.provinceCode,
    kabCode: located.kabCode,
    kecCode: located.kecCode,
    located: located.located,
  }
}

/** MySQL writes '' and '   ' where it means "nothing". */
function blankToNull(v: string | null | undefined): string | null {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  return s.length ? s : null
}

/**
 * `code` is `no_toko` verbatim. All 617 values are `MT`-prefixed and 8
 * characters, no existing customer code starts with `MT`, and — deliberately —
 * `MT` is not the `M-` that `isManual()` looks for. A visit row therefore
 * behaves like a machine-sourced row: deleted by tombstone, never hard-deleted,
 * so a re-import cannot resurrect it.
 */
export function toRawCustomer(
  row: VisitRow,
  provinceCode: string,
  fallbackCity: string | null,
): RawCustomer {
  return {
    code: row.noToko,
    title: blankToNull(row.namaPemilik),
    name: row.namaOutlet,
    nameNorm: normalizeCompanyName(row.namaOutlet ?? ''),
    addr1: blankToNull(row.alamat),
    addr2: null,
    addr3: null,
    // NOT NULL in the schema, so an empty string is the last resort.
    city: blankToNull(row.kotaName) ?? fallbackCity ?? '',
    provinceCode,
    postal: null,
    phone: blankToNull(row.noTlp),
  }
}

/**
 * Two points this close are the same shop front.
 *
 * The matcher's name score cannot be used here. Measured on 2026-10-07: of 147
 * visits within 50 m of a scraped place, only 26 scored at or above the auto
 * threshold and 90 fell below the review threshold — "GABINA GLASS" against
 * "Toko Kaca Gabina" at 28 m scores 0.25, because Jaccard divides by the union
 * and the generic words Google prepends inflate it. Meanwhile 195 visits score
 * above the review threshold against a place over a kilometre away. For this
 * data the distance is the evidence and the name is noise.
 */
export const SAME_BUILDING_METRES = 50

export interface PlaceCandidate {
  placeId: string
  lat: number
  lng: number
}

export function nearestPlace(
  lat: number, lng: number, places: PlaceCandidate[],
): { placeId: string; metres: number } | null {
  let best: { placeId: string; metres: number } | null = null
  for (const p of places) {
    const metres = metresBetween(lat, lng, p.lat, p.lng)
    if (!best || metres < best.metres) best = { placeId: p.placeId, metres }
  }
  return best
}

/** Beyond SAME_SITE_METRES no row is written at all, so the visit stands as a
 *  customer of its own with no place. */
export function linkStatusFor(metres: number): 'auto' | 'review' | null {
  if (metres <= SAME_BUILDING_METRES) return 'auto'
  if (metres <= SAME_SITE_METRES) return 'review'
  return null
}

export interface ErpCandidate {
  code: string
  name: string
  nameNorm: string
}

/**
 * A surveyed shop that already holds an SAP code must not be imported again
 * under an MT code.
 *
 * Neither distance nor province is used, and both omissions are deliberate.
 * Every ERP coordinate is an `approximate` geocode of an address string and can
 * be kilometres out: the three real duplicates found on 2026-10-07 sit 36, 92
 * and 116 km from their survey point, each across a provincial boundary. A
 * province gate — the rule `findMatch()` correctly applies when it *auto-links*
 * — catches zero of them, and would let Mulia's own float plant in as a new
 * customer (documented at lib/zonasi/match/link.ts:19).
 *
 * The output here is a row held back for a human to judge, so the error costs
 * are asymmetric: a false flag adds one line to a CSV, a miss adds a phantom
 * customer that inflates the map for good. Name alone, at the auto threshold.
 * Deliberate false flags are accepted — e.g. MULIA UD normalizes to MULIA and
 * scores 1.00 against ERP 1100148 MULIA, but the two are probably different
 * companies 588 km apart, so a human decides.
 *
 * DO NOT add a province parameter or a province gate to this function.
 */
export function findErpDuplicate(
  nameNorm: string,
  erp: ErpCandidate[],
): { code: string; name: string; score: number } | null {
  let best: { code: string; name: string; score: number } | null = null
  for (const c of erp) {
    const score = tokenSetScore(nameNorm, c.nameNorm)
    if (score < AUTO_THRESHOLD) continue
    if (!best || score > best.score) best = { code: c.code, name: c.name, score }
  }
  return best
}
