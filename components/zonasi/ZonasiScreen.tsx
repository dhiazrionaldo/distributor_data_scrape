'use client'
import Logo from '@/public/market.svg'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { useSearchParams } from 'next/navigation'
import { useZones, useZonasiState } from '@/lib/zonasi/client/useZones'
import type { Selection } from '@/lib/zonasi/client/useZones'
import { readDrill, type Crumb } from '@/lib/zonasi/client/useDrillDown'
import { areaByCode, childLevel } from '@/lib/zonasi/geo/areas'
import { islandByCode } from '@/lib/zonasi/geo/islands'
import { salesAreaByCode, markerInSalesArea } from '@/lib/zonasi/geo/salesAreas'
import { summarize } from '@/lib/zonasi/query/summarize'
import { buildZoneSummary, summarizeHalfKabupaten } from '@/lib/zonasi/client/zoneSummary'
import type { ZoneRow } from '@/lib/zonasi/client/zoneSummary'
import { detailPaneState } from '@/lib/zonasi/client/detailPane'
import type { ZonesPayload } from '@/lib/zonasi/query/summarize'
import { ZonaMap } from './ZonaMap'
import { FilterRail } from './FilterRail'
import { DetailPanel } from './DetailPanel'
import { ReviewQueue } from './ReviewQueue'
import { ScanControl } from './ScanControl'
import { ZoneSummaryCard } from './ZoneSummaryCard'
import { MapModeToggle, type MapMode } from './MapModeToggle'
import { AnalisChat } from './AnalisChat'
import { AreaListCard } from './AreaListCard'
import { ExportDialog } from './ExportDialog'
import { scopeProvinces } from '@/lib/zonasi/export/scope'
import { ArrowLeft, ChevronLeft, List, X } from 'lucide-react'
import type { AnalisView } from '@/lib/zonasi/analis/contract'
import Image from 'next/image'
import { cn } from '@/lib/utils'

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

