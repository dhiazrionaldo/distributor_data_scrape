'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  buildProjectionFor, codeOfFeature, nameOfFeature,
} from '@/lib/zonasi/client/projection'
import type { AreaFeature } from '@/lib/zonasi/client/projection'
import { areaByCode, childLevel } from '@/lib/zonasi/geo/areas'
import { islandByCode } from '@/lib/zonasi/geo/islands'
import { salesAreaByCode, isJabodetabek } from '@/lib/zonasi/geo/salesAreas'
import {
  useGeometry, crumbName, type DrillState, type Crumb,
} from '@/lib/zonasi/client/useDrillDown'
import {
  IDENTITY, MIN_K, clampView, zoomAt, panBy, fitBox, unionBox, transformOf,
} from '@/lib/zonasi/client/viewport'
import type { Box, View } from '@/lib/zonasi/client/viewport'
import type { Marker, AreaSummary, Presence } from '@/lib/zonasi/query/summarize'
import type { Selection } from '@/lib/zonasi/client/useZones'
import { Breadcrumb } from './Breadcrumb'
import { isCustomerState } from '@/lib/zonasi/matchState'
import type { MarkerState } from '@/lib/zonasi/matchState'

/** Fallback until the container reports its size (first paint, and SSR). */
const W0 = 1000
const H0 = 460

/** Below this much pointer travel, a drag is treated as a click. */
const DRAG_SLOP = 4

const nf = new Intl.NumberFormat('id-ID')

/**
 * The ring carries the match state, and only on green markers — a prospect is
 * solid violet either way, so the complexity lands only where it informs.
 *
 * Arithmetic, not taste: a customer marker's circumference is 2*pi*5.5 which is
 * about 35 screen px, so '1 2' reads as roughly 11 fine segments and '3 2' as
 * about 7 coarse ones. Both are distinguishable from solid and from each other.
 */
export const STATE_DASH: Record<MarkerState, string | undefined> = {
  'customer-confirmed': undefined,
  'customer-auto': '1 2',
  'customer-review': '3 2',
  'prospect-rejected': undefined,
  'prospect-none': undefined,
}

/**
 * Markers appear once an area is big enough for a dot to mean something:
 * below a province, always; at the national view, only after zooming in.
 * Zoomed out, 300 overlapping dots read as noise, so the zone fill carries
 * the information instead.
 */
const MARKER_ZOOM_K = 2

// Tokens are applied through `style`, not SVG presentation attributes:
// var() is not reliably resolved in attribute position.
const ZONE_FILL = [
  'var(--color-zone-0)', 'var(--color-zone-1)', 'var(--color-zone-2)',
  'var(--color-zone-3)', 'var(--color-zone-4)', 'var(--color-zone-5)',
] as const

/** How strongly the presence hue is mixed into the neutral base, per bin. */
const PRESENCE_MIX = [16, 26, 38, 50, 62, 74] as const

const PRESENCE_TOKEN: Record<Presence, string | null> = {
  none: null,
  customer: 'var(--color-zone-customer)',
  prospect: 'var(--color-zone-prospect)',
  both: 'var(--color-zone-both)',
}

/**
 * Zone fill: hue says WHICH categories are present, intensity says how many
 * untapped prospects. An empty area keeps the plain neutral step.
 *
 * A customer-only area has no prospects to rank, so it sits at the lowest
 * mix — it is context, not a target.
 */
function zoneFill(presence: Presence, bin: number): string {
  const token = PRESENCE_TOKEN[presence]
  if (!token) return ZONE_FILL[0]
  const mix = presence === 'customer' ? PRESENCE_MIX[0] : PRESENCE_MIX[bin] ?? PRESENCE_MIX[0]
  return `color-mix(in oklch, ${token} ${mix}%, ${ZONE_FILL[0]})`
}

interface Props {
  areas: AreaSummary[]
  markers: Marker[]
  drill: DrillState
  selection: Selection | null
  whitespaceOnly: boolean
  hasAnyData: boolean
  onSelect: (s: Selection | null) => void
  onNavigate: (crumb: Crumb | null) => void
}

