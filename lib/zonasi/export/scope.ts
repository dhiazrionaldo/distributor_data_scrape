/**
 * Which provinces the export dialog ticks when it opens.
 *
 * The dialog's own list wins once the user touches it — this only decides
 * where it starts, which is wherever the map already is.
 */
import { areaByCode, ancestorsOf, childrenOf } from '@/lib/zonasi/geo/areas'
import { islandByCode } from '@/lib/zonasi/geo/islands'
import { salesAreaByCode } from '@/lib/zonasi/geo/salesAreas'
import type { DrillState } from '@/lib/zonasi/client/useDrillDown'
import type { ProvinceCode } from '@/lib/zonasi/types'

/**
 * Read from the area index, not from provinces.ts.
 *
 * Both list the same 38 provinces (pinned by a test), but provinces.ts parses
 * indonesia-provinces.json — 865 KB of geometry. This module is imported by
 * the client, and the area index is already in that bundle.
 */
function everyProvince(): ProvinceCode[] {
  return childrenOf(null).map((a) => a.code)
}

export function scopeProvinces(drill: DrillState): ProvinceCode[] {
  if (drill.areaCode === null) {
    // Before the island, matching the precedence everywhere else. The export is
    // province-granular, so a half of Area 1 ticks the provinces it draws from.
    const salesArea = drill.salesAreaCode ? salesAreaByCode(drill.salesAreaCode) : null
    if (salesArea) return [...salesArea.provinces]
    const island = drill.islandCode ? islandByCode(drill.islandCode) : null
    return island ? island.provinces : everyProvince()
  }
  const area = areaByCode(drill.areaCode)
  if (!area) return everyProvince()
  if (area.level === 'province') return [area.code]
  // Root-first, so the first ancestor of a kabupaten or kecamatan is its province.
  const province = ancestorsOf(area.code)[0]
  return province ? [province.code] : everyProvince()
}
