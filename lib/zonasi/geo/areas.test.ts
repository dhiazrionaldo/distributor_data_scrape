import { describe, it, expect } from 'vitest'
import {
  allAreas, areaByCode, childrenOf, ancestorsOf, childLevel,
} from './areas'

describe('allAreas', () => {
  it('loads all three levels', () => {
    const counts = { province: 0, kabupaten: 0, kecamatan: 0 }
    for (const a of allAreas()) counts[a.level]++
    expect(counts).toEqual({ province: 38, kabupaten: 514, kecamatan: 7267 })
  })

  it('has unique codes', () => {
    const codes = allAreas().map((a) => a.code)
    expect(new Set(codes).size).toBe(codes.length)
  })

  it('gives every area a well-formed bbox', () => {
    for (const a of allAreas()) {
      const [w, s, e, n] = a.bbox
      expect(w, a.code).toBeLessThan(e)
      expect(s, a.code).toBeLessThan(n)
    }
  })

  it('has no orphans', () => {
    const codes = new Set(allAreas().map((a) => a.code))
    const orphans = allAreas()
      .filter((a) => a.parentCode !== null && !codes.has(a.parentCode))
      .map((a) => a.code)
    expect(orphans).toEqual([])
  })
})

describe('hierarchy', () => {
  it('keeps the six Papua provinces distinct with their own regencies', () => {
    // The trap: KODE_PROV gives 91 to four of these. Parent must come from
    // the province NAME, so each keeps its own children.
    const papua = allAreas().filter(
      (a) => a.level === 'province' && a.name.startsWith('Papua'),
    )
    expect(papua).toHaveLength(6)
    for (const p of papua) {
      expect(childrenOf(p.code).length, p.code).toBeGreaterThan(0)
    }
  })

  it('puts Tolikara under Papua Pegunungan, not Papua', () => {
    // 91.14 and 91.03 share a KODE_PROV prefix but different provinces.
    expect(areaByCode('91.14')!.parentCode).toBe('papua-pegunungan')
    expect(areaByCode('91.03')!.parentCode).toBe('papua')
  })

  it('returns provinces for a null parent', () => {
    const roots = childrenOf(null)
    expect(roots).toHaveLength(38)
    expect(roots.every((a) => a.level === 'province')).toBe(true)
  })

  it('walks ancestors root-first', () => {
    const kec = allAreas().find((a) => a.level === 'kecamatan')!
    const chain = ancestorsOf(kec.code)
    expect(chain).toHaveLength(2)
    expect(chain[0].level).toBe('province')
    expect(chain[1].level).toBe('kabupaten')
  })

  it('terminates every chain at a province', () => {
    for (const a of allAreas().filter((x) => x.level === 'kecamatan').slice(0, 200)) {
      const chain = ancestorsOf(a.code)
      expect(chain[0]?.level, a.code).toBe('province')
    }
  })

  it('returns an empty ancestor list for a province', () => {
    expect(ancestorsOf('jawa-barat')).toEqual([])
  })

  it('returns null for an unknown code', () => {
    expect(areaByCode('nowhere')).toBeNull()
    expect(childrenOf('nowhere')).toEqual([])
  })
})

describe('childLevel', () => {
  it('steps down one level and stops at kecamatan', () => {
    expect(childLevel('province')).toBe('kabupaten')
    expect(childLevel('kabupaten')).toBe('kecamatan')
    expect(childLevel('kecamatan')).toBeNull()
  })
})
