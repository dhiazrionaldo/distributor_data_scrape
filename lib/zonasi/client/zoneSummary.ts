/**
 * What the zone summary band shows: the open zone broken into its children,
 * ranked by untapped opportunity.
 *
 * Pure — no DOM, no database, no React — so it is unit-tested directly and
 * safe to bundle for the browser. It does its own scoping from `drill`, so the
 * band and the map cannot disagree about which zone is open.
 */
import { areaByCode, childrenOf } from '@/lib/zonasi/geo/areas'
import { allIslands, islandByCode, islandOf } from '@/lib/zonasi/geo/islands'
import {
  allSalesAreas, salesAreaByCode, salesAreaOf, isJabodetabek, markerInSalesArea, kabInSalesArea,
} from '@/lib/zonasi/geo/salesAreas'
import type { SalesArea } from '@/lib/zonasi/geo/salesAreas'
import { summarize } from '@/lib/zonasi/query/summarize'
import type { AreaSummary, Marker } from '@/lib/zonasi/query/summarize'
import type { AreaLevel } from '@/lib/zonasi/types'
// Type-only: useDrillDown is a client module, and a value import would drag
// React into a node test.
import type { DrillState } from './useDrillDown'

export interface ZoneRow {
  code: string
  name: string
  kind: 'island' | 'area' | 'salesArea'
  prospects: number
  customers: number
  /** Prospects but no customers: proven demand, no MGF presence. */
  whitespace: boolean
  /** prospects / max prospects across the rows; 0 when every row is 0. */
  share: number
}

/** A way of dividing the open scope. Every one of them divides it
 *  exhaustively, which is what lets the header's totals equal the sum of the
 *  chips below it whichever is selected. */
export interface Grouping {
  code: 'area' | 'pulau' | 'provinsi' | 'jabodetabek'
  label: string
}