function ZonasiScreenInner({ initialData, canManage }: { initialData: ZonesPayload; canManage: boolean }) {
  const { data, loading, error, refresh } = useZones(initialData)
  const { filters, selection, patch } = useZonasiState()
  const params = useSearchParams()
  const [mode, setMode] = useState<MapMode>('zona')
  const [reviewOpen, setReviewOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [railOpen, setRailOpen] = useState(true)

  const drill = useMemo(() => readDrill(params), [params])

  const visibleMarkers = useMemo(() => {
    const q = filters.query.trim().toLowerCase()
    return data.markers.filter((m) => {
      if (m.kind === 'customer' && !filters.customer) return false
      if (m.kind === 'prospect' && !filters.prospect) return false
      if (m.origin === 'erp' && !filters.erp) return false
      if (m.origin === 'visit' && !filters.visit) return false
      if (m.origin === 'manual' && !filters.manual) return false
      if (m.origin === 'scrape' && !filters.scrape) return false
      // Every marker has exactly one origin, so the four origin toggles
      // partition the set and their counts in the rail sum to the marker total.
      if (q && !m.name.toLowerCase().includes(q)) return false
      return true
    })
  }, [data, filters])

  // Markers inside the zone currently on screen. Deeper levels are summarised
  // from the same array the payload already shipped — no round trip.
  const scopedMarkers = useMemo(() => {
    if (drill.areaCode === null) {
      const salesArea = drill.salesAreaCode ? salesAreaByCode(drill.salesAreaCode) : null
      if (salesArea) {
        return visibleMarkers.filter((m) => markerInSalesArea(m, salesArea))
      }
      if (drill.islandCode === null) return visibleMarkers
      const inIsland = new Set(islandByCode(drill.islandCode)?.provinces ?? [])
      return visibleMarkers.filter((m) => inIsland.has(m.provinceCode))
    }
    const key = drill.level === 'kabupaten' ? 'provinceCode' : 'kabCode'
    return visibleMarkers.filter((m) => m[key] === drill.areaCode)
  }, [visibleMarkers, drill])

  const areas = useMemo(() => {
    // One half of Area 1 has no single parent: summarize() would enumerate the
    // provinces while counting by kabupaten, and every row would read zero.
    const salesArea = drill.areaCode === null && drill.salesAreaCode
      ? salesAreaByCode(drill.salesAreaCode)
      : null
    if (salesArea?.parent) return summarizeHalfKabupaten(scopedMarkers, salesArea)
    return summarize(scopedMarkers, drill.level, drill.areaCode)
  }, [scopedMarkers, drill])

  // Fed the FILTER-VISIBLE, UN-SCOPED array on purpose: buildZoneSummary does
  // its own scoping from `drill`, so the band and the map cannot disagree
  // about which zone is open.
  const summary = useMemo(
    () => buildZoneSummary({ markers: visibleMarkers, drill }),
    [visibleMarkers, drill],
  )

  const selectedMarker = useMemo(
    () =>
      selection?.kind === 'marker'
        ? data.markers.find((m) => m.id === selection.id) ?? null
        : null,
    [data, selection],
  )

  const selectedArea = useMemo(
    () =>
      selection?.kind === 'area'
        ? areas.find((a) => a.code === selection.id) ?? null
        : null,
    [areas, selection],
  )

  const areaMarkers = useMemo(() => {
    if (!selectedArea) return []
    const key =
      selectedArea.level === 'province' ? 'provinceCode'
        : selectedArea.level === 'kabupaten' ? 'kabCode' : 'kecCode'
    return scopedMarkers.filter((m) => m[key] === selectedArea.code)
  }, [scopedMarkers, selectedArea])

  const reviewItems = useMemo(
    () => data.markers.filter((m) => m.needsReview),
    [data],
  )

  // The area whose list the user closed. Stored as a code rather than a flag,
  // so opening any other area brings the list back without an effect to reset it.
  const [closedListFor, setClosedListFor] = useState<string | null>(null)
  const listArea = drill.areaCode ? areaByCode(drill.areaCode) : null
  const listOpen = listArea !== null && closedListFor !== listArea.code

  const pane = detailPaneState({
    reviewOpen,
    marker: selectedMarker,
    area: selectedArea,
    listOpen,
  })

  const analisView: AnalisView = {
    level: drill.level,
    areaCode: drill.areaCode,
    islandCode: drill.islandCode,
    salesAreaCode: drill.salesAreaCode,
    selectedMarkerId: selection?.kind === 'marker' ? selection.id : null,
  }

  // Scores whatever is still unjudged, then re-reads the data, so the numbers
  // the user sees after a Refresh include what this click just paid for.
  // Ignored while one is already in flight: two overlapping top-ups can pick
  // the same unjudged prospects and pay for the same judgement twice. A click
  // during one still refreshes - only the paid call is guarded.
  const toppingUp = useRef(false)

  const refreshAll = useCallback(async () => {
    if (!toppingUp.current) {
      toppingUp.current = true
      try {
        // Bounded so a hung request cannot leave the button looking dead -
        // the server scores at most one batch, so a minute is generous.
        await fetch('/api/score/top-up', {
          method: 'POST',
          signal: AbortSignal.timeout(60_000),
        })
      } catch {
        // Swallowed deliberately: a missing key (503), the rate limiter (429),
        // an offline server or this timeout must never stop the refresh below,
        // which is this button's real job and is free.
      } finally {
        toppingUp.current = false
      }
    }
    await refresh()
  }, [refresh])

  // The pane floats over the map, so it needs a visible way out; Escape alone
  // is not discoverable. Same one-step-up behaviour as the Escape handler.
  // Stable by identity, so ZonaMap's memo actually holds: an inline arrow here
  // would hand it a new prop on every render of this screen and re-render the
  // whole map for, say, the filter rail sliding open.
  const onSelectOnMap = useCallback((s: Selection | null) => {
    setReviewOpen(false)
    patch({ sel: s ? `${s.kind}:${s.id}` : null })
  }, [patch])

  const closePane = useCallback(() => {
    if (reviewOpen) setReviewOpen(false)
    else patch({ sel: null })
  }, [reviewOpen, patch])

  // One function for every way of moving: a breadcrumb, a polygon, a filter
  // rail entry, a band chip, and Escape. `island` is only ever set at the
  // island view — below it the island is derived, and carrying it in the URL
  // as well would be a second source for one fact.
  const onNavigate = useCallback((crumb: Crumb | null) => {
    setReviewOpen(false)
    if (!crumb) {
      patch({ level: null, area: null, island: null, sarea: null, grup: null, sel: null }, 'push')
      return
    }
    if (crumb.kind === 'island') {
      patch({ level: null, area: null, island: crumb.code, sarea: null, grup: null, sel: null }, 'push')
      return
    }
    if (crumb.kind === 'salesArea') {
      patch({ level: null, area: null, island: null, sarea: crumb.code, grup: null, sel: null }, 'push')
      return
    }
    const next = childLevel(crumb.area.level)
    if (!next) return
    patch(
      // The sales area is kept: drilling from Jabodetabek into Kota Bekasi is
      // still a step taken through Jabodetabek, and the trail must say so.
      { level: next, area: crumb.area.code, island: null, sel: null },
      'push',
    )
  }, [patch])

  /** A band chip: an island or a sales area opens its view, an administrative
   *  area drills into it. */
  const onPickRow = useCallback((row: ZoneRow) => {
    if (row.kind === 'island') {
      // Resolved rather than cast: ZoneRow.code is a plain string because a
      // row may be any of three kinds, and the lookup is what proves which.
      const island = islandByCode(row.code)
      if (island) {
        onNavigate({ kind: 'island', code: island.code, name: island.name })
      }
      return
    }
    if (row.kind === 'salesArea') {
      const sa = salesAreaByCode(row.code)
      if (sa) onNavigate({ kind: 'salesArea', code: sa.code, name: sa.name })
      return
    }
    const area = areaByCode(row.code)
    if (area) onNavigate({ kind: 'area', area })
  }, [onNavigate])

  /** The grouping toggle in the band. A display choice, so it replaces rather
   *  than pushes: the back button should not walk through every toggle. */
  const onGrouping = useCallback((code: string) => {
    patch({ grup: code === 'area' || code === 'provinsi' ? null : code }, 'replace')
  }, [patch])

  // Escape climbs one level at a time: review panel, then marker (or anything
  // opened over the area list, which returns to the list), then one step up
  // the drill-down.
  const backToList = pane.backToList
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      if (reviewOpen) {
        setReviewOpen(false)
      } else if (selection?.kind === 'marker' || backToList) {
        patch({ sel: null })
      } else if (drill.trail.length > 0) {
        onNavigate(drill.trail[drill.trail.length - 2] ?? null)
      } else if (selection) {
        patch({ sel: null })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selection, patch, reviewOpen, drill, onNavigate, backToList])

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
    <div className="grid h-dvh grid-rows-[56px_minmax(0,1fr)] overflow-hidden">
      <header className="flex items-center gap-4 border-b border-border px-4">
        {/* Logo Here */}
        <Image
          src={Logo}
          alt="Mulia Glass"
          width={mode === 'zona' ? 32 : 24}
          height={32}
        />
        <div className='grid rows flex'>
          <h1 className="text-xl font-semibold tracking-tight">MG - Pinpoint</h1>
          <p className="text-sm text-muted-foreground">
            Right Place. Right Opportunity.
          </p>
        </div>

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
              ? 'loading…'
              : `${nf.format(data.markers.length)} lokasi · ${relativeTime(
                  data.lastRun?.finishedAt ?? null,
                )}`}
          </span>
          {/* Re-reads the database and tops up unjudged prospects (bounded, see refreshAll). The paid Places sweep is Pindai. */}
          <ScanControl onFinished={() => void refresh()} />
          <button
            type="button"
            onClick={() => void refreshAll()}
            title="Memuat ulang data dan menilai hingga 25 prospek yang belum dinilai AI (berbayar)"
            className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Refresh
          </button>
        </div>
      </header>

      {/* Two columns: filters, then map. The detail pane is an overlay rather
          than a third column, so opening it never changes the map's width.
          That matters — ZonaMap keys its pan/zoom on the container size, so a
          reflow here would reset the view (and hide markers at low zoom) on
          the very click that opened the pane. Collapsing the rail DOES resize
          the map, and the refit is wanted there: the viewport really changed. */}
      <div className="relative grid min-h-0 grid-cols-[auto_minmax(0,1fr)]">
        {/* The rail's own width is the one animated length, and the handle is
            pinned to this wrapper's edge, so the two cannot fall out of step.
            A width in px, never `width: var(--x)`: Chrome recomputes the
            latter in a single jump instead of interpolating it.
            Nothing is clipped here — the handle has to stick out — so the
            scrolling and the clipping both sit on the <aside> inside. */}
        <div
          className={cn(
            'relative z-30 min-h-0 min-w-0 border-r border-border bg-sidebar',
            'transition-[width] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none',
            railOpen ? 'w-[190px] md:w-[240px] lg:w-[260px]' : 'w-4',
          )}
        >
          {/* inert takes the hidden controls out of the tab order without
              unmounting them, which would kill the transition. */}
          <aside
            id="filter-rail"
            aria-label="Filter dan legenda"
            inert={!railOpen}
            className={cn(
              'h-full w-full overflow-x-hidden',
              railOpen ? 'overflow-y-auto' : 'overflow-y-hidden',
            )}
          >
            {/* Held at the open width so the controls never reflow while the
                rail animates — the aside clips them instead. */}
            <div
              className={cn(
                'w-[190px] p-4 md:w-[240px] lg:w-[260px]',
                // `translate`, not `transform`: Tailwind v4 writes the
                // utility to the individual property, which a transform
                // transition does not cover.
                'transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none',
                railOpen ? 'translate-x-0 opacity-100' : '-translate-x-2 opacity-0',
              )}
            >
              <FilterRail
                data={data}
                areas={areas}
                level={drill.level}
                filters={filters}
                reviewOpen={reviewOpen}
                canManage={canManage}
                onToggle={(key, on) => patch({ [key]: on ? null : '0' })}
                onArea={(code) => {
                  const area = code ? areaByCode(code) : null
                  onNavigate(area ? { kind: 'area', area } : null)
                }}
                onWhitespace={(on) => patch({ ws: on ? '1' : null })}
                onOpenReview={() => setReviewOpen((v) => !v)}
                onExport={() => setExportOpen(true)}
              />
            </div>
          </aside>

          {/* Half on the rail, half on the map and vertically centred, so it
              reads as the card's own handle — and it is the only part of the
              rail left on screen once that card is shut. Outside the <aside>
              so the scroll container cannot clip it or scroll it away. */}
          <button
            type="button"
            onClick={() => setRailOpen((v) => !v)}
            aria-expanded={railOpen}
            aria-controls="filter-rail"
            aria-label={railOpen ? 'Sembunyikan panel filter' : 'Tampilkan panel filter'}
            title={railOpen ? 'Sembunyikan panel filter' : 'Tampilkan panel filter'}
            className={cn(
              'absolute right-0 top-1/2 flex h-7 w-7 -translate-y-1/2 translate-x-1/2',
              'items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-md',
              'transition-colors hover:bg-muted hover:text-foreground',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
            )}
          >
            <ChevronLeft
              aria-hidden
              className={cn(
                'h-4 w-4 transition-transform duration-300 ease-out motion-reduce:transition-none',
                railOpen ? 'rotate-0' : 'rotate-180',
              )}
            />
          </button>
        </div>

        {/* The single column is spelled out rather than left implicit. An
            implicit grid column is auto-sized to max-content, so the band's
            strip of chips would size the column — 17 kabupaten chips widened
            the map to 2440px and squashed it flat. minmax(0,1fr) caps the
            column at the space available and lets the strip scroll instead. */}
        <main className="relative grid min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] bg-background">
          <ZoneSummaryCard
            summary={summary}
            paneOpen={pane.open}
            onPick={onPickRow}
            onGrouping={onGrouping}
          />

          {/* The map owns its own positioning context: the mode toggle and the
              breadcrumb are absolute against the MAP, not against the band. */}
          <div className="relative min-h-0">
            {mode === 'zona' ? (
              <ZonaMap
                areas={areas}
                markers={scopedMarkers}
                drill={drill}
                selection={selection}
                whitespaceOnly={filters.whitespaceOnly}
                hasAnyData={data.markers.length > 0}
                onSelect={onSelectOnMap}
                onNavigate={onNavigate}
              />
            ) : (
              <PetaMap
                markers={scopedMarkers}
                selection={selection}
                onSelect={(s) => {
                  setReviewOpen(false)
                  patch({ sel: `${s.kind}:${s.id}` })
                }}
              />
            )}
            {/* <MapModeToggle mode={mode} onChange={setMode} /> */}

            {/* The way back to a closed list: the breadcrumb's row, opposite
                end, and the breadcrumb's own chrome so the two read as a pair. */}
            {listArea && !listOpen && !pane.open && (
              <button
                type="button"
                onClick={() => setClosedListFor(null)}
                className="absolute right-3 top-3 z-10 flex items-center gap-1.5 rounded-md border border-border bg-card/90 px-2 py-1 text-[12px] font-medium backdrop-blur hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <span className="flex h-6 items-center gap-1.5 px-1">
                  <List aria-hidden className="h-3.5 w-3.5" />
                  Daftar
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {nf.format(scopedMarkers.length)}
                  </span>
                </span>
              </button>
            )}
          </div>
        </main>

        {/* Mounted only when it has something to show, at every width — an
            empty pane would cover the map to say nothing. A floating card,
            inset from the edges, so the map still reads as the page. */}
        {pane.open && (
          <aside
            className={
              'detail-pane absolute bottom-3 right-3 top-3 z-20 flex min-h-0 flex-col overflow-hidden ' +
              // 400px, not 340: the list's three tab labels — the longest is
              // "Prospek Distributor" — need about 390px of row before they
              // start truncating. The viewport clamp still wins on a phone.
              'w-[min(400px,calc(80vw-12px))] rounded-lg border border-border bg-card shadow-lg'
            }
          >
            {/* Stays mounted under the details so Back lands on the same tab.
                Keyed by area: a different area starts on the first tab, at
                the top. */}
            {listArea && listOpen && (
              <div className="min-h-0 flex-1" hidden={pane.content !== 'list'}>
                <AreaListCard
                  key={listArea.code}
                  area={listArea}
                  childLevel={drill.level}
                  markers={scopedMarkers}
                  active={pane.content === 'list'}
                  hiddenByFilter={{ prospect: !filters.prospect, customer: !filters.customer }}
                  onSelect={(id) => {
                    setReviewOpen(false)
                    patch({ sel: `marker:${id}` })
                  }}
                  onClose={() => setClosedListFor(listArea.code)}
                />
              </div>
            )}

            {pane.content !== 'list' && (
              <>
                <div className="flex items-center px-2 pt-2">
                  {pane.backToList ? (
                    <button
                      type="button"
                      onClick={() => patch({ sel: null })}
                      className="flex h-9 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      <ArrowLeft aria-hidden className="h-4 w-4" />
                      Kembali ke daftar
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={closePane}
                      aria-label="Tutup panel"
                      className="ml-auto flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      <X aria-hidden className="h-4 w-4" />
                    </button>
                  )}
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
                  {pane.content === 'review' ? (
                    <ReviewQueue
                      items={reviewItems}
                      canManage={canManage}
                      onDecided={() => void refresh()}
                    />
                  ) : (
                    <DetailPanel
                      marker={selectedMarker}
                      area={selectedArea}
                      areaMarkers={areaMarkers}
                      onSelectMarker={(id) => patch({ sel: `marker:${id}` })}
                      onDrill={(area) =>
                        onNavigate(area ? { kind: 'area', area } : null)
                      }
                    />
                  )}
                </div>
              </>
            )}
          </aside>
        )}
      </div>
      {/* Mounted only while open, so it opens on the province the map is on
          rather than on whatever was picked last time. Given the FULL marker
          list: the dialog scopes the export itself. */}
      {exportOpen && (
        <ExportDialog
          markers={data.markers}
          defaultProvinces={scopeProvinces(drill)}
          onOpenChange={setExportOpen}
        />
      )}

      <AnalisChat view={analisView} />
    </div>
  )
}

export function ZonasiScreen({
  initialData, canManage,
}: { initialData: ZonesPayload; canManage: boolean }) {
  // useSearchParams requires a Suspense boundary.
  return (
    <Suspense
      fallback={<div className="p-8 text-sm text-muted-foreground">memuat…</div>}
    >
      <ZonasiScreenInner initialData={initialData} canManage={canManage} />
    </Suspense>
  )
}
