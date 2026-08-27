'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  buildProjectionFor, codeOfFeature, nameOfFeature,
} from '@/lib/zonasi/client/projection'
import type { AreaFeature } from '@/lib/zonasi/client/projection'
import { areaByCode, childLevel } from '@/lib/zonasi/geo/areas'
import { useGeometry, type DrillState } from '@/lib/zonasi/client/useDrillDown'
import {
  IDENTITY, MIN_K, clampView, zoomAt, panBy, fitBox, transformOf,
} from '@/lib/zonasi/client/viewport'
import type { View } from '@/lib/zonasi/client/viewport'
import type { Marker, AreaSummary } from '@/lib/zonasi/query/summarize'
import type { Selection } from '@/lib/zonasi/client/useZones'
import type { Area } from '@/lib/zonasi/types'
import { Breadcrumb } from './Breadcrumb'

const W = 1000
const H = 460

/** Below this much pointer travel, a drag is treated as a click. */
const DRAG_SLOP = 4

const nf = new Intl.NumberFormat('id-ID')

// Tokens are applied through `style`, not SVG presentation attributes:
// var() is not reliably resolved in attribute position.
const ZONE_FILL = [
  'var(--color-zone-0)', 'var(--color-zone-1)', 'var(--color-zone-2)',
  'var(--color-zone-3)', 'var(--color-zone-4)', 'var(--color-zone-5)',
] as const

interface Props {
  areas: AreaSummary[]
  markers: Marker[]
  drill: DrillState
  selection: Selection | null
  whitespaceOnly: boolean
  hasAnyData: boolean
  onSelect: (s: Selection | null) => void
  onDrill: (area: Area | null) => void
}

