'use client'

import type { ZoneRow, ZoneSummary } from '@/lib/zonasi/client/zoneSummary'

const nf = new Intl.NumberFormat('id-ID')

/**
 * A fixed band above the map: the open zone, and its children ranked by
 * untapped prospects.
 *
 * Its height never changes. ZonaMap keys its pan/zoom on the measured
 * container size, so a band that grew or collapsed would silently reset the
 * view the user had just set — which is why the children scroll sideways
 * instead of expanding downwards.
 */
export function ZoneSummaryCard({
  summary, paneOpen, onPick,
}: {
  summary: ZoneSummary
  paneOpen: boolean
  onPick: (row: ZoneRow) => void
}) {
  const empty = summary.rows.length === 0

  return (
    <div
      className={
        'flex h-[76px] items-stretch border-b border-border bg-card ' +
        // The detail pane is an overlay spanning the whole row, so it would
        // cover the right end of the strip. Padding reflows the CONTENT, never
        // the height, so the map below is untouched.
        (paneOpen ? 'pr-[min(340px,80vw)]' : '')
      }
    >
      <div className="flex w-[196px] shrink-0 flex-col justify-center gap-0.5 border-r border-border px-4">
        <span className="text-[11px] font-medium uppercase leading-none tracking-[0.02em] text-muted-foreground">
          {summary.levelNoun}
        </span>
        <span
          title={summary.title}
          className="truncate text-[15px] font-semibold leading-tight"
        >
          {summary.title}
        </span>
        {/* Switching a filter changes these numbers with no other signal, so
            the change is announced rather than silent. */}
        <span aria-live="polite" className="text-[11px] leading-tight">
          <span
            className="font-mono"
            style={{ color: 'var(--color-marker-prospect)' }}
          >
            {nf.format(summary.totals.prospects)}
          </span>
          <span className="text-muted-foreground"> prospek · </span>
          <span
            className="font-mono"
            style={{ color: 'var(--color-marker-customer)' }}
          >
            {nf.format(summary.totals.customers)}
          </span>
          <span className="text-muted-foreground">
            {' '}pelanggan · {summary.totals.coverage}% cakupan
          </span>
        </span>
      </div>

      {empty ? (
        <p className="flex items-center px-4 text-[12px] text-muted-foreground">
          Belum ada wilayah untuk diringkas.
        </p>
      ) : (
        <div className="zone-band-scroll flex min-w-0 flex-1 items-stretch overflow-x-auto">
          {summary.rows.map((row) => (
            <ZoneChip key={row.code} row={row} onPick={onPick} />
          ))}
        </div>
      )}
    </div>
  )
}

function ZoneChip({
  row, onPick,
}: { row: ZoneRow; onPick: (row: ZoneRow) => void }) {
  return (
    <button
      type="button"
      onClick={() => onPick(row)}
      aria-label={
        `${row.name}: ${nf.format(row.prospects)} prospek belum digarap, ` +
        `${nf.format(row.customers)} pelanggan`
      }
      className={
        'flex w-[132px] shrink-0 flex-col justify-center gap-1.5 border-r ' +
        'border-border px-3 text-left hover:bg-muted focus-visible:outline-2 ' +
        'focus-visible:-outline-offset-2 focus-visible:outline-ring'
      }
      // Whitespace — demand with no MGF presence — carries a violet edge, the
      // same fact the map's violet fill encodes.
      style={
        row.whitespace
          ? { boxShadow: 'inset 2px 0 0 0 var(--color-marker-prospect)' }
          : undefined
      }
    >
      <span className="truncate text-[12px] leading-none text-muted-foreground">
        {row.name}
      </span>

      <span className="flex items-baseline gap-1.5">
        <span
          className="font-mono text-[18px] font-semibold leading-none"
          style={{ color: 'var(--color-marker-prospect)' }}
        >
          {nf.format(row.prospects)}
        </span>
        <span
          className="font-mono text-[12px] leading-none"
          style={{ color: 'var(--color-marker-customer)' }}
        >
          {nf.format(row.customers)}
        </span>
      </span>

      {/* Relative to the biggest row on screen, so the strip stays readable at
          every level rather than flat at the deepest one. */}
      <span
        aria-hidden
        className="block h-[3px] w-full overflow-hidden rounded-full"
        style={{ background: 'var(--color-zone-1)' }}
      >
        <span
          className="block h-full rounded-full"
          style={{
            width: `${Math.round(row.share * 100)}%`,
            background:
              'color-mix(in oklch, var(--color-zone-prospect) 30%, transparent)',
          }}
        />
      </span>
    </button>
  )
}
