'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FeatureCollection, Geometry } from 'geojson'
import { areaByCode, ancestorsOf, childLevel } from '@/lib/zonasi/geo/areas'
import { islandByCode, islandOf, type IslandCode } from '@/lib/zonasi/geo/islands'
import {
  salesAreaByCode, salesAreaOf, isJabodetabek, type SalesAreaCode,
} from '@/lib/zonasi/geo/salesAreas'
import type { Area, AreaLevel } from '@/lib/zonasi/types'

/**
 * One step in the trail.
 *
 * An island is not an `Area` and must not be forced into one: it has no
 * parentCode, no level in LEVEL_ORDER and no geometry file. A union keeps both
 * honest, and lets one navigation function serve both.
 */
export type Crumb =
  | { kind: 'island'; code: IslandCode; name: string }
  | { kind: 'salesArea'; code: SalesAreaCode; name: string }
  | { kind: 'area'; area: Area }

export function crumbName(c: Crumb): string {
  return c.kind === 'area' ? c.area.name : c.name
}

export function crumbKey(c: Crumb): string {
  return c.kind === 'area' ? `area:${c.area.code}` : `${c.kind}:${c.code}`
}

export type GroupingCode = 'area' | 'pulau' | 'provinsi' | 'jabodetabek'

export interface DrillState {
  level: AreaLevel
  /** The PARENT whose children are on screen. null = national, island or sales area. */
  areaCode: string | null
  /**
   * The island framing the view. Explicit in the URL only when no area is
   * drilled; below that it is derived from the drilled area's province
   * ancestor, because two sources for one fact is a way for them to disagree.
   */
  islandCode: IslandCode | null
  /** The sales area framing the view. Mutually exclusive with islandCode only
   *  as an explicit URL framing; below a drill both are derived from the
   *  drilled province and both are set. */
  salesAreaCode: SalesAreaCode | null
  /** Which way the open scope is divided. Carried in the URL because it is a
   *  one-bit display choice, not a fact that can be derived from what is open. */
  grouping: GroupingCode
  /** Root-first, island or sales area included; [] nationally. */
  trail: Crumb[]
}

const NATIONAL: DrillState = {
  level: 'province', areaCode: null, islandCode: null,
  salesAreaCode: null, grouping: 'area', trail: [],
}

function islandCrumb(code: IslandCode, name: string): Crumb {
  return { kind: 'island', code, name }
}

function salesAreaCrumb(code: SalesAreaCode, name: string): Crumb {
  return { kind: 'salesArea', code, name }
}

function readGrouping(params: URLSearchParams): GroupingCode {
  const raw = params.get('grup')
  return raw === 'pulau' || raw === 'provinsi' || raw === 'jabodetabek' ? raw : 'area'
}

/**
 * The URL is the single source of truth for the drill-down, so a view is
 * linkable and the back button climbs levels.
 *
 * Every malformed combination degrades to the national view rather than
 * throwing: a shared link carrying a code that no longer exists must still
 * open the map.
 */
export function readDrill(params: URLSearchParams): DrillState {
  const grouping = readGrouping(params)
  const rawLevel = params.get('level')
  const areaCode = params.get('area')
  const drilled = Boolean(rawLevel && rawLevel !== 'province' && areaCode)
  const salesArea = salesAreaByCode(params.get('sarea') ?? '')

  if (!drilled) {
    if (salesArea) {
      // A half of Area 1 lists kabupaten directly; the four top-level areas
      // list provinces, exactly as an island does.
      const half = salesArea.parent !== null
      const parent = half ? salesAreaByCode(salesArea.parent!) : null
      return {
        level: half ? 'kabupaten' : 'province',
        areaCode: null,
        islandCode: null,
        salesAreaCode: salesArea.code,
        grouping,
        trail: [
          ...(parent ? [salesAreaCrumb(parent.code, parent.name)] : []),
          salesAreaCrumb(salesArea.code, salesArea.name),
        ],
      }
    }
    // The island is a real view of its own, one step below the nation.
    const island = islandByCode(params.get('island') ?? '')
    if (!island) return { ...NATIONAL, grouping }
    return {
      level: 'province',
      areaCode: null,
      islandCode: island.code,
      salesAreaCode: null,
      grouping,
      trail: [islandCrumb(island.code, island.name)],
    }
  }

  const parent = areaByCode(areaCode!)
  if (!parent) return { ...NATIONAL, grouping }

  // The level must be exactly what this parent can contain.
  if (childLevel(parent.level) !== rawLevel) return { ...NATIONAL, grouping }

  const areas = [...ancestorsOf(areaCode!), parent]
  // ancestorsOf is root-first, so the province is the first entry — or the
  // parent itself, when a province is what was drilled.
  const province = areas[0]

  // Arriving through Jabodetabek means the province was never a step the user
  // took, so it is replaced rather than added. Verified against the drilled
  // area, so a hand-edited URL cannot claim a route it did not take.
  const island = islandOf(province.code)
  const area = salesAreaOf(province.code)
  const viaHalf =
    salesArea?.parent === 'area-1' &&
    area?.code === 'area-1' &&
    isJabodetabek({
      provinceCode: province.code,
      kabCode: parent.level === 'kabupaten' ? parent.code : null,
    }) === (salesArea.code === 'jabodetabek')

  const head: Crumb[] =
    grouping === 'pulau'
      ? island ? [islandCrumb(island.code, island.name)] : []
      : area ? [salesAreaCrumb(area.code, area.name)] : []

  const body: Crumb[] = viaHalf
    ? [
        salesAreaCrumb(salesArea!.code, salesArea!.name),
        ...areas.slice(1).map((a): Crumb => ({ kind: 'area', area: a })),
      ]
    : areas.map((a): Crumb => ({ kind: 'area', area: a }))

  return {
    level: rawLevel as AreaLevel,
    areaCode,
    islandCode: island?.code ?? null,
    salesAreaCode: viaHalf ? salesArea!.code : area?.code ?? null,
    grouping,
    trail: [...head, ...body],
  }
}