/** One loaded polygon, as far as framing is concerned. */
export interface FramedFeature { code: string; parentCode: string | null }

/**
 * Which polygon codes stay bright, or null when the whole map is in play.
 *
 * Exported and pure so the rule is tested without a renderer. An island and a
 * sales area are both a set of provinces to keep bright; Jabodetabek is the
 * same idea one level down, as a set of kabupaten.
 *
 * Null once an administrative area is drilled: the geometry on screen already
 * IS that area's children and there is nothing left to dim.
 *
 * `loadedFeatures` is needed only for the two halves of Area 1. Membership is
 * decided by `isJabodetabek` on each feature's province and code, never by a
 * code list: DKI is wholly inside Jabodetabek and so is answered by province.
 * Both halves are filtered from the same features, so they cannot disagree
 * about one. Before the geometry arrives the complement is unknown, and an
 * empty set would dim the whole map for a frame, so null (dim nothing) it is.
 */
export function framedCodes(
  drill: DrillState,
  loadedFeatures?: readonly FramedFeature[],
): Set<string> | null {
  if (drill.areaCode !== null) return null

  const salesArea = drill.salesAreaCode ? salesAreaByCode(drill.salesAreaCode) : null
  if (salesArea?.parent) {
    if (!loadedFeatures) return null
    const wanted = salesArea.code === 'jabodetabek'
    return new Set(
      loadedFeatures
        .filter((f) => isJabodetabek({ provinceCode: f.parentCode ?? '', kabCode: f.code }) === wanted)
        .map((f) => f.code),
    )
  }
  if (salesArea) return new Set(salesArea.provinces)

  if (drill.islandCode === null) return null
  const island = islandByCode(drill.islandCode)
  return island ? new Set(island.provinces) : null
}

