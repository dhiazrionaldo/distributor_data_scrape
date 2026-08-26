import { geoMercator, geoPath } from 'd3-geo'
import type { Feature, FeatureCollection, Geometry } from 'geojson'
import geo from '@/public/geo/indonesia-provinces.json'
import { slugify } from '@/lib/zonasi/provinces'
import type { ProvinceCode } from '@/lib/zonasi/types'

export interface ProvinceProps {
  KODE_PROV: string
  PROVINSI: string
}

export type ProvinceFeature = Feature<Geometry, ProvinceProps>

const COLLECTION = geo as unknown as FeatureCollection<Geometry, ProvinceProps>

/** Same rule as provinces.ts: the slug of the name, never KODE_PROV. */
export function codeOf(f: ProvinceFeature): ProvinceCode {
  return slugify(f.properties.PROVINSI)
}

export function buildProjection(width: number, height: number) {
  const projection = geoMercator().fitExtent(
    [
      [8, 8],
      [width - 8, height - 8],
    ],
    COLLECTION,
  )
  const path = geoPath(projection)

  return {
    features: COLLECTION.features,
    path: (f: ProvinceFeature) => path(f) ?? '',
    project: (lng: number, lat: number) => projection([lng, lat]),
    centroid: (f: ProvinceFeature) => path.centroid(f),
    codeOf,
  }
}
