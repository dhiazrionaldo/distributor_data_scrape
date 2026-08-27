import fs from 'node:fs'
import { geoArea } from 'd3-geo'
import type { Geometry, Polygon, MultiPolygon, Position } from 'geojson'

/** Identical rule to lib/zonasi/provinces.ts slugify. */
export function slugifyName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export const SEVEN_ZIP_CANDIDATES = [
  'C:\\Program Files\\7-Zip\\7z.exe',
  'C:\\Program Files (x86)\\7-Zip\\7z.exe',
  '7z',
  '7za',
]

export function findSevenZip(): string {
  for (const c of SEVEN_ZIP_CANDIDATES) {
    if (c === '7z' || c === '7za') return c
    if (fs.existsSync(c)) return c
  }
  throw new Error(
    '7-Zip not found. Install it from https://www.7-zip.org/ or put 7z on PATH. ' +
    'Looked in: ' + SEVEN_ZIP_CANDIDATES.join(', '),
  )
}

function walk(coords: unknown, fn: (p: Position) => void): void {
  if (!Array.isArray(coords)) return
  if (typeof coords[0] === 'number') {
    fn(coords as Position)
    return
  }
  for (const c of coords) walk(c, fn)
}

export function bboxOf(geometry: Geometry): [number, number, number, number] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  walk((geometry as { coordinates?: unknown }).coordinates, ([x, y]) => {
    if (x < w) w = x
    if (x > e) e = x
    if (y < s) s = y
    if (y > n) n = y
  })
  return [w, s, e, n]
}

const HALF_SPHERE = 2 * Math.PI

/**
 * Reverse ring order where a polygon is wound the wrong way round.
 *
 * Shapefiles use the ESRI convention (clockwise exterior rings). d3-geo reads
 * GeoJSON as SPHERICAL geometry, where that winding means "the whole globe
 * except this shape". A single mis-wound polygon therefore reports an area of
 * 4π steradians and bounds of the entire earth, which makes `fitExtent`
 * collapse the projection to its clip square — the map renders as a grey
 * rectangle with no coastlines.
 *
 * The test is the area itself rather than a signed-area convention: any
 * polygon covering more than half the sphere is inside-out, whichever way the
 * source happened to wind it. That makes this idempotent — running it on
 * already-correct geometry changes nothing.
 *
 * Turf's point-in-polygon is planar and ignores winding, so locate() was never
 * affected by this; only rendering was.
 */
function rewindRings(rings: Position[][]): Position[][] {
  const area = geoArea({ type: 'Polygon', coordinates: rings })
  if (area <= HALF_SPHERE) return rings
  return rings.map((ring) => [...ring].reverse())
}

export function rewind<G extends Geometry>(geometry: G): G {
  if (geometry.type === 'Polygon') {
    const g = geometry as Polygon
    return { ...g, coordinates: rewindRings(g.coordinates) } as G
  }
  if (geometry.type === 'MultiPolygon') {
    const g = geometry as MultiPolygon
    // Each constituent polygon is tested on its own; a MultiPolygon's total
    // area would hide one bad island among many good ones.
    return { ...g, coordinates: g.coordinates.map(rewindRings) } as G
  }
  return geometry
}
