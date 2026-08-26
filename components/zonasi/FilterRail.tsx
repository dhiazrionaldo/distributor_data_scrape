'use client'

import type { ZonesPayload } from '@/lib/zonasi/query/zones'
import type { Filters } from '@/lib/zonasi/client/useZones'

const nf = new Intl.NumberFormat('id-ID')

interface Props {
  data: ZonesPayload
  filters: Filters
  reviewOpen: boolean
  onToggle: (key: 'cust' | 'pros', on: boolean) => void
  onProvince: (code: string | null) => void
  onOpenReview: () => void
}

export function FilterRail({
  data, filters, reviewOpen, onToggle, onProvince, onOpenReview,
}: Props) {
  // Counts always reflect the full dataset so the two stay comparable when
  // one category is switched off.
  const customers = data.markers.filter((m) => m.kind === 'customer').length
  const prospects = data.markers.filter((m) => m.kind === 'prospect').length

  return (
    <div className="flex flex-col gap-5">
      <section>
        <h2 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Kategori
        </h2>
        <LegendRow
          label="Pelanggan"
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
          Kepadatan zona
        </h2>
        <div className="flex items-center gap-1">
          {[0, 1, 2, 3, 4, 5].map((b) => (
            <div
              key={b}
              className="h-2.5 w-5 rounded-[2px] border border-border"
              style={{ background: `var(--color-zone-${b})` }}
            />
          ))}
        </div>
        <div className="mt-1 flex justify-between font-mono text-[10px] text-muted-foreground">
          <span>0</span>
          <span>50+</span>
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Provinsi
        </h2>
        <select
          value={filters.province ?? ''}
          onChange={(e) => onProvince(e.target.value || null)}
          className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm"
        >
          <option value="">Semua provinsi</option>
          {data.provinces.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name} ({nf.format(p.customers + p.prospects)})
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
        Perlu ditinjau · {nf.format(data.reviewCount)}
      </button>

      {data.unplacedCustomers.length > 0 && (
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {nf.format(data.unplacedCustomers.length)} pelanggan belum punya
          koordinat dan tidak tampil di peta.
        </p>
      )}
    </div>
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
