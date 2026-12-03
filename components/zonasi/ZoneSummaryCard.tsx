'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Grouping, ZoneRow, ZoneSummary } from '@/lib/zonasi/client/zoneSummary'

const nf = new Intl.NumberFormat('id-ID')

/** One chip, so a click of an arrow moves a whole number of them. */
const CHIP_W = 132

/** How far the edge fade reaches, matching the arrow buttons it sits under. */
const FADE = 28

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
  summary, paneOpen, onPick, onGrouping,
}: {
  summary: ZoneSummary
  paneOpen: boolean
  onPick: (row: ZoneRow) => void
  onGrouping: (code: Grouping['code']) => void
}) {
  const empty = summary.rows.length === 0
  const scroller = useRef<HTMLDivElement>(null)

  // Which directions have more to show. Drives both the arrows and the fade,
  // so neither can promise content that is not there.
  const [more, setMore] = useState({ left: false, right: false })

  useEffect(() => {
    const el = scroller.current
    if (!el) return

    const measure = () => {
      // Functional update so an unchanged pair does not re-render on every
      // scroll event.
      setMore((prev) => {
        const next = {
          left: el.scrollLeft > 1,
          right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
        }
        return prev.left === next.left && prev.right === next.right ? prev : next
      })
    }

    // A new zone is a new list; staying scrolled into the middle of it would
    // hide the highest-ranked children, which are the point of the band.
    el.scrollLeft = 0
    measure()

    el.addEventListener('scroll', measure, { passive: true })
    const ro =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(el)
    window.addEventListener('resize', measure)

    return () => {
      el.removeEventListener('scroll', measure)
      ro?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [summary.rows, paneOpen])

  // A vertical wheel scrolls the strip sideways. Without this a mouse cannot
  // move it at all: the band is inside a viewport that does not scroll, and
  // the native scrollbar is hidden. Must be a non-passive native listener,
  // because React's onWheel cannot call preventDefault.
  useEffect(() => {
    const el = scroller.current
    if (!el) return

    function onWheel(e: WheelEvent) {
      const box = el as HTMLDivElement
      // Leave a genuine sideways gesture (trackpad) to the browser.
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      const max = box.scrollWidth - box.clientWidth
      if (max <= 0) return
      e.preventDefault()
      box.scrollLeft = Math.max(0, Math.min(max, box.scrollLeft + e.deltaY))
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const nudge = useCallback((direction: -1 | 1) => {
    scroller.current?.scrollBy({
      left: direction * CHIP_W * 3,
      behavior: 'smooth',
    })
  }, [])

  return (
    <div
      className={
        'flex h-[76px] items-stretch border-b border-border bg-card ' +
        // The detail pane is an overlay spanning the whole row, so it would
        // cover the right end of the strip. Padding reflows the CONTENT, never
        // the height, so the map below is untouched.
        // Card width plus its 12px inset from the edge.
        (paneOpen ? 'pr-[min(352px,80vw)]' : '')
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
        {summary.groupings.length > 0 && (
          <div
            role="group"
            aria-label="Kelompokkan menurut"
            className="mt-0.5 flex w-fit rounded border border-border p-px"
          >
            {summary.groupings.map((g) => (
              <button
                key={g.code}
                type="button"
                aria-pressed={summary.grouping === g.code}
                onClick={() => onGrouping(g.code)}
                className={
                  'rounded px-1.5 py-px text-[10px] font-medium leading-tight ' +
                  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring ' +
                  (summary.grouping === g.code
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground')
                }
              >
                {g.label}
              </button>
            ))}
          </div>
        )}
        {/* Switching a filter changes these numbers with no other signal, so
            the change is announced rather than silent. */}
        <span aria-live="polite" className="text-[11px] leading-tight">
          {/* <span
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
          </span> */}
          <span className="text-muted-foreground">
            {' '}Distributor · {summary.totals.coverage}% cakupan
          </span>
        </span>
      </div>

      {empty ? (
        <p className="flex items-center px-4 text-[12px] text-muted-foreground">
          Belum ada wilayah.
        </p>
      ) : (
        <div className="relative flex min-w-0 flex-1">
          <div
            ref={scroller}
            className="zone-band-scroll flex flex-1 items-stretch overflow-x-auto"
            // Only the ends that actually continue are faded, so the fade
            // never implies content that is not there.
            style={{ maskImage: fadeMask(more), WebkitMaskImage: fadeMask(more) }}
          >
            {summary.rows.map((row) => (
              <ZoneChip key={row.code} row={row} onPick={onPick} />
            ))}
          </div>

          {/* Mouse affordance only, and hidden from assistive tech: tabbing
              through the chips already scrolls them into view, so these would
              be a second route to something already reachable. */}
          {more.left && (
            <ScrollArrow side="left" onClick={() => nudge(-1)} />
          )}
          {more.right && (
            <ScrollArrow side="right" onClick={() => nudge(1)} />
          )}
        </div>
      )}
    </div>
  )
}

function fadeMask({ left, right }: { left: boolean; right: boolean }): string {
  if (!left && !right) return 'none'
  const from = left ? `transparent 0, #000 ${FADE}px` : '#000 0'
  const to = right ? `#000 calc(100% - ${FADE}px), transparent 100%` : '#000 100%'
  return `linear-gradient(to right, ${from}, ${to})`
}

function ScrollArrow({
  side, onClick,
}: { side: 'left' | 'right'; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      tabIndex={-1}
      aria-hidden="true"
      className={
        'absolute top-1/2 z-10 flex h-7 w-7 -translate-y-1/2 items-center ' +
        'justify-center rounded-full border border-border bg-card text-[13px] ' +
        'leading-none text-muted-foreground shadow-sm hover:bg-muted ' +
        'hover:text-foreground ' +
        (side === 'left' ? 'left-1' : 'right-1')
      }
    >
      {side === 'left' ? '‹' : '›'}
    </button>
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
        `${row.name}: ${nf.format(row.prospects)} prospek belum difollow up, ` +
        `${nf.format(row.customers)} Distributor`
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

      {/* <span className="flex items-baseline gap-1.5"> */}
        <span
          className="font-mono text-[10px] font-semibold leading-none"
          style={{ color: 'var(--color-marker-customer)' }}
        >
          Distributor : {nf.format(row.customers)}
        </span>
        {/* <span>
          /
        </span> */}
        <span
          className="font-mono text-[10px] leading-none"
          style={{ color: 'var(--color-marker-prospect)' }}
        >
          Prospects : {nf.format(row.prospects)}
        </span>
      {/* </span> */}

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
