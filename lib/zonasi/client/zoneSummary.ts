/**
 * What the zone summary band shows: the open zone broken into its children,
 * ranked by untapped opportunity.
 *
 * Pure — no DOM, no database, no React — so it is unit-tested directly and
 * safe to bundle for the browser. It does its own scoping from `drill`, so the
 * band and the map cannot disagree about which zone is open.
 */
import { areaByCode } from '@/lib/zonasi/geo/areas'
import { allIslands, islandByCode, islandOf } from '@/lib/zonasi/geo/islands'
import { summarize } from '@/lib/zonasi/query/summarize'
import type { AreaSummary, Marker } from '@/lib/zonasi/query/summarize'
import type { AreaLevel } from '@/lib/zonasi/types'
// Type-only: useDrillDown is a client module, and a value import would drag
// React into a node test.
import type { DrillState } from './useDrillDown'

export interface ZoneRow {
  code: string
  name: string
  kind: 'island' | 'area'
  prospects: number
  customers: number
  /** Prospects but no customers: proven demand, no MGF presence. */
  whitespace: boolean
  /** prospects / max prospects across the rows; 0 when every row is 0. */
  share: number
}

export interface ZoneSummary {
  title: string
  levelNoun: string
  totals: { prospects: number; customers: number; coverage: number }
  rows: ZoneRow[]
}

const LEVEL_NOUN: Record<AreaLevel, string> = {
  province: 'Provinsi',
  kabupaten: 'Kabupaten/Kota',
  kecamatan: 'Kecamatan',
}

/**
 * Untapped opportunity first — the same ranking the zone shading encodes.
 *
 * Empty areas are kept, at the bottom: an area with no prospects is
 * information, not absence of data.
 */
function byOpportunity(a: ZoneRow, b: ZoneRow): number {
  if (b.prospects !== a.prospects) return b.prospects - a.prospects
  if (b.customers !== a.customers) return b.customers - a.customers
  return a.name.localeCompare(b.name, 'id')
}

function toRow(a: AreaSummary): ZoneRow {
  return {
    code: a.code,
    name: a.name,
    kind: 'area',
    prospects: a.prospects,
    customers: a.customers,
    whitespace: a.whitespace,
    share: 0,
  }
}

/** Roll the whole country up to the seven islands. */
function islandRows(markers: Marker[]): ZoneRow[] {
  const counts = new Map<string, { customers: number; prospects: number }>()

  for (const m of markers) {
    // A marker no polygon claimed cannot move a territory.
    if (m.located === 'none') continue
    const island = islandOf(m.provinceCode)
    if (!island) continue
    const c = counts.get(island.code) ?? { customers: 0, prospects: 0 }
    if (m.kind === 'customer') c.customers += 1
    else c.prospects += 1
    counts.set(island.code, c)
  }

  return allIslands().map((island) => {
    const c = counts.get(island.code) ?? { customers: 0, prospects: 0 }
    return {
      code: island.code,
      name: island.name,
      kind: 'island',
      prospects: c.prospects,
      customers: c.customers,
      whitespace: c.prospects > 0 && c.customers === 0,
      share: 0,
    }
  })
}

export function buildZoneSummary({
  markers, drill,
}: {
  markers: Marker[]
  drill: DrillState
}): ZoneSummary {
  let rows: ZoneRow[]
  let title: string
  let levelNoun: string

  if (drill.areaCode !== null) {
    rows = summarize(markers, drill.level, drill.areaCode).map(toRow)
    title = areaByCode(drill.areaCode)?.name ?? 'Indonesia'
    levelNoun = LEVEL_NOUN[drill.level]
  } else if (drill.islandCode !== null) {
    const island = islandByCode(drill.islandCode)
    const inIsland = new Set(island?.provinces ?? [])
    rows = summarize(markers, 'province', null)
      .filter((a) => inIsland.has(a.code))
      .map(toRow)
    title = island?.name ?? 'Indonesia'
    levelNoun = LEVEL_NOUN.province
  } else {
    rows = islandRows(markers)
    title = 'Indonesia'
    levelNoun = 'Pulau'
  }

  rows.sort(byOpportunity)

  // Relative to the largest row on screen, not to bins.ts: bins are defined
  // per AreaLevel and no island level exists, and a fixed scale would flatten
  // every row to the same width at kecamatan level, where the band is most
  // needed.
  const peak = rows.reduce((n, r) => Math.max(n, r.prospects), 0)
  for (const r of rows) r.share = peak === 0 ? 0 : r.prospects / peak

  // Summed from the rows, never from a separate query, so the header always
  // reconciles with the strip beside it.
  const prospects = rows.reduce((n, r) => n + r.prospects, 0)
  const customers = rows.reduce((n, r) => n + r.customers, 0)
  const found = prospects + customers

  return {
    title,
    levelNoun,
    totals: {
      prospects,
      customers,
      coverage: found === 0 ? 0 : Math.round((customers / found) * 100),
    },
    rows,
  }
}
