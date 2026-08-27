'use client'

import { useMemo, useState } from 'react'
import {
  buildProjectionFor, codeOfFeature, nameOfFeature,
} from '@/lib/zonasi/client/projection'
import type { AreaFeature } from '@/lib/zonasi/client/projection'
import { areaByCode, childLevel } from '@/lib/zonasi/geo/areas'
import { useGeometry, type DrillState } from '@/lib/zonasi/client/useDrillDown'
import type { Marker, AreaSummary } from '@/lib/zonasi/query/summarize'
import type { Selection } from '@/lib/zonasi/client/useZones'
import type { Area } from '@/lib/zonasi/types'
import { Breadcrumb } from './Breadcrumb'

const W = 1000
const H = 460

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
  onSelect: (s: Selection | null) => void
  onDrill: (area: Area | null) => void
}

export function ZonaMap({
  areas, markers, drill, selection, whitespaceOnly, onSelect, onDrill,
}: Props) {
  const { collection, loading, error } = useGeometry(drill.level, drill.areaCode)
  const [scale, setScale] = useState(1)

  const proj = useMemo(
    () => (collection ? buildProjectionFor(collection, W, H) : null),
    [collection],
  )

  const byCode = useMemo(() => new Map(areas.map((a) => [a.code, a])), [areas])

  const selectedArea = selection?.kind === 'area' ? selection.id : null
  const canDrill = childLevel(drill.level) !== null

  // Below the national view, markers are individually meaningful rather than a
  // density blob, so they keep their full radius instead of shrinking with zoom.
  const shrink = drill.areaCode === null ? scale : 1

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

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-full w-full"
        role="group"
        aria-busy={loading || undefined}
        aria-label={
          drill.trail.length === 0
            ? 'Peta zona distributor dan prosesor kaca Indonesia'
            : `Peta wilayah ${drill.trail[drill.trail.length - 1].name}`
        }
        // The outgoing level stays on screen behind a busy state rather than
        // flashing empty.
        style={{ opacity: loading ? 0.6 : 1, transition: 'opacity 200ms' }}
      >
        <g transform={`scale(${scale})`} style={{ transformOrigin: 'center' }}>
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
                onClick={activate}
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
              const r = (isCustomer ? 5.5 : 4) / shrink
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
                      r={r + 3 / shrink}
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
                    r={Math.max(r, 11 / shrink)}
                    fill="transparent"
                    role="button"
                    tabIndex={0}
                    aria-label={`${m.name}${m.city ? `, ${m.city}` : ''} — ${isCustomer ? 'pelanggan' : 'prospek'}`}
                    className="cursor-pointer outline-none"
                    onClick={(e) => {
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

        <g transform={`translate(${W - 100}, ${H - 36})`}>
          <ZoomButton x={0} label="−" title="Perkecil" onClick={() => setScale((s) => Math.max(1, s / 1.4))} />
          <ZoomButton x={32} label="+" title="Perbesar" onClick={() => setScale((s) => Math.min(8, s * 1.4))} />
          <ZoomButton
            x={64}
            label="⌂"
            title="Kembali ke Indonesia"
            onClick={() => {
              setScale(1)
              onDrill(null)
            }}
          />
        </g>
      </svg>
    </div>
  )
}

function ZoomButton({
  x, label, title, onClick,
}: { x: number; label: string; title: string; onClick: () => void }) {
  return (
    <g
      transform={`translate(${x},0)`}
      onClick={onClick}
      role="button"
      aria-label={title}
      className="cursor-pointer"
    >
      <rect
        width={26}
        height={26}
        rx={6}
        style={{ fill: 'var(--color-card)', stroke: 'var(--color-border)' }}
      />
      <text
        x={13}
        y={18}
        textAnchor="middle"
        fontSize={14}
        style={{ fill: 'var(--color-foreground)' }}
      >
        {label}
      </text>
    </g>
  )
}
