export type ProvinceCode = string

export type GeocodeStatus = 'exact' | 'approximate' | 'city_centroid' | 'failed'

/**
 * Where a place sits in the flat-glass channel: pabrik float → distributor →
 * processor → toko kaca → pemasang.
 *
 * A distributor (gudang, agen kaca lembaran) takes float by the crate and
 * carries stock for a region. A processor cuts it into something else —
 * tempered, laminated, mirror, IGU — or fabricates it into kusen aluminium and
 * shower boxes. A toko kaca cuts to size for whoever walks in. All three buy
 * glass; they are approached, priced and serviced differently, so the map
 * keeps them apart.
 *
 * 'retail' is kept rather than renamed: rows and hand edits written while the
 * map briefly targeted ceramics still carry it.
 */
export type PlaceKind = 'distributor' | 'processor' | 'retail' | 'unknown'

export type MatchStatus = 'auto' | 'confirmed' | 'rejected' | 'review'

export interface Province {
  /** Canonical key: slug of the province name. See provinces.ts for why. */
  code: ProvinceCode
  name: string
  /** KODE_PROV as shipped. Informational only — not unique across Papua. */
  bpsCode: string
}

export type AreaLevel = 'province' | 'kabupaten' | 'kecamatan'

export type LocatedKind = 'exact' | 'nearest' | 'none'

export interface Area {
  code: string
  level: AreaLevel
  name: string
  parentCode: string | null
  bbox: [number, number, number, number]
}
