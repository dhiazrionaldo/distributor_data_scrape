'use client'

import { useCallback, useMemo, useState } from 'react'
import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import type { ZonesPayload } from '@/lib/zonasi/query/zones'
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
  kind: 'province' | 'marker'
  id: string
}

export interface Filters {
  customer: boolean
  prospect: boolean
  kinds: PlaceKind[]
  province: string | null
  query: string
}

export function useZonasiState() {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()

  const filters = useMemo<Filters>(() => ({
    customer: params.get('cust') !== '0',
    prospect: params.get('pros') !== '0',
    kinds: (params.get('kind')?.split(',').filter(Boolean) ?? []) as PlaceKind[],
    province: params.get('prov'),
    query: params.get('q') ?? '',
  }), [params])

  const selection = useMemo<Selection | null>(() => {
    const sel = params.get('sel')
    if (!sel) return null
    const idx = sel.indexOf(':')
    if (idx === -1) return null
    const kind = sel.slice(0, idx)
    if (kind !== 'province' && kind !== 'marker') return null
    return { kind, id: sel.slice(idx + 1) }
  }, [params])

  const patch = useCallback((next: Record<string, string | null>) => {
    const sp = new URLSearchParams(params.toString())
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === '') sp.delete(k)
      else sp.set(k, v)
    }
    // replace, not push — filter fiddling should not fill the back stack.
    const qs = sp.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }, [params, pathname, router])

  return { filters, selection, patch }
}
