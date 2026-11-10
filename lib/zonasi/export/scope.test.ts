import { describe, it, expect } from 'vitest'
import { scopeProvinces } from './scope'
import { allProvinces } from '@/lib/zonasi/provinces'
import { islandByCode } from '@/lib/zonasi/geo/islands'
import type { DrillState } from '@/lib/zonasi/client/useDrillDown'

const drill = (over: Partial<DrillState> = {}): DrillState => ({
  level: 'province', areaCode: null, islandCode: null, salesAreaCode: null, grouping: 'area', trail: [], ...over,
})

describe('scopeProvinces', () => {
  // The dialog lists provinces from the area index to keep 865 KB of province
  // geometry out of the browser bundle. That only holds while the two agree.
  it('covers exactly the provinces the province table knows', () => {
    expect(scopeProvinces(drill()).sort())
      .toEqual(allProvinces().map((p) => p.code).sort())
  })

  it('offers every province at the national view', () => {
    expect(scopeProvinces(drill())).toHaveLength(allProvinces().length)
  })

  it('offers an island its own provinces', () => {
    expect(scopeProvinces(drill({ islandCode: 'jawa' })))
      .toEqual(islandByCode('jawa')!.provinces)
  })

  // `level` is the level ON SCREEN, so a drilled province shows kabupaten.
  it('offers the open province when a province is drilled', () => {
    expect(scopeProvinces(drill({ level: 'kabupaten', areaCode: 'jawa-barat' })))
      .toEqual(['jawa-barat'])
  })

  it('climbs to the province when a kabupaten is drilled', () => {
    expect(scopeProvinces(drill({ level: 'kecamatan', areaCode: '32.73' })))
      .toEqual(['jawa-barat'])
  })

  it('falls back to every province when the area code is unknown', () => {
    expect(scopeProvinces(drill({ level: 'kecamatan', areaCode: 'nowhere' })))
      .toHaveLength(allProvinces().length)
  })
})