function ZonaMapInner({
  areas, markers, drill, selection, whitespaceOnly, hasAnyData, onSelect, onNavigate,
}: Props) {
  const { collection, loading, error } = useGeometry(
    drill.level, drill.areaCode, drill.salesAreaCode,
  )
  const svgRef = useRef<SVGSVGElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  // The projection is fitted to the real container, so the map fills whatever
  // space the layout gives it instead of letterboxing inside a fixed 1000x460
  // box. Measured rather than assumed, because the side panels change width
  // at the lg breakpoint.
  const [{ W, H }, setSize] = useState({ W: W0, H: H0 })

  useEffect(() => {
    const el = boxRef.current
    if (!el) return

    const measure = () => {
      const { width, height } = el.getBoundingClientRect()
      if (width > 0 && height > 0) {
        // Functional update so an unchanged size does not re-render, which
        // would otherwise reset the pan/zoom on every scroll-driven callback.
        setSize((prev) => {
          const next = { W: Math.round(width), H: Math.round(height) }
          return prev.W === next.W && prev.H === next.H ? prev : next
        })
      }
    }

    // Measured once immediately — the first paint must not wait — and
    // afterwards only once the size has held still. A new W or H rebuilds the
    // projection and re-renders every polygon, which costs far more than one
    // frame, so measuring per frame during an animated resize (the filter rail
    // opening, a window drag) starves the animation instead of following it.
    // The SVG scales to its box meanwhile and snaps to the refit at the end.
    let timer: ReturnType<typeof setTimeout> | null = null
    const settle = () => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(measure, 120)
    }

    measure()

    const ro =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(settle)
    ro?.observe(el)
    // Belt and braces: the observer covers layout changes the window does not
    // report (the lg breakpoint moving the side panels), and the window
    // listener covers environments where observer callbacks are throttled.
    window.addEventListener('resize', settle)

    return () => {
      if (timer !== null) clearTimeout(timer)
      ro?.disconnect()
      window.removeEventListener('resize', settle)
    }
  }, [])

  // The view is keyed by the zone on screen and derived, not reset in an
  // effect: drilling refits the projection, so the old pan/zoom is meaningless
  // and must not be carried across. The island belongs in the key because it
  // reframes the same geometry.
  const viewKey =
    `${drill.level}:${drill.areaCode ?? ''}:${drill.islandCode ?? ''}:` +
    `${drill.salesAreaCode ?? ''}:${W}x${H}`
  const [stored, setStored] = useState<View & { key: string }>({
    key: viewKey, ...IDENTITY,
  })

  const setView = useCallback(
    (next: View) => setStored({ key: viewKey, ...next }),
    [viewKey],
  )

  const proj = useMemo(
    () => (collection ? buildProjectionFor(collection, W, H) : null),
    [collection, W, H],
  )

  /** The polygons framed and kept bright, or null when nothing is dimmed. */
  const framed = useMemo(
    () => framedCodes(
      drill,
      proj?.features.map((f) => ({
        code: codeOfFeature(f as AreaFeature, drill.level),
        parentCode: (f as AreaFeature).properties.parentCode ?? null,
      })),
    ),
    [drill, proj],
  )

  // An island or a sales area has no geometry file of its own, so its extent is
  // the union of the framed polygons' PROJECTED bounds — fitBox takes viewBox
  // coordinates, not lon/lat.
  const framedBox = useMemo<Box | null>(() => {
    if (!proj || !framed) return null
    const boxes = proj.features
      .filter((f) => framed.has(codeOfFeature(f as AreaFeature, drill.level)))
      .map((f) => proj.bounds(f as AreaFeature))
      .filter((b) => b.every(Number.isFinite))
    return unionBox(boxes)
  }, [proj, framed, drill.level])

  // Derived, never assigned in an effect: the fitted island is simply where
  // this view key starts, so a manual pan afterwards still survives.
  const base = framedBox ? fitBox(framedBox, W, H) : IDENTITY
  const view: View = stored.key === viewKey ? stored : base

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
        ...zoomAt(v.key === viewKey ? v : base, px, py, factor, W, H),
      }))
    }

    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [toSvg, viewKey, base, W, H])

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

  // Below a province a dot is already meaningful; nationally it takes a zoom.
  const showMarkers = drill.level !== 'province' || view.k >= MARKER_ZOOM_K

  const empty = markers.length === 0

  return (
    <div ref={boxRef} className="relative h-full w-full">
      <Breadcrumb trail={drill.trail} onNavigate={onNavigate} />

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
              ? 'Tidak ada data lokasi pada wilayah atau filter ini.'
              : 'Belum ada data lokasi.'}
          </p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            {hasAnyData
              ? 'Silahkan klik pada area lainnya.'
              : 'Jalankan pemindaian Places dan geocode Customer — lihat runbook.'}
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
            ? 'Peta zona distributor dan toko keramik Indonesia'
            : `Peta wilayah ${crumbName(drill.trail[drill.trail.length - 1])}`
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
            // coastline and the country stops being readable. A dimmed
            // province keeps its true national numbers, so clicking one still
            // tells the truth — and drills normally.
            const outsideFrame = framed !== null && !framed.has(code)
            const dim = (whitespaceOnly && !isWhitespace) || outsideFrame

            const activate = () => {
              onSelect({ kind: 'area', id: code })
              const area = areaByCode(code)
              if (canDrill && area) onNavigate({ kind: 'area', area })
            }

            return (
              <path
                key={code}
                d={proj.path(feature)}
                role="button"
                tabIndex={0}
                aria-label={
                  `${name}: ${nf.format(prospects)} prospek belum digarap, ` +
                  `${nf.format(customers)} Customer` +
                  (summary?.presence === 'both' ? ' — Customer dan prospek' : '') +
                  (canDrill ? '' : ' — wilayah terkecil')
                }
                className={canDrill ? 'cursor-pointer outline-none' : 'cursor-default outline-none'}
                vectorEffect="non-scaling-stroke"
                style={{
                  // Whitespace no longer needs its own outline: it IS the
                  // violet fill, so the outline would say the same thing twice.
                  fill: zoneFill(summary?.presence ?? 'none', summary?.bin ?? 0),
                  fillOpacity: dim ? 0.3 : 1,
                  stroke: isSelected
                    ? 'var(--color-primary)'
                    : 'var(--color-province-stroke)',
                  strokeWidth: isSelected
                    ? 'var(--province-stroke-w-selected)'
                    : 'var(--province-stroke-w)',
                  strokeOpacity: dim ? 0.3 : 1,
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

          {/* Zones holding BOTH customers and prospects, flagged while the
              dots are hidden. Orange and emerald converge under red-green
              colour-vision deficiency, so the category never rests on hue
              alone. */}
          {proj && !showMarkers &&
            proj.features.map((f) => {
              const feature = f as AreaFeature
              const code = codeOfFeature(feature, drill.level)
              const summary = byCode.get(code)
              if (summary?.presence !== 'both') return null
              if (whitespaceOnly) return null

              const [cx, cy] = proj.centroid(feature)
              if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null

              const rr = 7 / view.k
              return (
                <g key={`flag:${code}`} pointerEvents="none" aria-hidden>
                  <circle
                    cx={cx}
                    cy={cy}
                    r={rr}
                    vectorEffect="non-scaling-stroke"
                    style={{
                      fill: 'var(--color-zone-both)',
                      stroke: 'var(--color-marker-halo)',
                      strokeWidth: 1.5,
                    }}
                  />
                  <text
                    x={cx}
                    y={cy + rr * 0.36}
                    textAnchor="middle"
                    fontSize={rr * 1.25}
                    fontWeight={700}
                    style={{ fill: 'var(--color-marker-halo)' }}
                  >
                    !
                  </text>
                </g>
              )
            })}

          {proj && showMarkers &&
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
                      // Always solid, always ringed by the page colour: a
                      // hollow dot over a coloured zone is close to invisible.
                      fill: color,
                      stroke: 'var(--color-marker-halo)',
                      // Approximate geocodes keep a thinner ring rather than
                      // losing their fill — still honest, still legible.
                      strokeWidth: m.approximate ? 1 : 2,
                      // Dash pattern = match state, so no third hue is needed.
                      strokeDasharray: isCustomerState(m.state)
                        ? STATE_DASH[m.state]
                        : undefined,
                    }}
                  />
                  {/* Interior dot = marketing visit. Only on green markers: an
                      unlinked place is scrape-origin by definition, so a violet
                      marker never carries one. After the import this commonly
                      coincides with the dotted ring, because all 174 links are
                      visit-origin and auto or review — that combined glyph is
                      the intended reading, not a collision. */}
                  {m.origin === 'visit' && isCustomer && (
                    <circle
                      cx={pt[0]}
                      cy={pt[1]}
                      r={1.75 / view.k}
                      vectorEffect="non-scaling-stroke"
                      style={{ fill: 'var(--color-marker-halo)' }}
                    />
                  )}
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
                    aria-label={`${m.name}${m.city ? `, ${m.city}` : ''} — ${isCustomer ? 'Customer' : 'prospek'}`}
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
      {/* <p className="pointer-events-none absolute bottom-12 right-3 text-[10px] text-muted-foreground">
        Gulir untuk memperbesar · seret untuk menggeser
        {canDrill ? ' · klik wilayah untuk menelusuri' : ' · klik dua kali untuk fokus'}
      </p> */}
    </div>
  )
}

/**
 * Memoised because the screen above re-renders on every piece of its own UI
 * state, and reconciling a country's worth of paths costs far more than one
 * frame — enough on its own to stall the filter rail's open/close animation.
 * Safe to skip: every prop is stable by identity (ZonasiScreen builds each
 * one with useMemo or useCallback), so a real change still re-renders.
 */
export const ZonaMap = memo(ZonaMapInner)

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
