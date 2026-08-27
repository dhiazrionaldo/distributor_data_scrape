import { describe, it, expect } from 'vitest'
import type { FeatureCollection, Geometry } from 'geojson'
import {
  buildProjection, buildProjectionFor, codeOfFeature, nameOfFeature,
} from './projection'

describe('buildProjection', () => {
  it('places Jakarta inside the viewport', () => {
    const { project } = buildProjection(1000, 500)
    const [x, y] = project(106.8, -6.2)!
    expect(x).toBeGreaterThan(0)
    expect(x).toBeLessThan(1000)
    expect(y).toBeGreaterThan(0)
    expect(y).toBeLessThan(500)
  })

  it('places Papua east of Sumatra', () => {
    const { project } = buildProjection(1000, 500)
    const papua = project(140.7, -2.5)!
    const medan = project(98.7, 3.6)!
    expect(papua[0]).toBeGreaterThan(medan[0])
  })

  it('renders a non-empty path for every province', () => {
    const { path, features } = buildProjection(1000, 500)
    expect(features).toHaveLength(38)
    for (const f of features) {
      const d = path(f)
      expect(d, `empty path for ${f.properties.PROVINSI}`).toBeTruthy()
    }
  })

  it('gives every feature a province code matching the vocabulary', async () => {
    const { allProvinces } = await import('@/lib/zonasi/provinces')
    const { features, codeOf } = buildProjection(1000, 500)
    const known = new Set(allProvinces().map((p) => p.code))
    for (const f of features) {
      expect(known.has(codeOf(f)), `unknown code for ${f.properties.PROVINSI}`).toBe(true)
    }
  })
})

describe('buildProjectionFor', () => {
  const square: FeatureCollection<Geometry, Record<string, string>> = {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: { code: '32.16', name: 'Kab. Bekasi', parentCode: 'jawa-barat' },
      geometry: {
        type: 'Polygon',
        coordinates: [[[106, -6], [107, -6], [107, -7], [106, -7], [106, -6]]],
      },
    }],
  }

  it('fits an arbitrary collection to the viewport', () => {
    const p = buildProjectionFor(square, 1000, 460)
    const pt = p.project(106.5, -6.5)!
    expect(pt[0]).toBeGreaterThan(0)
    expect(pt[0]).toBeLessThan(1000)
    expect(pt[1]).toBeGreaterThan(0)
    expect(pt[1]).toBeLessThan(460)
  })

  it('emits a non-empty path', () => {
    const p = buildProjectionFor(square, 1000, 460)
    expect(p.path(square.features[0])).toMatch(/^M/)
  })

  it('fills the frame with a single province slice', async () => {
    const { default: jabar } = await import('@/public/geo/kab/jawa-barat.json')
    const fc = jabar as unknown as FeatureCollection<Geometry, Record<string, string>>
    const p = buildProjectionFor(fc, 1000, 460)
    // Bandung sits inside Jawa Barat, so it must land inside the frame.
    const pt = p.project(107.6186, -6.9025)!
    expect(pt[0]).toBeGreaterThan(0)
    expect(pt[0]).toBeLessThan(1000)
    // Jakarta is outside Jawa Barat and must land outside it.
    const jkt = p.project(106.8272, -6.1754)!
    expect(jkt[1]).toBeLessThan(pt[1])
  })
})

describe('codeOfFeature', () => {
  it('slugifies the province name at province level', () => {
    expect(codeOfFeature({ properties: { PROVINSI: 'Jawa Barat' } }, 'province'))
      .toBe('jawa-barat')
  })

  it('separates the Papua provinces the KODE_PROV column merges', () => {
    const a = codeOfFeature({ properties: { PROVINSI: 'Papua' } }, 'province')
    const b = codeOfFeature({ properties: { PROVINSI: 'Papua Pegunungan' } }, 'province')
    expect(a).not.toBe(b)
  })

  it('uses the normalised code below province level', () => {
    expect(codeOfFeature({ properties: { code: '32.16' } }, 'kabupaten')).toBe('32.16')
    expect(codeOfFeature({ properties: { code: '32.16.05' } }, 'kecamatan')).toBe('32.16.05')
  })
})

describe('nameOfFeature', () => {
  it('reads the right column per level', () => {
    expect(nameOfFeature({ properties: { PROVINSI: 'Bali' } }, 'province')).toBe('Bali')
    expect(nameOfFeature({ properties: { name: 'Kab. Bekasi' } }, 'kabupaten'))
      .toBe('Kab. Bekasi')
    expect(nameOfFeature({ properties: { name: 'Binawidya' } }, 'kecamatan'))
      .toBe('Binawidya')
  })
})
