'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FeatureCollection, Geometry } from 'geojson'
import { areaByCode, ancestorsOf, childLevel } from '@/lib/zonasi/geo/areas'
import { islandByCode, islandOf, type IslandCode } from '@/lib/zonasi/geo/islands'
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
  | { kind: 'area'; area: Area }

export function crumbName(c: Crumb): string {
  return c.kind === 'island' ? c.name : c.area.name
}

export interface DrillState {
  level: AreaLevel
  /** The PARENT whose children are on screen. null = national or island. */
  areaCode: string | null
  /**
   * The island framing the view. Explicit in the URL only when no area is
   * drilled; below that it is derived from the drilled area's province
   * ancestor, because two sources for one fact is a way for them to disagree.
   */
  islandCode: IslandCode | null
  /** Root-first, island included; [] nationally. */
  trail: Crumb[]
}

const NATIONAL: DrillState = {
  level: 'province', areaCode: null, islandCode: null, trail: [],
}

function islandCrumb(code: IslandCode, name: string): Crumb {
  return { kind: 'island', code, name }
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
  const rawLevel = params.get('level')
  const areaCode = params.get('area')
  const drilled = Boolean(rawLevel && rawLevel !== 'province' && areaCode)

  if (!drilled) {
    // The island is a real view of its own, one step below the nation.
    const island = islandByCode(params.get('island') ?? '')
    if (!island) return NATIONAL
    return {
      level: 'province',
      areaCode: null,
      islandCode: island.code,
      trail: [islandCrumb(island.code, island.name)],
    }
  }

  const parent = areaByCode(areaCode!)
  if (!parent) return NATIONAL

  // The level must be exactly what this parent can contain.
  if (childLevel(parent.level) !== rawLevel) return NATIONAL

  const areas = [...ancestorsOf(areaCode!), parent]
  // ancestorsOf is root-first, so the province is the first entry — or the
  // parent itself, when a province is what was drilled.
  const island = islandOf(areas[0].code)

  return {
    level: rawLevel as AreaLevel,
    areaCode,
    islandCode: island?.code ?? null,
    trail: [
      ...(island ? [islandCrumb(island.code, island.name)] : []),
      ...areas.map((area): Crumb => ({ kind: 'area', area })),
    ],
  }
}

export function geometryUrl(level: AreaLevel, parentCode: string | null): string {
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
export function useGeometry(level: AreaLevel, parentCode: string | null) {
  const url = geometryUrl(level, parentCode)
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