export function geometryUrl(
  level: AreaLevel,
  parentCode: string | null,
  salesAreaCode?: SalesAreaCode | null,
): string {
  // Both halves of Area 1 read one generated collection and differ only in
  // which half is kept bright, so the two views cannot drift apart.
  const salesArea = salesAreaCode ? salesAreaByCode(salesAreaCode) : null
  // Only while nothing is drilled: `readDrill` keeps the half's code below a
  // drill, and a drilled parent must read its own geometry.
  if (parentCode === null && salesArea?.parent) return `/geo/sarea/${salesArea.parent}.json`

  if (level === 'province') return '/geo/indonesia-provinces.json'
  if (level === 'kabupaten') return `/geo/kab/${parentCode}.json`
  return `/geo/kec/${parentCode}.json`
}

export type Collection = FeatureCollection<Geometry, Record<string, string>>

/**
 * Module-level, not state: drilling back into a province already visited must
 * be instant, and boundary geometry is immutable, so there is nothing to
 * invalidate.
 *
 * It is read through useSyncExternalStore rather than during render, because
 * it is an external store in the precise sense React means: the server has no
 * access to it and can never agree with a warm client cache. Reading it
 * directly in render produced a hydration mismatch on aria-busy the moment a
 * soft navigation returned to an already-fetched level.
 */
const CACHE = new Map<string, Collection>()
const listeners = new Set<() => void>()

function emit(): void {
  for (const l of listeners) l()
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** Exposed for tests; not part of the component contract. */
export function clearGeometryCache(): void {
  CACHE.clear()
  emit()
}

/**
 * Fetch the geometry for one level, cached for the tab's lifetime.
 *
 * `loading` is derived rather than stored, and the effect contains no
 * synchronous setState — which is what `react-hooks/set-state-in-effect`
 * requires, and why an already-visited level renders with no loading flash.
 */
export function useGeometry(
  level: AreaLevel,
  parentCode: string | null,
  salesAreaCode?: SalesAreaCode | null,
) {
  const url = geometryUrl(level, parentCode, salesAreaCode)
  const [failure, setFailure] = useState<{ url: string; message: string } | null>(null)
  const active = useRef(url)

  const collection = useSyncExternalStore(
    subscribe,
    () => CACHE.get(url) ?? null,
    () => null, // The server has no cache and never will.
  )

  useEffect(() => {
    active.current = url
    if (CACHE.has(url)) return

    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(url)
        if (!res.ok) throw new Error(`gagal memuat wilayah (${res.status})`)
        CACHE.set(url, (await res.json()) as Collection)
        // A slow fetch for a level the user has already left must not
        // overwrite what is now on screen.
        if (!cancelled && active.current === url) emit()
      } catch (err) {
        if (!cancelled && active.current === url) {
          setFailure({
            url,
            message: err instanceof Error ? err.message : 'gagal memuat wilayah',
          })
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [url])

  const error = failure?.url === url ? failure.message : null
  const loading = collection === null && error === null

  return { collection, loading, error }
}
