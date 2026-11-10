import type { ProvinceCode } from '@/lib/zonasi/types'

/**
 * The four sales areas, and the one grouping that crosses provincial lines.
 *
 * Named `SalesArea`, never `Area`: this codebase already uses `Area` for an
 * administrative unit (`AreaLevel` is province/kabupaten/kecamatan, and
 * `areaByCode` resolves one). A second meaning for the same word in the same
 * modules would be a standing invitation to bugs.
 *
 * Static rather than a database column, for the reason `islands.ts` is static:
 * this is a business grouping, not a geographic fact derivable from the
 * shipped GeoJSON. The risk is drift — a renamed or re-split province would
 * fall out silently — and that is answered by the invariant tests, which fail
 * the moment the 38 provinces are not covered exactly once.
 *
 * Areas and islands are two INDEPENDENT partitions of the same provinces, not
 * two levels of one tree: Area 3 spans four island groups, while Areas 1 and 2
 * split Jawa between them. Neither contains the other.
 */
export type SalesAreaCode =
  | 'area-1' | 'area-2' | 'area-3' | 'area-4'
  | 'jabodetabek' | 'luar-jabodetabek'

export interface SalesArea {
  code: SalesAreaCode
  name: string
  /** Provinces wholly inside. For the Jabodetabek pair this is the set of
   *  provinces they draw kabupaten from, not a claim to all of them. */
  provinces: ProvinceCode[]
  /** null for the four that partition the country. */
  parent: SalesAreaCode | null
}

/** The eight Jabodetabek kabupaten/kota outside DKI. DKI is whole, so it needs
 *  no codes here — see `isJabodetabek`. */
export const JABODETABEK_KAB: ReadonlySet<string> = new Set([
  '32.01', // Bogor
  '32.71', // Kota Bogor
  '32.76', // Kota Depok
  '32.16', // Bekasi
  '32.75', // Kota Bekasi
  '36.03', // Tangerang
  '36.71', // Kota Tangerang
  '36.74', // Kota Tangerang Selatan
])

const TOP_LEVEL: SalesArea[] = [
  {
    code: 'area-1',
    name: 'Area 1',
    provinces: ['dki-jakarta', 'jawa-barat', 'banten'],
    parent: null,
  },
  {
    code: 'area-2',
    name: 'Area 2',
    provinces: [
      'jawa-tengah', 'daerah-istimewa-yogyakarta', 'jawa-timur',
      'bali', 'nusa-tenggara-barat', 'nusa-tenggara-timur',
    ],
    parent: null,
  },
  {
    code: 'area-3',
    name: 'Area 3',
    provinces: [
      'kalimantan-barat', 'kalimantan-tengah', 'kalimantan-selatan',
      'kalimantan-timur', 'kalimantan-utara',
      'sulawesi-utara', 'sulawesi-tengah', 'sulawesi-selatan',
      'sulawesi-tenggara', 'sulawesi-barat', 'gorontalo',
      'maluku', 'maluku-utara',
      'papua', 'papua-tengah', 'papua-selatan', 'papua-pegunungan',
      'papua-barat', 'papua-barat-daya',
    ],
    parent: null,
  },
  {
    code: 'area-4',
    name: 'Area 4',
    provinces: [
      'aceh', 'sumatera-utara', 'sumatera-barat', 'riau', 'jambi',
      'sumatera-selatan', 'bengkulu', 'lampung',
      'kepulauan-bangka-belitung', 'kepulauan-riau',
    ],
    parent: null,
  },
]

/**
 * How Area 1 divides. Both halves are listed because a grouping must divide
 * its scope exhaustively — without "Luar Jabodetabek" the band's header would
 * not equal the sum of its own chips.
 */
const AREA_1_PARTS: SalesArea[] = [
  {
    code: 'jabodetabek',
    name: 'Jabodetabek',
    provinces: ['dki-jakarta', 'jawa-barat', 'banten'],
    parent: 'area-1',
  },
  {
    code: 'luar-jabodetabek',
    name: 'Luar Jabodetabek',
    provinces: ['jawa-barat', 'banten'],
    parent: 'area-1',
  },
]

const BY_CODE = new Map<string, SalesArea>(
  [...TOP_LEVEL, ...AREA_1_PARTS].map((a) => [a.code, a]),
)

const BY_PROVINCE = new Map<string, SalesArea>()
for (const area of TOP_LEVEL) {
  for (const p of area.provinces) BY_PROVINCE.set(p, area)
}

/** The four that partition Indonesia. The Jabodetabek pair is deliberately
 *  absent: it divides Area 1, not the country. */
export function allSalesAreas(): SalesArea[] {
  return TOP_LEVEL
}

export function salesAreaByCode(code: string): SalesArea | null {
  return BY_CODE.get(code) ?? null
}

export function salesAreaOf(provinceCode: ProvinceCode): SalesArea | null {
  return BY_PROVINCE.get(provinceCode) ?? null
}

/**
 * Whether a marker sits in Jabodetabek.
 *
 * Province first, because DKI is wholly inside — which is what lets a DKI
 * marker classify correctly even when the kabupaten lookup found nothing. A
 * Jawa Barat or Banten marker with no `kabCode` answers false: it is counted
 * in "Luar Jabodetabek" rather than claimed without evidence, so this can
 * understate Jabodetabek and never overstate it.
 */
export function isJabodetabek(
  m: { provinceCode: string; kabCode: string | null },
): boolean {
  if (m.provinceCode === 'dki-jakarta') return true
  if (m.provinceCode !== 'jawa-barat' && m.provinceCode !== 'banten') return false
  return m.kabCode !== null && JABODETABEK_KAB.has(m.kabCode)
}

/**
 * Whether a marker belongs to a sales area or to one half of Area 1.
 *
 * The one place the rule lives. A top-level area is decided by province; a half
 * adds the `isJabodetabek` test, with the polarity taken from the area itself so
 * no caller writes `code === 'jabodetabek'` and a third half cannot be silently
 * misclassified at five sites.
 */
export function markerInSalesArea(
  m: { provinceCode: string; kabCode: string | null },
  area: SalesArea,
): boolean {
  if (!area.provinces.includes(m.provinceCode as ProvinceCode)) return false
  if (area.parent === null) return true
  return isJabodetabek(m) === (area.code === 'jabodetabek')
}

/**
 * The same rule for a kabupaten feature or record, which has a code and a
 * parent province instead of a marker. A null parent belongs to no province.
 */
export function kabInSalesArea(
  code: string,
  parentCode: string | null,
  area: SalesArea,
): boolean {
  return markerInSalesArea({ provinceCode: parentCode ?? '', kabCode: code }, area)
}
