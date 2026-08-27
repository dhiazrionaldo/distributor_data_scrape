import { describe, it, expect } from 'vitest'
import { locate } from './locate'
import { areaByCode } from './areas'

describe('locate', () => {
  it('places Monas in DKI Jakarta', () => {
    const r = locate(106.8272, -6.1754)
    expect(r.located).toBe('exact')
    expect(r.provinceCode).toBe('dki-jakarta')
    expect(r.kabCode).not.toBeNull()
    expect(r.kecCode).not.toBeNull()
  })

  it('places Gedung Sate in Kota Bandung, Jawa Barat', () => {
    const r = locate(107.6186, -6.9025)
    expect(r.provinceCode).toBe('jawa-barat')
    expect(r.located).toBe('exact')
  })

  it('distinguishes Bekasi from Jakarta', () => {
    // The bug this fixes: a Bekasi business found by a "DKI Jakarta" query
    // used to be filed under Jakarta.
    const bekasi = locate(107.0, -6.24)
    expect(bekasi.provinceCode).toBe('jawa-barat')
  })

  it('places a Surabaya point in Jawa Timur', () => {
    const r = locate(112.7521, -7.2575)
    expect(r.provinceCode).toBe('jawa-timur')
  })

  it('places a Jayapura point in Papua, not a neighbouring Papua province', () => {
    const r = locate(140.7181, -2.5337)
    expect(r.provinceCode).toBe('papua')
  })

  it('returns none for a point far out at sea', () => {
    // Middle of the Indian Ocean, ~1000km from land.
    const r = locate(100.0, -20.0)
    expect(r.located).toBe('none')
    expect(r.provinceCode).toBeNull()
    expect(r.kabCode).toBeNull()
    expect(r.kecCode).toBeNull()
  })

  it('returns none for a point outside Indonesia entirely', () => {
    const r = locate(103.8198, 1.3521) // Singapore
    expect(r.provinceCode).toBeNull()
  })

  it('fills all three levels consistently when exact', () => {
    const r = locate(106.8272, -6.1754)
    expect(r.kecCode!.startsWith(r.kabCode!)).toBe(true)
  })

  it('keeps the province consistent with the kabupaten it reports', () => {
    // The invariant the bottom-up design exists to guarantee: the breadcrumb
    // province must be the parent of the kabupaten the marker sits in.
    for (const [lng, lat] of [
      [106.8272, -6.1754], [107.6186, -6.9025], [112.7521, -7.2575],
      [140.7181, -2.5337], [104.0305, 1.1301], [98.6785, 3.5952],
    ]) {
      const r = locate(lng, lat)
      expect(r.kabCode, `${lng},${lat}`).not.toBeNull()
      expect(areaByCode(r.kabCode!)!.parentCode).toBe(r.provinceCode)
    }
  })

  it('keeps the kecamatan under the kabupaten it reports', () => {
    const r = locate(106.8272, -6.1754)
    expect(areaByCode(r.kecCode!)!.parentCode).toBe(r.kabCode)
  })

  it('recovers a point just offshore as nearest', () => {
    const r = locate(112.7250, -7.1950) // Surabaya harbour water
    expect(r.located).toBe('nearest')
    expect(r.provinceCode).toBe('jawa-timur')
  })

  it('is deterministic', () => {
    const a = locate(106.8272, -6.1754)
    const b = locate(106.8272, -6.1754)
    expect(a).toEqual(b)
  })
})
