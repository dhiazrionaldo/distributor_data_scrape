'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { FeatureCollection, Geometry } from 'geojson'
import { areaByCode, ancestorsOf, childLevel } from '@/lib/zonasi/geo/areas'
import type { Area, AreaLevel } from '@/lib/zonasi/types'

export interface DrillState {
  level: AreaLevel
  /** The PARENT whose children are on screen. null = national. */
  areaCode: string | null
  /** Root-first ancestors plus the parent itself; [] nationally. */
  trail: Area[]
}

const NATIONAL: DrillState = { level: 'province', areaCode: null, trail: [] }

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
  if (!rawLevel || rawLevel === 'province' || !areaCode) return NATIONAL

  const parent = areaByCode(areaCode)
  if (!parent) return NATIONAL

  // The level must be exactly what this parent can contain.
  if (childLevel(parent.level) !== rawLevel) return NATIONAL

  return {
    level: rawLevel as AreaLevel,
    areaCode,
    trail: [...ancestorsOf(areaCode), parent],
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
 */
const CACHE = new Map<string, Collection>()

/** Exposed for tests; not part of the component contract. */
export function clearGeometryCache(): void {
  CACHE.clear()
}

export function useGeometry(level: AreaLevel, parentCode: string | null) {
  const url = geometryUrl(level, parentCode)
  const [collection, setCollection] = useState<Collection | null>(
    () => CACHE.get(url) ?? null,
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const active = useRef(url)

  const load = useCallback(async (target: string) => {
    const hit = CACHE.get(target)
    if (hit) {
      setCollection(hit)
      setError(null)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(target)
      if (!res.ok) throw new Error(`gagal memuat wilayah (${res.status})`)
      const json = (await res.json()) as Collection
      CACHE.set(target, json)
      // A slow fetch for a level the user has already left must not overwrite
      // what is now on screen.
      if (active.current === target) setCollection(json)
    } catch (err) {
      if (active.current === target) {
        setError(err instanceof Error ? err.message : 'gagal memuat wilayah')
      }
    } finally {
      if (active.current === target) setLoading(false)
    }
  }, [])

  useEffect(() => {
    active.current = url
    void load(url)
  }, [url, load])

  return { collection, loading, error }
}
