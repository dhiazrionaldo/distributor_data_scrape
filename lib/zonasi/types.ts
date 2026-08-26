export type ProvinceCode = string

export type GeocodeStatus = 'exact' | 'approximate' | 'city_centroid' | 'failed'

export type PlaceKind = 'distributor' | 'processor' | 'unknown'

export type MatchStatus = 'auto' | 'confirmed' | 'rejected' | 'review'

export interface Province {
  /** Canonical key: slug of the province name. See provinces.ts for why. */
  code: ProvinceCode
  name: string
  /** KODE_PROV as shipped. Informational only — not unique across Papua. */
  bpsCode: string
}
