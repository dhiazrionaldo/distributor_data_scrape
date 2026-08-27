import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { geoArea, geoMercator, geoPath } from 'd3-geo'
import type { FeatureCollection, Geometry } from 'geojson'

const GEO = path.resolve(process.cwd(), 'public', 'geo')

function read(file: string): FeatureCollection<Geometry, Record<string, string>> {
  return JSON.parse(fs.readFileSync(path.join(GEO, file), 'utf-8'))
}

/**
 * Guards the defect that made the map render as a grey rectangle: shapefile
 * winding is inside-out for d3's spherical geometry, so a single mis-wound
 * polygon reports an area of 4pi steradians, blows the collection's bounds up
 * to the whole earth, and collapses fitExtent onto its clip square.
 *
 * Turf's point-in-polygon is planar and ignores winding, so the unit tests for
 * locate() passed throughout. Only a projection test catches this.
 */
describe('shipped geometry winding', () => {
  const files = [
    'indonesia-provinces.json',
    'kab/jawa-barat.json',
    'kab/papua-pegunungan.json',
    'kab/dki-jakarta.json',
    'kec/32.16.json',
    'kec/31.71.json',
  ]

  it.each(files)('%s has no inside-out polygon', (file) => {
    for (const f of read(file).features) {
      const area = geoArea(f)
      expect(area, `${file}: ${f.properties.name ?? f.properties.PROVINSI}`)
        .toBeLessThan(2 * Math.PI)
    }
  })

  it.each(files)('%s fills the viewport when fitted', (file) => {
    const fc = read(file)
    const projection = geoMercator().fitExtent([[8, 8], [992, 452]], fc)
    const [[x0, y0], [x1, y1]] = geoPath(projection).bounds(fc)

    // fitExtent fills whichever dimension is limiting, so a tall, narrow
    // collection is legitimately narrower than the frame. What must hold is
    // that ONE dimension is filled: a collapsed projection lands on d3's
    // 444px clip square and fills neither.
    const fill = Math.max((x1 - x0) / 984, (y1 - y0) / 444)
    expect(fill, file).toBeGreaterThan(0.99)
    expect(x0).toBeGreaterThanOrEqual(0)
    expect(x1).toBeLessThanOrEqual(1000)
  })
})
