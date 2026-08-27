import { describe, it, expect } from 'vitest'
import { readDrill, geometryUrl } from './useDrillDown'

const sp = (q: string) => new URLSearchParams(q)

describe('readDrill', () => {
  it('defaults to the national province view', () => {
    const d = readDrill(sp(''))
    expect(d.level).toBe('province')
    expect(d.areaCode).toBeNull()
    expect(d.trail).toEqual([])
  })

  it('reads a kabupaten view', () => {
    const d = readDrill(sp('level=kabupaten&area=jawa-barat'))
    expect(d.level).toBe('kabupaten')
    expect(d.areaCode).toBe('jawa-barat')
    expect(d.trail.map((a) => a.code)).toEqual(['jawa-barat'])
  })

  it('builds a root-first trail for a kecamatan view', () => {
    const d = readDrill(sp('level=kecamatan&area=32.16'))
    expect(d.trail.map((a) => a.code)).toEqual(['jawa-barat', '32.16'])
  })

  it('falls back to national when the area does not exist', () => {
    const d = readDrill(sp('level=kabupaten&area=atlantis'))
    expect(d.level).toBe('province')
    expect(d.areaCode).toBeNull()
  })

  it('falls back to national when the level is not a level', () => {
    expect(readDrill(sp('level=kelurahan&area=32.16')).level).toBe('province')
  })

  it('falls back to national when level and area disagree', () => {
    // A province parent can only produce a kabupaten view.
    expect(readDrill(sp('level=kecamatan&area=jawa-barat')).level).toBe('province')
    expect(readDrill(sp('level=kabupaten&area=32.16')).level).toBe('province')
  })

  it('ignores a level with no area', () => {
    expect(readDrill(sp('level=kabupaten')).areaCode).toBeNull()
  })

  it('leaves other query parameters alone', () => {
    const d = readDrill(sp('level=kabupaten&area=jawa-barat&q=kaca&cust=0'))
    expect(d.areaCode).toBe('jawa-barat')
  })
})

describe('geometryUrl', () => {
  it('points at the shipped province file nationally', () => {
    expect(geometryUrl('province', null)).toBe('/geo/indonesia-provinces.json')
  })

  it('points at the per-province kabupaten slice', () => {
    expect(geometryUrl('kabupaten', 'jawa-barat')).toBe('/geo/kab/jawa-barat.json')
  })

  it('points at the per-kabupaten kecamatan slice', () => {
    expect(geometryUrl('kecamatan', '32.16')).toBe('/geo/kec/32.16.json')
  })
})
