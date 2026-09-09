import { describe, it, expect } from 'vitest'
import { allIslands, islandByCode, islandOf } from './islands'
import { childrenOf } from './areas'

// childrenOf(null) is the 38 provinces shipped in public/geo/index.json.
const PROVINCES = childrenOf(null).map((a) => a.code)

describe('island taxonomy', () => {
  it('claims every province exactly once', () => {
    const seen = new Map<string, string[]>()
    for (const island of allIslands()) {
      for (const code of island.provinces) {
        seen.set(code, [...(seen.get(code) ?? []), island.code])
      }
    }
    const duplicated = [...seen].filter(([, islands]) => islands.length > 1)
    expect(duplicated).toEqual([])

    const unclaimed = PROVINCES.filter((code) => !seen.has(code))
    expect(unclaimed).toEqual([])
  })

  it('names no province that does not exist', () => {
    const known = new Set(PROVINCES)
    const invented = allIslands()
      .flatMap((i) => i.provinces)
      .filter((code) => !known.has(code))
    expect(invented).toEqual([])
  })

  it('covers all 38 provinces', () => {
    expect(allIslands().flatMap((i) => i.provinces)).toHaveLength(38)
    expect(PROVINCES).toHaveLength(38)
  })

  it('resolves an island by code', () => {
    expect(islandByCode('jawa')?.name).toBe('Jawa')
    expect(islandByCode('atlantis')).toBeNull()
  })

  it('resolves the island holding a province', () => {
    expect(islandOf('jawa-barat')?.code).toBe('jawa')
    expect(islandOf('papua-pegunungan')?.code).toBe('papua')
    expect(islandOf('atlantis')).toBeNull()
  })
})
