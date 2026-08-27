'use client'

import { useEffect, useRef, useState } from 'react'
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

interface Settled {
  url: string
  data?: Collection
  error?: string
}

/**
 * Fetch the geometry for one level, cached for the tab's lifetime.
 *
 * Everything that can be derived is derived rather than stored: a cache hit
 * is read during render, and `loading` is a function of the other two. That
 * leaves the effect with no synchronous setState — which is both what
 * `react-hooks/set-state-in-effect` requires and the reason a cached level
 * renders without a loading flash.
 */
export function useGeometry(level: AreaLevel, parentCode: string | null) {
  const url = geometryUrl(level, parentCode)
  const [settled, setSettled] = useState<Settled | null>(null)
  const active = useRef(url)

  useEffect(() => {
    active.current = url
    if (CACHE.has(url)) return

    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(url)
        if (!res.ok) throw new Error(`gagal memuat wilayah (${res.status})`)
        const json = (await res.json()) as Collection
        CACHE.set(url, json)
        // A slow fetch for a level the user has already left must not
        // overwrite what is now on screen.
        if (!cancelled && active.current === url) setSettled({ url, data: json })
      } catch (err) {
        if (!cancelled && active.current === url) {
          setSettled({
            url,
            error: err instanceof Error ? err.message : 'gagal memuat wilayah',
          })
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [url])

  const current = settled?.url === url ? settled : null
  const collection = CACHE.get(url) ?? current?.data ?? null
  const error = current?.error ?? null
  const loading = collection === null && error === null

  return { collection, loading, error }
}
