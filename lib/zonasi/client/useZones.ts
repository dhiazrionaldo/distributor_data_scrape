'use client'

import { useCallback, useMemo, useState } from 'react'
import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import type { ZonesPayload } from '@/lib/zonasi/query/summarize'
import type { PlaceKind } from '@/lib/zonasi/types'

/**
 * Holds the zone payload.
 *
 * Initial data is rendered on the server and passed in, so there is no fetch
 * on mount — no loading flash, no client waterfall, and no setState inside an
 * effect. `refresh` re-fetches on demand, which is always user-initiated.
 */
export function useZones(initialData: ZonesPayload) {
  const [data, setData] = useState<ZonesPayload>(initialData)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/zones', { cache: 'no-store' })
      if (!res.ok) throw new Error(`gagal memuat data (${res.status})`)
      setData((await res.json()) as ZonesPayload)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  return { data, loading, error, refresh }
}

export interface Selection {
  kind: 'area' | 'marker'
  id: string
}

export interface Filters {
  customer: boolean
  prospect: boolean
  /** Origin toggles. Absent param means on. */
  erp: boolean
  visit: boolean
  manual: boolean
  scrape: boolean
  kinds: PlaceKind[]
  province: string | null
  query: string
  /** Show only areas with prospects and no customers. */
  whitespaceOnly: boolean
}

export function useZonasiState() {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()

  const filters = useMemo<Filters>(() => ({
    // Category controls are retired. Old URLs must not hide points through
    // a filter that the user can no longer see or change.
    customer: true,
    prospect: true,
    erp: params.get('erp') !== '0',
    visit: params.get('visit') !== '0',
    manual: params.get('manual') !== '0',
    scrape: params.get('scrape') !== '0',
    kinds: (params.get('kind')?.split(',').filter(Boolean) ?? []) as PlaceKind[],
    province: params.get('prov'),
    query: params.get('q') ?? '',
    whitespaceOnly: params.get('ws') === '1',
  }), [params])

  const selection = useMemo<Selection | null>(() => {
    const sel = params.get('sel')
    if (!sel) return null
    const idx = sel.indexOf(':')
    if (idx === -1) return null
    const kind = sel.slice(0, idx)
    if (kind !== 'area' && kind !== 'marker') return null
    return { kind, id: sel.slice(idx + 1) }
  }, [params])

  /**
   * Filter changes replace; drilling pushes.
   *
   * The back button must climb the drill-down — that is what a user expects
   * after clicking into a province — but it must not undo a checkbox.
   */
  const patch = useCallback((
    next: Record<string, string | null>,
    mode: 'push' | 'replace' = 'replace',
  ) => {
    const sp = new URLSearchParams(params.toString())
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === '') sp.delete(k)
      else sp.set(k, v)
    }
    const qs = sp.toString()
    const href = qs ? `${pathname}?${qs}` : pathname
    if (mode === 'push') router.push(href, { scroll: false })
    else router.replace(href, { scroll: false })
  }, [params, pathname, router])

  return { filters, selection, patch }
}