export interface ZoneSummary {
  title: string
  levelNoun: string
  totals: { prospects: number; customers: number; coverage: number }
  rows: ZoneRow[]
  /** Empty when there is nothing to choose, so the toggle is not rendered. */
  groupings: Grouping[]
  grouping: Grouping['code'] | null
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

/** Count markers into buckets, dropping the ones no polygon claimed. */
function tally(
  markers: Marker[], bucketOf: (m: Marker) => string | null,
): Map<string, { customers: number; prospects: number }> {
  const counts = new Map<string, { customers: number; prospects: number }>()
  for (const m of markers) {
    // A marker no polygon claimed cannot move a territory.
    if (m.located === 'none') continue
    const bucket = bucketOf(m)
    if (!bucket) continue
    const c = counts.get(bucket) ?? { customers: 0, prospects: 0 }
    if (m.kind === 'customer') c.customers += 1
    else c.prospects += 1
    counts.set(bucket, c)
  }
  return counts
}

function rowOf(
  code: string, name: string, kind: ZoneRow['kind'],
  c: { customers: number; prospects: number } | undefined,
): ZoneRow {
  const n = c ?? { customers: 0, prospects: 0 }
  return {
    code, name, kind,
    prospects: n.prospects,
    customers: n.customers,
    whitespace: n.prospects > 0 && n.customers === 0,
    share: 0,
  }
}

/** Roll the whole country up to the four sales areas. */
function salesAreaRows(markers: Marker[]): ZoneRow[] {
  const counts = tally(markers, (m) => salesAreaOf(m.provinceCode)?.code ?? null)
  return allSalesAreas().map((a) => rowOf(a.code, a.name, 'salesArea', counts.get(a.code)))
}

/**
 * Area 1, split the way the business thinks of it.
 *
 * Both halves, always: without "Luar Jabodetabek" this grouping would not be
 * exhaustive and the header would disagree with its own chips. The rejected
 * alternative was a Jabodetabek chip beside DKI, Jabar and Banten — which
 * counts every DKI marker twice.
 */
function jabodetabekRows(markers: Marker[], area: SalesArea): ZoneRow[] {
  const inArea = markers.filter((m) => area.provinces.includes(m.provinceCode))
  const counts = tally(inArea, (m) => (isJabodetabek(m) ? 'jabodetabek' : 'luar-jabodetabek'))
  return [
    rowOf('jabodetabek', 'Jabodetabek', 'salesArea', counts.get('jabodetabek')),
    rowOf('luar-jabodetabek', 'Luar Jabodetabek', 'salesArea', counts.get('luar-jabodetabek')),
  ]
}

/** The kabupaten that belong to one half of Area 1, as real Area records. */
function halfKabupaten(area: SalesArea) {
  return area.provinces
    .flatMap((p) => childrenOf(p))
    .filter((c) => kabInSalesArea(c.code, c.parentCode ?? null, area))
}

/**
 * Map-shaped summaries (bin, presence) of the kabupaten of one half of Area 1.
 *
 * Exists because summarize(markers, 'kabupaten', null) enumerates the 38
 * provinces, not kabupaten; a half crosses three provinces, so it has no single
 * parent to ask for. Shares halfKabupaten with the band's rows.
 */
export function summarizeHalfKabupaten(markers: Marker[], area: SalesArea): AreaSummary[] {
  const wanted = new Set(halfKabupaten(area).map((c) => c.code))
  return area.provinces
    .flatMap((p) => summarize(markers, 'kabupaten', p))
    .filter((a) => wanted.has(a.code))
}

/** The kabupaten of one half of Area 1, as its own list. */
function salesAreaKabRows(markers: Marker[], area: SalesArea): ZoneRow[] {
  const inHalf = markers.filter((m) => markerInSalesArea(m, area))
  // A located marker with a province but a null kabCode would be counted in
  // Area 1's Jabodetabek chip (decided by province) yet dropped from these rows,
  // which tally by kabCode. locate() never produces such a marker today; this is
  // the one gap in the exhaustiveness claim, written down rather than left silent.
  const counts = tally(inHalf, (m) => m.kabCode)
  // Enumerate the real children, not the keys that happen to hold a marker:
  // an empty kabupaten is information, not absence of data.
  return halfKabupaten(area).map((c) => rowOf(c.code, c.name, 'area', counts.get(c.code)))
}

/** The member provinces of one sales area. */
function salesAreaProvinceRows(markers: Marker[], area: SalesArea): ZoneRow[] {
  const inArea = new Set(area.provinces)
  return summarize(markers, 'province', null)
    .filter((a) => inArea.has(a.code))
    .map(toRow)
}

/** Roll the whole country up to the seven islands. */
function islandRows(markers: Marker[]): ZoneRow[] {
  const counts = tally(markers, (m) => islandOf(m.provinceCode)?.code ?? null)
  return allIslands().map((i) => rowOf(i.code, i.name, 'island', counts.get(i.code)))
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
  let groupings: Grouping[] = []
  let grouping: Grouping['code'] | null = null

  const salesArea = drill.salesAreaCode ? salesAreaByCode(drill.salesAreaCode) : null

  if (drill.areaCode !== null) {
    rows = summarize(markers, drill.level, drill.areaCode).map(toRow)
    title = areaByCode(drill.areaCode)?.name ?? 'Indonesia'
    levelNoun = LEVEL_NOUN[drill.level]
  } else if (salesArea?.parent) {
    // One half of Area 1: its children are kabupaten, not provinces, because
    // Jabodetabek crosses three of them.
    rows = salesAreaKabRows(markers, salesArea)
    title = salesArea.name
    levelNoun = LEVEL_NOUN.kabupaten
  } else if (salesArea) {
    const split = drill.grouping === 'jabodetabek' && salesArea.code === 'area-1'
    rows = split
      ? jabodetabekRows(markers, salesArea)
      : salesAreaProvinceRows(markers, salesArea)
    title = salesArea.name
    levelNoun = split ? 'Bagian' : LEVEL_NOUN.province
    // Offered only where a second way of dividing exists.
    if (salesArea.code === 'area-1') {
      groupings = [
        { code: 'provinsi', label: 'Provinsi' },
        { code: 'jabodetabek', label: 'Jabodetabek' },
      ]
      grouping = split ? 'jabodetabek' : 'provinsi'
    }
  } else if (drill.islandCode !== null) {
    const island = islandByCode(drill.islandCode)
    const inIsland = new Set(island?.provinces ?? [])
    rows = summarize(markers, 'province', null)
      .filter((a) => inIsland.has(a.code))
      .map(toRow)
    title = island?.name ?? 'Indonesia'
    levelNoun = LEVEL_NOUN.province
  } else {
    const byIsland = drill.grouping === 'pulau'
    rows = byIsland ? islandRows(markers) : salesAreaRows(markers)
    title = 'Indonesia'
    levelNoun = byIsland ? 'Pulau' : 'Area'
    groupings = [
      { code: 'area', label: 'Area' },
      { code: 'pulau', label: 'Pulau' },
    ]
    grouping = byIsland ? 'pulau' : 'area'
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
    groupings,
    grouping,
  }
}