export function ZonaMap({
  areas, markers, drill, selection, whitespaceOnly, hasAnyData, onSelect, onDrill,
}: Props) {
  const { collection, loading, error } = useGeometry(drill.level, drill.areaCode)
  const svgRef = useRef<SVGSVGElement>(null)

  // The view is keyed by the level on screen and derived, not reset in an
  // effect: drilling refits the projection, so the old pan/zoom is meaningless
  // and must not be carried across.
  const viewKey = `${drill.level}:${drill.areaCode ?? ''}`
  const [stored, setStored] = useState<View & { key: string }>({
    key: viewKey, ...IDENTITY,
  })
  const view: View = stored.key === viewKey ? stored : IDENTITY

  const setView = useCallback(
    (next: View) => setStored({ key: viewKey, ...next }),
    [viewKey],
  )

  const proj = useMemo(
    () => (collection ? buildProjectionFor(collection, W, H) : null),
    [collection],
  )

  const byCode = useMemo(() => new Map(areas.map((a) => [a.code, a])), [areas])

  const selectedArea = selection?.kind === 'area' ? selection.id : null
  const canDrill = childLevel(drill.level) !== null

  /** Client coordinates to viewBox coordinates, before the pan/zoom transform. */
  const toSvg = useCallback((clientX: number, clientY: number): [number, number] => {
    const svg = svgRef.current
    if (!svg) return [0, 0]
    const ctm = svg.getScreenCTM()
    if (!ctm) return [0, 0]
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse())
    return [p.x, p.y]
  }, [])

  // Wheel must be a non-passive native listener: React's onWheel cannot call
  // preventDefault, so the page would scroll instead of the map zooming.
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return

    function onWheel(e: WheelEvent) {
      e.preventDefault()
      const [px, py] = toSvg(e.clientX, e.clientY)
      // Exponential in the delta, so a trackpad and a notched wheel both feel
      // proportional rather than one of them being unusable.
      const factor = Math.exp(-e.deltaY * 0.002)
      setStored((v) => ({
        key: viewKey,
        ...zoomAt(v.key === viewKey ? v : IDENTITY, px, py, factor, W, H),
      }))
    }

    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [toSvg, viewKey])

  const drag = useRef<{ x: number; y: number; moved: number } | null>(null)
  const [panning, setPanning] = useState(false)

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return
    drag.current = { x: e.clientX, y: e.clientY, moved: 0 }
  }

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    d.moved += Math.abs(dx) + Math.abs(dy)
    if (d.moved < DRAG_SLOP) return

    if (!panning) {
      setPanning(true)
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    const [ax, ay] = toSvg(e.clientX, e.clientY)
    const [bx, by] = toSvg(d.x, d.y)
    d.x = e.clientX
    d.y = e.clientY
    setView(panBy(view, ax - bx, ay - by, W, H))
  }

  const endDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    if (panning) {
      setPanning(false)
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    }
    // Cleared on the next frame so the click that follows this pointerup can
    // still see that a drag happened and suppress itself.
    const d = drag.current
    requestAnimationFrame(() => {
      if (drag.current === d) drag.current = null
    })
  }

  /** True when the gesture that just ended was a pan, not a click. */
  const wasDragged = () => (drag.current?.moved ?? 0) >= DRAG_SLOP

  const zoomButton = (factor: number) =>
    setView(zoomAt(view, W / 2, H / 2, factor, W, H))

  /** Frame one area, so double-click reads the shape rather than the cursor. */
  const zoomToFeature = (feature: AreaFeature) => {
    if (!proj) return
    setView(fitBox(proj.bounds(feature), W, H))
  }

  const empty = markers.length === 0

  return (
    <div className="relative h-full w-full">
      <Breadcrumb trail={drill.trail} onNavigate={onDrill} />

      {error && (
        <p
          role="status"
          className="absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-md px-3 py-1.5 text-[12px]"
          style={{
            background: 'color-mix(in oklch, var(--color-error) 12%, transparent)',
            color: 'var(--color-error)',
          }}
        >
          {error}
        </p>
      )}

      {empty && !loading && (
        <div
          role="status"
          className="pointer-events-none absolute inset-x-0 top-1/2 z-10 -translate-y-1/2 px-8 text-center"
        >
          <p className="text-sm font-medium">
            {hasAnyData
              ? 'Tidak ada lokasi pada wilayah atau filter ini.'
              : 'Belum ada data lokasi.'}
          </p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            {hasAnyData
              ? 'Coba naik satu tingkat wilayah atau ubah filter di panel kiri.'
              : 'Jalankan pemindaian Places dan geocode pelanggan — lihat runbook.'}
          </p>
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="h-full w-full touch-none select-none"
        role="group"
        aria-busy={loading || undefined}
        aria-label={
          drill.trail.length === 0
            ? 'Peta zona distributor dan prosesor kaca Indonesia'
            : `Peta wilayah ${drill.trail[drill.trail.length - 1].name}`
        }
        style={{
          cursor: panning ? 'grabbing' : view.k > MIN_K ? 'grab' : 'default',
          // The outgoing level stays on screen behind a busy state rather than
          // flashing empty.
          opacity: loading ? 0.6 : 1,
          transition: 'opacity 200ms',
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <g transform={transformOf(view)}>
          {proj?.features.map((f) => {
            const feature = f as AreaFeature
            const code = codeOfFeature(feature, drill.level)
            const summary = byCode.get(code)
            const name = summary?.name ?? nameOfFeature(feature, drill.level)
            const isSelected = selectedArea === code
            const prospects = summary?.prospects ?? 0
            const customers = summary?.customers ?? 0
            const isWhitespace = summary?.whitespace ?? false

            // Dimmed, never removed: hiding polygons leaves holes in the
            // coastline and the country stops being readable.
            const dim = whitespaceOnly && !isWhitespace

            const activate = () => {
              onSelect({ kind: 'area', id: code })
              const area = areaByCode(code)
              if (canDrill && area) onDrill(area)
            }

            return (
              <path
                key={code}
                d={proj.path(feature)}
                role="button"
                tabIndex={0}
                aria-label={
                  `${name}: ${nf.format(prospects)} prospek belum digarap, ` +
                  `${nf.format(customers)} pelanggan` +
                  (canDrill ? '' : ' — wilayah terkecil')
                }
                className={canDrill ? 'cursor-pointer outline-none' : 'cursor-default outline-none'}
                vectorEffect="non-scaling-stroke"
                style={{
                  fill: ZONE_FILL[summary?.bin ?? 0],
                  fillOpacity: dim ? 0.35 : 1,
                  stroke: isSelected
                    ? 'var(--color-primary)'
                    : isWhitespace
                      ? 'var(--color-marker-prospect)'
                      : 'var(--color-province-stroke)',
                  strokeWidth: isSelected
                    ? 'var(--province-stroke-w-selected)'
                    : isWhitespace
                      ? 'var(--area-stroke-w-whitespace)'
                      : 'var(--province-stroke-w)',
                  strokeOpacity: dim ? 0.35 : 1,
                }}
                onClick={() => {
                  if (wasDragged()) return
                  activate()
                }}
                // Only at the deepest level. Above it a double-click fires two
                // clicks first, which would drill down twice and then try to
                // frame a feature that is no longer on screen; drilling already
                // reframes the map, so focus-on-double-click adds nothing there.
                onDoubleClick={canDrill ? undefined : (e) => {
                  e.stopPropagation()
                  zoomToFeature(feature)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    activate()
                  }
                }}
              />
            )
          })}

          {proj &&
            markers.map((m) => {
              const pt = proj.project(m.lng, m.lat)
              if (!pt) return null

              const isCustomer = m.kind === 'customer'
              // Constant screen size at any zoom, so a dense area never blobs
              // and a marker never swallows the polygon under it.
              const r = (isCustomer ? 5.5 : 4) / view.k
              const isSelected = selection?.kind === 'marker' && selection.id === m.id
              const color = isCustomer
                ? 'var(--color-marker-customer)'
                : 'var(--color-marker-prospect)'

              return (
                <g key={m.id}>
                  <circle
                    cx={pt[0]}
                    cy={pt[1]}
                    r={r}
                    vectorEffect="non-scaling-stroke"
                    style={{
                      // Hollow ring = approximate geocode; never overstate precision.
                      fill: m.approximate ? 'none' : color,
                      stroke: m.approximate ? color : 'var(--color-marker-halo)',
                      strokeWidth: 2,
                      // Dashed halo = match awaiting review, so no third hue is needed.
                      strokeDasharray: m.needsReview ? '2 2' : undefined,
                    }}
                  />
                  {isSelected && (
                    <circle
                      cx={pt[0]}
                      cy={pt[1]}
                      r={r + 3 / view.k}
                      vectorEffect="non-scaling-stroke"
                      style={{
                        fill: 'none',
                        stroke: 'var(--color-primary)',
                        strokeWidth: 2,
                      }}
                    />
                  )}
                  {/* 44px minimum hit area, independent of visual radius */}
                  <circle
                    cx={pt[0]}
                    cy={pt[1]}
                    r={Math.max(r, 11 / view.k)}
                    fill="transparent"
                    role="button"
                    tabIndex={0}
                    aria-label={`${m.name}${m.city ? `, ${m.city}` : ''} — ${isCustomer ? 'pelanggan' : 'prospek'}`}
                    className="cursor-pointer outline-none"
                    onClick={(e) => {
                      if (wasDragged()) return
                      e.stopPropagation()
                      onSelect({ kind: 'marker', id: m.id })
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onSelect({ kind: 'marker', id: m.id })
                      }
                    }}
                  />
                </g>
              )
            })}
        </g>
      </svg>

      <div className="absolute bottom-3 right-3 flex items-center gap-1.5">
        <span
          className="mr-1 rounded bg-card/90 px-1.5 font-mono text-[10px] text-muted-foreground"
          aria-hidden
        >
          {view.k.toFixed(1)}×
        </span>
        <ZoomButton label="−" title="Perkecil" onClick={() => zoomButton(1 / 1.6)} />
        <ZoomButton label="+" title="Perbesar" onClick={() => zoomButton(1.6)} />
        <ZoomButton
          label="⤢"
          title="Sesuaikan tampilan"
          disabled={view.k === MIN_K}
          onClick={() => setView(clampView(IDENTITY, W, H))}
        />
      </div>

      {/* Sits above the zoom controls it describes, clear of the mode toggle
          in the opposite corner. */}
      <p className="pointer-events-none absolute bottom-12 right-3 text-[10px] text-muted-foreground">
        Gulir untuk memperbesar · seret untuk menggeser
        {canDrill ? ' · klik wilayah untuk menelusuri' : ' · klik dua kali untuk fokus'}
      </p>
    </div>
  )
}

function ZoomButton({
  label, title, onClick, disabled = false,
}: { label: string; title: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={title}
      title={title}
      className="h-7 w-7 rounded-md border border-border bg-card text-sm leading-none text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-40"
    >
      {label}
    </button>
  )
}
