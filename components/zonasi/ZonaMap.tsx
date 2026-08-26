'use client'

import { useMemo, useState } from 'react'
import { buildProjection } from '@/lib/zonasi/client/projection'
import type { Marker, ProvinceSummary } from '@/lib/zonasi/query/zones'
import type { Selection } from '@/lib/zonasi/client/useZones'

const W = 1000
const H = 460

// Tokens are applied through `style`, not SVG presentation attributes:
// var() is not reliably resolved in attribute position.
const ZONE_FILL = [
  'var(--color-zone-0)', 'var(--color-zone-1)', 'var(--color-zone-2)',
  'var(--color-zone-3)', 'var(--color-zone-4)', 'var(--color-zone-5)',
] as const

interface Props {
  provinces: ProvinceSummary[]
  markers: Marker[]
  selection: Selection | null
  onSelect: (s: Selection | null) => void
}

export function ZonaMap({ provinces, markers, selection, onSelect }: Props) {
  const { features, path, project, codeOf } = useMemo(() => buildProjection(W, H), [])
  const [scale, setScale] = useState(1)

  const byCode = useMemo(
    () => new Map(provinces.map((p) => [p.code, p])),
    [provinces],
  )

  const selectedProvince = selection?.kind === 'province' ? selection.id : null

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-full w-full"
      role="group"
      aria-label="Peta zona distributor dan prosesor kaca Indonesia"
    >
      <g transform={`scale(${scale})`} style={{ transformOrigin: 'center' }}>
        {features.map((f) => {
          const code = codeOf(f)
          const summary = byCode.get(code)
          const isSelected = selectedProvince === code
          return (
            <path
              key={code}
              d={path(f)}
              role="button"
              tabIndex={0}
              aria-label={`${f.properties.PROVINSI}: ${summary?.customers ?? 0} pelanggan, ${summary?.prospects ?? 0} prospek`}
              className="cursor-pointer outline-none"
              vectorEffect="non-scaling-stroke"
              style={{
                fill: ZONE_FILL[summary?.bin ?? 0],
                stroke: isSelected
                  ? 'var(--color-primary)'
                  : 'var(--color-province-stroke)',
                strokeWidth: isSelected
                  ? 'var(--province-stroke-w-selected)'
                  : 'var(--province-stroke-w)',
              }}
              onClick={() =>
                onSelect(isSelected ? null : { kind: 'province', id: code })
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onSelect(isSelected ? null : { kind: 'province', id: code })
                }
              }}
            />
          )
        })}

        {markers.map((m) => {
          const pt = project(m.lng, m.lat)
          if (!pt) return null

          const isCustomer = m.kind === 'customer'
          // Constant screen size under zoom, so a dense zone never blobs.
          const r = (isCustomer ? 5.5 : 4) / scale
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
                  r={r + 3 / scale}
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
                r={Math.max(r, 11 / scale)}
                fill="transparent"
                role="button"
                tabIndex={0}
                aria-label={`${m.name}${m.city ? `, ${m.city}` : ''} — ${isCustomer ? 'pelanggan' : 'prospek'}`}
                className="cursor-pointer outline-none"
                onClick={() => onSelect({ kind: 'marker', id: m.id })}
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
        <ZoomButton x={0} label="−" onClick={() => setScale((s) => Math.max(1, s / 1.4))} />
        <ZoomButton x={32} label="+" onClick={() => setScale((s) => Math.min(8, s * 1.4))} />
        <ZoomButton x={64} label="⌂" onClick={() => setScale(1)} />
      </g>
    </svg>
  )
}

function ZoomButton({
  x, label, onClick,
}: { x: number; label: string; onClick: () => void }) {
  return (
    <g transform={`translate(${x},0)`} onClick={onClick} className="cursor-pointer">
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
