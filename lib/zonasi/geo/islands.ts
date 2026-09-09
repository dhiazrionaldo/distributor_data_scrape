import type { ProvinceCode } from '@/lib/zonasi/types'

export type IslandCode =
  | 'sumatera'
  | 'jawa'
  | 'kalimantan'
  | 'sulawesi'
  | 'bali-nusra'
  | 'maluku'
  | 'papua'

export interface Island {
  code: IslandCode
  name: string
  provinces: ProvinceCode[]
}

/**
 * The conventional Indonesian island grouping, keyed by the province slugs in
 * public/geo/index.json.
 *
 * Static rather than computed: islands are not in the shipped GeoJSON and
 * cannot be derived from geometry without a coastline dataset. The risk is
 * drift — a renamed or re-split province would fall out of every island
 * silently — so this table is guarded by an invariant test, not by care.
 */
const ISLANDS: Island[] = [
  {
    code: 'sumatera',
    name: 'Sumatera',
    provinces: [
      'aceh', 'sumatera-utara', 'sumatera-barat', 'riau', 'jambi',
      'sumatera-selatan', 'bengkulu', 'lampung',
      'kepulauan-bangka-belitung', 'kepulauan-riau',
    ],
  },
  {
    code: 'jawa',
    name: 'Jawa',
    provinces: [
      'dki-jakarta', 'jawa-barat', 'jawa-tengah',
      'daerah-istimewa-yogyakarta', 'jawa-timur', 'banten',
    ],
  },
  {
    code: 'kalimantan',
    name: 'Kalimantan',
    provinces: [
      'kalimantan-barat', 'kalimantan-tengah', 'kalimantan-selatan',
      'kalimantan-timur', 'kalimantan-utara',
    ],
  },
  {
    code: 'sulawesi',
    name: 'Sulawesi',
    provinces: [
      'sulawesi-utara', 'sulawesi-tengah', 'sulawesi-selatan',
      'sulawesi-tenggara', 'sulawesi-barat', 'gorontalo',
    ],
  },
  {
    code: 'bali-nusra',
    name: 'Bali & Nusa Tenggara',
    provinces: ['bali', 'nusa-tenggara-barat', 'nusa-tenggara-timur'],
  },
  {
    code: 'maluku',
    name: 'Maluku',
    provinces: ['maluku', 'maluku-utara'],
  },
  {
    code: 'papua',
    name: 'Papua',
    provinces: [
      'papua', 'papua-tengah', 'papua-selatan', 'papua-pegunungan',
      'papua-barat', 'papua-barat-daya',
    ],
  },
]

const BY_CODE = new Map<string, Island>(ISLANDS.map((i) => [i.code, i]))

const BY_PROVINCE = new Map<string, Island>()
for (const island of ISLANDS) {
  for (const code of island.provinces) BY_PROVINCE.set(code, island)
}

export function allIslands(): Island[] {
  return ISLANDS
}

export function islandByCode(code: string): Island | null {
  return BY_CODE.get(code) ?? null
}

export function islandOf(provinceCode: ProvinceCode): Island | null {
  return BY_PROVINCE.get(provinceCode) ?? null
}
