'use client'

import Link from 'next/link'
import type { AreaSummary, ZonesPayload } from '@/lib/zonasi/query/summarize'
import type { Filters } from '@/lib/zonasi/client/useZones'
import { binLabels } from '@/lib/zonasi/query/bins'
import { childLevel } from '@/lib/zonasi/geo/areas'
import type { AreaLevel } from '@/lib/zonasi/types'
import { SettingsIcon } from 'lucide-react'

const nf = new Intl.NumberFormat('id-ID')

const LEVEL_NOUN: Record<AreaLevel, string> = {
  province: 'Provinsi',
  kabupaten: 'Kabupaten/Kota',
  kecamatan: 'Kecamatan',
}

interface Props {
  data: ZonesPayload
  /** Areas at the level currently on screen. */
  areas: AreaSummary[]
  level: AreaLevel
  filters: Filters
  reviewOpen: boolean
  /** A /manage session exists. Only changes where the button points. */
  canManage: boolean
  onToggle: (key: 'cust' | 'pros', on: boolean) => void
  onArea: (code: string | null) => void
  onWhitespace: (on: boolean) => void
  onOpenReview: () => void
}

export function FilterRail({
  data, areas, level, filters, reviewOpen, canManage,
  onToggle, onArea, onWhitespace, onOpenReview,
}: Props) {
  // Counts always reflect the full dataset so the two stay comparable when
  // one category is switched off.
  const customers = data.markers.filter((m) => m.kind === 'customer').length
  const prospects = data.markers.filter((m) => m.kind === 'prospect').length

  // Whitespace is counted at the level on screen, never the payload's
  // province figure — below the national view those differ.
  const whitespaceCount = areas.filter((a) => a.whitespace).length
  const labels = binLabels(level)
  const canDrill = childLevel(level) !== null

  return (
    <div className="flex flex-col gap-5">
      <section>
        <h2 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Kategori
        </h2>
        <LegendRow
          label="Customer"
          count={customers}
          on={filters.customer}
          color="var(--color-marker-customer)"
          onClick={() => onToggle('cust', !filters.customer)}
        />
        <LegendRow
          label="Prospek"
          count={prospects}
          on={filters.prospect}
          color="var(--color-marker-prospect)"
          onClick={() => onToggle('pros', !filters.prospect)}
        />
      </section>

      <section>
        <h2 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Warna wilayah
        </h2>
        <ul className="space-y-1">
          <ZoneKey token="var(--color-zone-prospect)" mix={50} label="Hanya prospek" />
          <ZoneKey token="var(--color-zone-both)" mix={50} label="Prospek + Customer" flag />
          <ZoneKey token="var(--color-zone-customer)" mix={16} label="Hanya Customer" />
          <ZoneKey token={null} mix={0} label="Belum ada data" />
        </ul>
        
      </section>

      <button
        type="button"
        onClick={() => onWhitespace(!filters.whitespaceOnly)}
        aria-pressed={filters.whitespaceOnly}
        className="flex h-9 w-full items-center gap-2 rounded-md px-3 text-sm"
        style={{
          borderColor: 'var(--color-marker-prospect)',
          borderStyle: 'solid',
          borderWidth: filters.whitespaceOnly ? 2 : 1,
        }}
      >
        {/* A miniature of the map treatment, so the control and the thing it
            filters look like each other. */}
        <span
          aria-hidden
          className="h-3 w-4 shrink-0 rounded-[2px]"
          style={{
            background: 'var(--color-zone-2)',
            boxShadow: 'inset 0 0 0 2px var(--color-marker-prospect)',
          }}
        />
        Prospek Area
        <span className="ml-auto font-mono">{nf.format(whitespaceCount)}</span>
      </button>

      <section>
        <h2 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {LEVEL_NOUN[level]}
        </h2>
        <select
          value=""
          onChange={(e) => onArea(e.target.value || null)}
          disabled={!canDrill}
          aria-label={`Telusuri ${LEVEL_NOUN[level].toLowerCase()}`}
          className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm disabled:opacity-50"
        >
          <option value="">
            {canDrill ? `Telusuri ${LEVEL_NOUN[level].toLowerCase()}…` : 'Wilayah terkecil'}
          </option>
          {areas.map((a) => (
            <option key={a.code} value={a.code}>
              {a.name} ({nf.format(a.prospects)} prospek)
            </option>
          ))}
        </select>
      </section>

      <button
        type="button"
        onClick={onOpenReview}
        aria-pressed={reviewOpen}
        className={
          data.reviewCount > 0
            ? 'h-9 rounded-md px-3 text-sm font-medium'
            : 'h-9 rounded-md bg-muted px-3 text-sm text-muted-foreground'
        }
        style={
          data.reviewCount > 0
            ? {
                // Warning, never a marker hue — a control must not read as a category.
                background: 'color-mix(in oklch, var(--color-warning) 12%, transparent)',
                color: 'var(--color-warning)',
              }
            : undefined
        }
      >
        Perlu review · {nf.format(data.reviewCount)}
      </button>

      {/* Always visible, so there is a way in without typing the URL. The
          session only picks the destination; /manage still guards itself. */}
      <Link
        href={canManage ? '/manage/customers' : '/manage/login'}
        className="flex h-9 items-center justify-center rounded-md border border-border px-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <SettingsIcon className="mr-2 h-4 w-4" />
        Data Management
      </Link>

      {/* {data.unplacedCustomers.length > 0 && (
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {nf.format(data.unplacedCustomers.length)} Customer belum punya
          koordinat dan tidak tampil di peta.
        </p>
      )} */}
    </div>
  )
}

/** One row of the zone-colour key: the swatch mirrors the map exactly. */
function ZoneKey({
  token, mix, label, flag = false,
}: { token: string | null; mix: number; label: string; flag?: boolean }) {
  return (
    <li className="flex items-center gap-2 text-[12px]">
      <span
        aria-hidden
        className="relative flex h-4 w-6 shrink-0 items-center justify-center rounded-[2px] border border-border"
        style={{
          background: token
            ? `color-mix(in oklch, ${token} ${mix}%, var(--color-zone-0))`
            : 'var(--color-zone-0)',
        }}
      >
        {flag && (
          <span
            className="flex h-3 w-3 items-center justify-center rounded-full text-[8px] font-bold leading-none"
            style={{
              background: 'var(--color-zone-both)',
              color: 'var(--color-marker-halo)',
            }}
          >
            !
          </span>
        )}
      </span>
      {label}
    </li>
  )
}

function LegendRow({
  label, count, on, color, onClick,
}: {
  label: string
  count: number
  on: boolean
  color: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className="flex w-full items-center gap-2 py-1 text-left"
    >
      <span
        className="h-2.5 w-2.5 shrink-0 rounded-full"
        style={{
          background: color,
          // Halo ring in the page background colour, matching the marker spec.
          boxShadow: '0 0 0 2px var(--color-marker-halo)',
          opacity: on ? 1 : 0.35,
        }}
      />
      <span className={on ? 'text-sm font-medium' : 'text-sm text-muted-foreground'}>
        {label}
      </span>
      <span
        className={
          on
            ? 'ml-auto font-mono text-sm text-muted-foreground'
            : 'ml-auto font-mono text-sm text-muted-foreground line-through'
        }
      >
        {nf.format(count)}
      </span>
    </button>
  )
}
