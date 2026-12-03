'use client'

import Link from 'next/link'
import type { AreaSummary, ZonesPayload } from '@/lib/zonasi/query/summarize'
import type { Filters } from '@/lib/zonasi/client/useZones'
import { childLevel } from '@/lib/zonasi/geo/areas'
import type { AreaLevel } from '@/lib/zonasi/types'
import { STATE_DASH } from './ZonaMap'
import { ORIGIN_LABEL, originOf } from '@/lib/zonasi/origin'
import { Download, SettingsIcon } from 'lucide-react'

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
  onToggle: (key: 'erp' | 'visit' | 'manual' | 'scrape', on: boolean) => void
  onArea: (code: string | null) => void
  onWhitespace: (on: boolean) => void
  onOpenReview: () => void
  onExport: () => void
}

export function FilterRail({
  data, areas, level, filters, reviewOpen, canManage,
  onToggle, onArea, onWhitespace, onOpenReview, onExport,
}: Props) {
  // Marker counts, not customer counts. A customer linked to several scraped
  // places is drawn once per place, so ERP reads 124 against 121 ERP rows in
  // `customers`. Saying "marker" in the heading is what stops that reading as
  // a contradiction.
  const erp = data.markers.filter((m) => m.origin === 'erp').length
  const visit = data.markers.filter((m) => m.origin === 'visit').length
  const manual = data.markers.filter((m) => m.origin === 'manual').length
  const scrape = data.markers.filter((m) => m.origin === 'scrape').length

  // Whitespace is counted at the level on screen, never the payload's
  // province figure — below the national view those differ.
  const whitespaceCount = areas.filter((a) => a.whitespace).length
  const canDrill = childLevel(level) !== null

  return (
    <div className="flex flex-col gap-5">
      <section>
        <h2 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Asal data · jumlah titik
        </h2>
        <LegendRow
          label={ORIGIN_LABEL.erp}
          count={erp}
          on={filters.erp}
          color="var(--color-marker-customer)"
          onClick={() => onToggle('erp', !filters.erp)}
        />
        <LegendRow
          label={ORIGIN_LABEL.visit}
          count={visit}
          on={filters.visit}
          color="var(--color-marker-customer)"
          dot
          onClick={() => onToggle('visit', !filters.visit)}
        />
        <LegendRow
          label={ORIGIN_LABEL.manual}
          count={manual}
          on={filters.manual}
          color="var(--color-marker-customer)"
          onClick={() => onToggle('manual', !filters.manual)}
        />
        <LegendRow
          label={ORIGIN_LABEL.scrape}
          count={scrape}
          on={filters.scrape}
          color="var(--color-marker-prospect)"
          onClick={() => onToggle('scrape', !filters.scrape)}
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

      {/* <section>
        <h2 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Panduan titik peta
        </h2>
        <ul className="space-y-3">
          <MarkerKey label="Sudah dikunjungi marketing" description="Titik kecil di tengah menandai data kunjungan." dot />
          <MarkerKey label="Kemungkinan toko yang sama" description="Sistem menemukan kecocokan dengan hasil scraping. Belum dikonfirmasi." dash={STATE_DASH['customer-auto']} />
          <MarkerKey label="Kecocokan perlu dicek" description="Pastikan kedua data memang milik toko yang sama." dash={STATE_DASH['customer-review']} />
          <MarkerKey label="Lokasi perkiraan" description="Posisi di peta belum tentu tepat di lokasi toko." thin />
        </ul>
      </section> */}
      
      {data.unplacedCustomers.length > 0 && (
        <details className="text-[11px] leading-relaxed text-muted-foreground">
          <summary className="cursor-pointer">
            {nf.format(data.unplacedCustomers.length)} Customer belum punya koordinat
          </summary>
          <p className="my-2">Tidak tampil di peta. Periksa alamat atau koordinat di Data Management.</p>
          <ul className="max-h-48 space-y-2 overflow-y-auto">
            {data.unplacedCustomers.map(c => (
              <li key={c.id}>
                <span className="block font-medium">{c.name}</span>
                {ORIGIN_LABEL[originOf(c.code)]} · {c.code} · {c.city}
              </li>
            ))}
          </ul>
        </details>
      )}
      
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
        Cek kecocokan data · {nf.format(data.reviewCount)}
      </button>

      {/* Not wired to the toggles above: the export dialog carries its own
          province and origin lists, so what it downloads is what it shows. */}
      <button
        type="button"
        onClick={onExport}
        className="flex h-9 items-center justify-center rounded-md border border-border px-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <Download className="mr-2 h-4 w-4" />
        Export Excel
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

/** One row of the marker key. The swatch mirrors ZonaMap's marker attributes.
 *  Guarded: the dash patterns, which come from the exported STATE_DASH.
 *  Repeated by hand, so they CAN drift if the map changes: the radius (5.5),
 *  the stroke widths (2, or 1 for approximate), the halo stroke and fill
 *  tokens, and the centre dot (r 1.75). */
function MarkerKey({
  label, description, dash, dot = false, thin = false,
}: { label: string; description: string; dash?: string; dot?: boolean; thin?: boolean }) {
  return (
    <li className="flex items-start gap-2 text-[12px]">
      <svg aria-hidden width="24" height="16" viewBox="0 0 24 16" className="shrink-0">
        <circle
          cx="12" cy="8" r="5.5"
          fill="var(--color-marker-customer)"
          stroke="var(--color-marker-halo)"
          strokeWidth={thin ? 1 : 2}
          strokeDasharray={dash}
        />
        {dot && <circle cx="12" cy="8" r="1.75" fill="var(--color-marker-halo)" />}
      </svg>
      <div>
        <p className="font-medium">{label}</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{description}</p>
      </div>
    </li>
  )
}

function LegendRow({
  label, count, on, color, dot = false, onClick,
}: {
  label: string
  count: number
  on: boolean
  color: string
  dot?: boolean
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
        className="relative flex h-2.5 w-2.5 shrink-0 items-center justify-center rounded-full"
        style={{
          background: color,
          // Halo ring in the page background colour, matching the marker spec.
          boxShadow: '0 0 0 2px var(--color-marker-halo)',
          opacity: on ? 1 : 0.35,
        }}
      >
        {dot && (
          <span
            aria-hidden
            className="h-1 w-1 rounded-full"
            style={{ background: 'var(--color-marker-halo)' }}
          />
        )}
      </span>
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
