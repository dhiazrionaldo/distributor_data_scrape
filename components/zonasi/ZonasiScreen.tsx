'use client'

import { Suspense, useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { useZones, useZonasiState } from '@/lib/zonasi/client/useZones'
import { ZonaMap } from './ZonaMap'
import { FilterRail } from './FilterRail'
import { DetailPanel } from './DetailPanel'
import { ReviewQueue } from './ReviewQueue'
import { MapModeToggle, type MapMode } from './MapModeToggle'

// Leaflet touches `window` at import time, so it must not render on the
// server. Loading it lazily also keeps the tile library out of the Zona view.
const PetaMap = dynamic(() => import('./PetaMap'), {
  ssr: false,
  loading: () => (
    <div className="p-4 text-sm text-muted-foreground">memuat peta…</div>
  ),
})

const nf = new Intl.NumberFormat('id-ID')

function relativeTime(iso: string | null): string {
  if (!iso) return 'belum pernah dipindai'
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (mins < 1) return 'baru saja'
  if (mins < 60) return `${nf.format(mins)} menit lalu`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${nf.format(hours)} jam lalu`
  return `${nf.format(Math.round(hours / 24))} hari lalu`
}

function ZonasiScreenInner() {
  const { data, loading, error, refresh } = useZones()
  const { filters, selection, patch } = useZonasiState()
  const [mode, setMode] = useState<MapMode>('zona')
  const [reviewOpen, setReviewOpen] = useState(false)

  const visibleMarkers = useMemo(() => {
    if (!data) return []
    const q = filters.query.trim().toLowerCase()
    return data.markers.filter((m) => {
      if (m.kind === 'customer' && !filters.customer) return false
      if (m.kind === 'prospect' && !filters.prospect) return false
      if (filters.province && m.provinceCode !== filters.province) return false
      if (q && !m.name.toLowerCase().includes(q)) return false
      return true
    })
  }, [data, filters])

  const selectedMarker = useMemo(
    () =>
      selection?.kind === 'marker'
        ? data?.markers.find((m) => m.id === selection.id) ?? null
        : null,
    [data, selection],
  )

  const selectedProvince = useMemo(
    () =>
      selection?.kind === 'province'
        ? data?.provinces.find((p) => p.code === selection.id) ?? null
        : null,
    [data, selection],
  )

  const provinceMarkers = useMemo(
    () =>
      selectedProvince
        ? visibleMarkers.filter((m) => m.provinceCode === selectedProvince.code)
        : [],
    [visibleMarkers, selectedProvince],
  )

  const reviewItems = useMemo(
    () => data?.markers.filter((m) => m.needsReview) ?? [],
    [data],
  )

  // Escape steps back one level at a time: marker, then province, then national.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      if (reviewOpen) {
        setReviewOpen(false)
      } else if (selection?.kind === 'marker' && filters.province) {
        patch({ sel: `province:${filters.province}` })
      } else if (selection) {
        patch({ sel: null, prov: null })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selection, filters.province, patch, reviewOpen])

  if (error) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="text-center">
          <p className="mb-3 text-sm" style={{ color: 'var(--color-error)' }}>
            {error}
          </p>
          <button
            type="button"
            onClick={() => void refresh()}
            className="h-9 rounded-md border border-border px-3 text-sm"
          >
            Coba lagi
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="grid h-full grid-rows-[56px_minmax(0,1fr)]">
      <header className="flex items-center gap-4 border-b border-border px-4">
        <h1 className="text-xl font-semibold tracking-tight">Peta Zonasi</h1>

        <input
          type="search"
          value={filters.query}
          onChange={(e) => patch({ q: e.target.value })}
          placeholder="Cari perusahaan…"
          aria-label="Cari perusahaan"
          className="ml-4 h-9 w-[280px] rounded-md border border-border bg-background px-3 text-sm"
        />

        <div className="ml-auto flex items-center gap-3">
          <span className="font-mono text-[11px] text-muted-foreground">
            {loading
              ? 'memuat…'
              : `${nf.format(data?.markers.length ?? 0)} lokasi · ${relativeTime(
                  data?.lastRun?.finishedAt ?? null,
                )}`}
          </span>
          <button
            type="button"
            onClick={() => void refresh()}
            className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Refresh
          </button>
        </div>
      </header>

      <div className="grid min-h-0 grid-cols-[260px_minmax(480px,1fr)_340px]">
        <aside className="min-h-0 overflow-y-auto border-r border-border bg-sidebar p-4">
          {data && (
            <FilterRail
              data={data}
              filters={filters}
              reviewOpen={reviewOpen}
              onToggle={(key, on) => patch({ [key]: on ? null : '0' })}
              onProvince={(code) =>
                patch({ prov: code, sel: code ? `province:${code}` : null })
              }
              onOpenReview={() => setReviewOpen((v) => !v)}
            />
          )}
        </aside>

        <main className="relative min-h-0 bg-background">
          {data &&
            (mode === 'zona' ? (
              <ZonaMap
                provinces={data.provinces}
                markers={visibleMarkers}
                selection={selection}
                onSelect={(s) => {
                  setReviewOpen(false)
                  patch({
                    sel: s ? `${s.kind}:${s.id}` : null,
                    prov: s?.kind === 'province' ? s.id : filters.province,
                  })
                }}
              />
            ) : (
              <PetaMap
                markers={visibleMarkers}
                selection={selection}
                onSelect={(s) => {
                  setReviewOpen(false)
                  patch({ sel: `${s.kind}:${s.id}` })
                }}
              />
            ))}
          <MapModeToggle mode={mode} onChange={setMode} />
        </main>

        <aside className="min-h-0 overflow-y-auto border-l border-border bg-card p-5">
          {data &&
            (reviewOpen ? (
              <ReviewQueue items={reviewItems} onDecided={() => void refresh()} />
            ) : (
              <DetailPanel
                marker={selectedMarker}
                province={selectedProvince}
                provinceMarkers={provinceMarkers}
                onSelectMarker={(id) => patch({ sel: `marker:${id}` })}
              />
            ))}
        </aside>
      </div>
    </div>
  )
}

export function ZonasiScreen() {
  // useSearchParams requires a Suspense boundary.
  return (
    <Suspense
      fallback={<div className="p-8 text-sm text-muted-foreground">memuat…</div>}
    >
      <ZonasiScreenInner />
    </Suspense>
  )
}
