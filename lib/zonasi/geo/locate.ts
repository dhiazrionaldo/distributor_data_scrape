import fs from 'node:fs'
import path from 'node:path'
import booleanPointInPolygon from '@turf/boolean-point-in-polygon'
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson'
import { allAreas, areaByCode } from './areas'
import type { Area, LocatedKind } from '@/lib/zonasi/types'

export const NEAREST_LIMIT_KM = 2

export interface Located {
  provinceCode: string | null
  kabCode: string | null
  kecCode: string | null
  located: LocatedKind
}

const GEO_DIR = path.resolve(process.cwd(), 'public', 'geo')

type Props = Record<string, string>
type Poly = Feature<Geometry, Props>

/**
 * The province is derived from whichever KABUPATEN claims the point, never
 * from a province polygon of its own.
 *
 * The province outline shipped for rendering comes from a different source
 * than the kabupaten layer, and their coastlines disagree by a few hundred
 * metres. Testing the province separately would let a point be "inside Papua
 * but inside none of Papua's regencies", which is unrepresentable — the
 * breadcrumb would show a province whose child list excludes the marker.
 * Working bottom-up makes that impossible by construction.
 */
const PROVINCE_AREAS: Area[] = allAreas().filter((a) => a.level === 'province')

const cache = new Map<string, Poly[]>()

function load(dir: 'kab' | 'kec', key: string): Poly[] {
  const cacheKey = `${dir}/${key}`
  const hit = cache.get(cacheKey)
  if (hit) return hit

  const file = path.join(GEO_DIR, dir, `${key}.json`)
  if (!fs.existsSync(file)) {
    cache.set(cacheKey, [])
    return []
  }
  const fc = JSON.parse(fs.readFileSync(file, 'utf-8')) as FeatureCollection<Geometry, Props>
  cache.set(cacheKey, fc.features)
  return fc.features
}

const KM_PER_DEG_LAT = 110.574

function kmPerDegLng(lat: number): number {
  return 111.32 * Math.cos((lat * Math.PI) / 180)
}

function inBbox(
  bbox: [number, number, number, number],
  lng: number, lat: number, padLng: number, padLat: number,
): boolean {
  const [w, s, e, n] = bbox
  return lng >= w - padLng && lng <= e + padLng && lat >= s - padLat && lat <= n + padLat
}

function bboxHit(f: Poly, lng: number, lat: number): boolean {
  const area = areaByCode(f.properties.code)
  if (!area) return true // no index entry: fall through to the exact test
  return inBbox(area.bbox, lng, lat, 0, 0)
}

function pick(features: Poly[], lng: number, lat: number): Poly | null {
  const pt = { type: 'Point' as const, coordinates: [lng, lat] }
  for (const f of features) {
    if (!bboxHit(f, lng, lat)) continue
    if (booleanPointInPolygon(pt, f as never)) return f
  }
  return null
}

function ringsOf(g: Geometry): Position[][] {
  if (g.type === 'Polygon') return g.coordinates
  if (g.type === 'MultiPolygon') return g.coordinates.flat()
  return []
}

/** Distance from the point to one segment, in km, in a local flat projection. */
function segmentKm(
  a: Position, b: Position, lng: number, lat: number, kx: number, ky: number,
): number {
  const ax = (a[0] - lng) * kx, ay = (a[1] - lat) * ky
  const bx = (b[0] - lng) * kx, by = (b[1] - lat) * ky
  const dx = bx - ax, dy = by - ay
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2))
  return Math.hypot(ax + t * dx, ay + t * dy)
}

/** Shortest distance from the point to a feature's boundary, in km. */
function boundaryKm(f: Poly, lng: number, lat: number): number {
  const kx = kmPerDegLng(lat)
  let best = Infinity
  for (const ring of ringsOf(f.geometry)) {
    for (let i = 1; i < ring.length; i++) {
      const d = segmentKm(ring[i - 1], ring[i], lng, lat, kx, KM_PER_DEG_LAT)
      if (d < best) best = d
    }
  }
  return best
}

/**
 * Nearest feature whose boundary comes within `limitKm`, with its distance.
 *
 * Coastal geocodes land just offshore often enough to matter; without this a
 * business on a harbour front would be dropped from every aggregate.
 *
 * Distance is measured to the polygon BOUNDARY, never to the bounding box.
 * An archipelagic province's bbox is mostly open sea — Kepulauan Riau's spans
 * from Singapore to Kalimantan — so a bbox test would claim any point in that
 * sea, including points in another country.
 */
function nearestWithin(
  features: Poly[], lng: number, lat: number, limitKm: number,
): { f: Poly; d: number } | null {
  const padLat = limitKm / KM_PER_DEG_LAT
  const padLng = limitKm / Math.max(kmPerDegLng(lat), 1e-6)

  let best: { f: Poly; d: number } | null = null
  for (const f of features) {
    const area = areaByCode(f.properties.code)
    // Cheap reject: a feature cannot be closer than its own bbox.
    if (area && !inBbox(area.bbox, lng, lat, padLng, padLat)) continue
    const d = boundaryKm(f, lng, lat)
    if (!best || d < best.d) best = { f, d }
  }
  return best && best.d <= limitKm ? best : null
}

function candidateProvinces(lng: number, lat: number, padKm: number): Area[] {
  const padLat = padKm / KM_PER_DEG_LAT
  const padLng = padKm / Math.max(kmPerDegLng(lat), 1e-6)
  return PROVINCE_AREAS.filter((a) => inBbox(a.bbox, lng, lat, padLng, padLat))
}

function withKecamatan(kab: Poly, lng: number, lat: number, kind: LocatedKind): Located {
  const kabCode = kab.properties.code
  const features = load('kec', kabCode)

  let kec = pick(features, lng, lat)
  let located = kind
  if (!kec) {
    // Simplification can leave a point inside a regency but a few metres
    // outside every one of its districts. Any fallback downgrades the result.
    const near = nearestWithin(features, lng, lat, NEAREST_LIMIT_KM)
    if (near) {
      kec = near.f
      located = 'nearest'
    }
  }

  return {
    provinceCode: kab.properties.parentCode,
    kabCode,
    kecCode: kec?.properties.code ?? null,
    located,
  }
}

/**
 * Assign a coordinate to province, kabupaten and kecamatan.
 *
 * Runs at seed and scrape time only, never per request — the result is stored
 * on the row.
 */
export function locate(lng: number, lat: number): Located {
  const none: Located = {
    provinceCode: null, kabCode: null, kecCode: null, located: 'none',
  }
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return none

  // Exact pass: whichever regency actually contains the point wins.
  for (const p of candidateProvinces(lng, lat, 0)) {
    const kab = pick(load('kab', p.code), lng, lat)
    if (kab) return withKecamatan(kab, lng, lat, 'exact')
  }

  // Fallback pass: the closest regency within the limit, compared across
  // every candidate province so a point near a provincial border cannot be
  // captured by whichever province happened to be tested first.
  let best: { f: Poly; d: number } | null = null
  for (const p of candidateProvinces(lng, lat, NEAREST_LIMIT_KM)) {
    const near = nearestWithin(load('kab', p.code), lng, lat, NEAREST_LIMIT_KM)
    if (near && (!best || near.d < best.d)) best = near
  }

  return best ? withKecamatan(best.f, lng, lat, 'nearest') : none
}
