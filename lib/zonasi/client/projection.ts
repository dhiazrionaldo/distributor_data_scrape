import { geoMercator, geoPath } from 'd3-geo'
import type { Feature, FeatureCollection, Geometry } from 'geojson'
import geo from '@/public/geo/indonesia-provinces.json'
import { slugify } from '@/lib/zonasi/provinces'
import type { AreaLevel, ProvinceCode } from '@/lib/zonasi/types'

export interface ProvinceProps {
  KODE_PROV: string
  PROVINSI: string
}

export type ProvinceFeature = Feature<Geometry, ProvinceProps>
export type AreaFeature = Feature<Geometry, Record<string, string>>

const COLLECTION = geo as unknown as FeatureCollection<Geometry, ProvinceProps>

/** Same rule as provinces.ts: the slug of the name, never KODE_PROV. */
export function codeOf(f: ProvinceFeature): ProvinceCode {
  return slugify(f.properties.PROVINSI)
}

/**
 * Fit any collection to the viewport.
 *
 * Refitting per level is what makes the drill-down zoom: fitExtent on a
 * single province's regencies fills the frame with that province, so no
 * transform maths is needed.
 */
export function buildProjectionFor(
  collection: FeatureCollection<Geometry, Record<string, string>>,
  width: number,
  height: number,
) {
  const projection = geoMercator().fitExtent(
    [
      [8, 8],
      [width - 8, height - 8],
    ],
    collection,
  )
  const path = geoPath(projection)

  return {
    features: collection.features,
    path: (f: AreaFeature) => path(f) ?? '',
    project: (lng: number, lat: number) => projection([lng, lat]),
    centroid: (f: AreaFeature) => path.centroid(f),
    /** Projected extent of one feature, as [x0, y0, x1, y1]. */
    bounds: (f: AreaFeature): [number, number, number, number] => {
      const [[x0, y0], [x1, y1]] = path.bounds(f)
      return [x0, y0, x1, y1]
    },
  }
}

export function buildProjection(width: number, height: number) {
  const base = buildProjectionFor(
    COLLECTION as unknown as FeatureCollection<Geometry, Record<string, string>>,
    width,
    height,
  )
  return {
    ...base,
    features: COLLECTION.features,
    path: (f: ProvinceFeature) => base.path(f as unknown as AreaFeature),
    centroid: (f: ProvinceFeature) => base.centroid(f as unknown as AreaFeature),
    codeOf,
  }
}

const NAME_KEY: Record<AreaLevel, string> = {
  province: 'PROVINSI',
  kabupaten: 'name',
  kecamatan: 'name',
}

/**
 * The area code carried by a rendered feature.
 *
 * The province file is the original shipped GeoJSON and still carries the
 * source's own columns, so the code is the name slug — never KODE_PROV, which
 * collides across the six Papua provinces. The kabupaten and kecamatan slices
 * are written by scripts/build-geo.ts and already carry a normalised `code`.
 */
export function codeOfFeature(
  f: { properties: Record<string, string> },
  level: AreaLevel,
): string {
  if (level === 'province') return slugify(f.properties.PROVINSI)
  return f.properties.code
}

export function nameOfFeature(
  f: { properties: Record<string, string> },
  level: AreaLevel,
): string {
  return f.properties[NAME_KEY[level]] ?? ''
}
