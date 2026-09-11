export type ProvinceCode = string

export type GeocodeStatus = 'exact' | 'approximate' | 'city_centroid' | 'failed'

/**
 * Where a place sits in the floor-ceramics channel: pabrik → distributor →
 * toko bangunan → pemasang.
 *
 * 'retail' replaced the old 'processor'. Processing is a glass idea — tempered,
 * laminated, IGU — and has no counterpart in tile, where the factory ships a
 * finished product. The split that does earn its keep is wholesale versus
 * shopfront: a distributor takes container loads and carries stock for a
 * region, a toko sells single boxes to whoever walks in. They are approached,
 * priced and serviced differently, so the map keeps them apart.
 */
export type PlaceKind = 'distributor' | 'retail' | 'unknown'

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
