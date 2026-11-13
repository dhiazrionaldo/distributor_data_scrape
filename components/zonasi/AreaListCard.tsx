'use client'

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { KIND_LABEL } from '@/components/manage/labels'
import { BUSINESS_TYPE_LABEL, scoreBand } from '@/lib/zonasi/score/contract'
import { areaByCode } from '@/lib/zonasi/geo/areas'
import { buildAreaList, splitProspectsByTrade } from '@/lib/zonasi/client/areaList'
import type { Marker } from '@/lib/zonasi/query/summarize'
import type { Area, AreaLevel } from '@/lib/zonasi/types'
import { MapsLink } from './MapsLink'

const nf = new Intl.NumberFormat('id-ID')

/**
 * The tabs the card shows.
 *
 * `splitProspectsByTrade` also returns an `other` group — retail and unknown —
 * and there is no tab for it because it arrives empty: `buildZonesPayload`
 * stops making markers for the trades this business does not sell to, so the
 * tab counts here and the prospect totals on the area cards are the same
 * numbers rather than two views that have to be reconciled by eye.
 */
type Tab = 'distributor' | 'processor' | 'customer'

const TABS = ['distributor', 'processor', 'customer'] as const

/** What each tab is called, and the noun its empty state reads with. */
const TAB_LABEL: Record<Tab, string> = {
  distributor: 'Prospek Distributor',
  processor: 'Prosesor',
  // The customers of this business are its distributors, so the tab is named
  // for what they are rather than for the table they live in.
  customer: 'Distributor',
}

const TAB_NOUN: Record<Tab, string> = {
  distributor: 'prospek distributor',
  processor: 'prosesor',
  customer: 'distributor',
}

function emptyRecord<T>(value: () => T): Record<Tab, T> {
  return { distributor: value(), processor: value(), customer: value() }
}

/**
 * Every company in the open area, one tab per side of the channel.
 *
 * Kept mounted while a company's details are on show, so returning to the
 * list lands on the same tab. Scroll is restored by hand: the card is hidden
 * with display:none in the meantime, and a hidden element does not keep its
 * scroll offset.
 */
export function AreaListCard({
  area, childLevel, markers, active, hiddenByFilter, onSelect, onClose,
}: {
  area: Area
  /** The level the map is showing inside `area`; rows name their place at it. */
  childLevel: AreaLevel
  /** Already scoped to `area` and to the header filters. */
  markers: Marker[]
  /** False while details are shown in the card's place. */
  active: boolean
  /** One flag per side of the channel: the three prospect tabs share one. */
  hiddenByFilter: { prospect: boolean; customer: boolean }
  onSelect: (id: string) => void
  onClose: () => void
}) {
  const list = useMemo(() => buildAreaList(markers), [markers])
  const trade = useMemo(() => splitProspectsByTrade(list.prospects), [list.prospects])
  const rows: Record<Tab, Marker[]> = {
    distributor: trade.distributor,
    processor: trade.processor,
    customer: list.customers,
  }

  const [tab, setTab] = useState<Tab>('distributor')
  const scrollTop = useRef<Record<Tab, number>>(emptyRecord(() => 0))
  const scrollers = useRef<Record<Tab, HTMLDivElement | null>>(emptyRecord(() => null))

  useLayoutEffect(() => {
    if (!active) return
    for (const t of TABS) {
      const el = scrollers.current[t]
      if (el) el.scrollTop = scrollTop.current[t]
    }
  }, [active, tab])

  const panel = (t: Tab, rows: Marker[]) => (
    <TabsContent
      key={t}
      value={t}
      // Each tab keeps its own scroll position when another is picked.
      keepMounted
      className="min-h-0"
    >
      <div
        ref={(el) => { scrollers.current[t] = el }}
        onScroll={(e) => { scrollTop.current[t] = e.currentTarget.scrollTop }}
        className="h-full overflow-y-auto px-3 pb-3"
      >
        {rows.length === 0 ? (
          <p className="px-1 py-6 text-center text-sm text-muted-foreground">
            {hiddenByFilter[t === 'customer' ? 'customer' : 'prospect']
              ? `${TAB_LABEL[t]} disembunyikan oleh filter.`
              : `Belum ada ${TAB_NOUN[t]} di wilayah ini.`}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((m) => (
              <Row key={m.id} marker={m} childLevel={childLevel} onSelect={onSelect} />
            ))}
          </ul>
        )}
      </div>
    </TabsContent>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-start gap-2 px-4 pb-3 pt-3">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {area.level === 'province' ? 'Provinsi' : 'Kabupaten/Kota'}
          </div>
          <h2 className="truncate text-base font-semibold leading-snug">{area.name}</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup daftar"
          className="-mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as Tab)}
        className="min-h-0 flex-1"
      >
        <div className="px-3">
          <TabsList className="w-full">
            {TABS.map((t) => (
              <TabsTrigger key={t} value={t} className="min-w-0">
                <span className="truncate">{TAB_LABEL[t]}</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {nf.format(rows[t].length)}
                </span>
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {TABS.map((t) => panel(t, rows[t]))}
      </Tabs>
    </div>
  )
}

function Row({
  marker, childLevel, onSelect,
}: { marker: Marker; childLevel: AreaLevel; onSelect: (id: string) => void }) {
  const isCustomer = marker.kind === 'customer'
  const regionCode = childLevel === 'kecamatan' ? marker.kecCode : marker.kabCode
  const region = (regionCode ? areaByCode(regionCode)?.name : null) ?? marker.city
  const score = isCustomer ? null : marker.score
  // The trade a row names is whichever source actually judged it. The AI reads
  // the name, the Google categories and the review count together and
  // disagrees with the scraped kind on about a fifth of prospects, so showing
  // both would put two conflicting trades on one line.
  const scrapedKind = marker.placeKind && marker.placeKind !== 'unknown'
    ? KIND_LABEL[marker.placeKind]
    : null
  const tag = isCustomer
    ? marker.customerCode
    : score
      ? BUSINESS_TYPE_LABEL[score.businessType]
      : scrapedKind && `${scrapedKind} (hasil scraping)`

  return (
    <li className="flex items-center gap-1 rounded-md hover:bg-muted">
      <button
        type="button"
        onClick={() => onSelect(marker.id)}
        className="flex min-h-12 min-w-0 flex-1 items-center gap-2.5 px-1.5 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
      >
        <span
          aria-hidden
          className="h-2 w-2 shrink-0 rounded-full"
          style={{
            background: isCustomer ? 'var(--color-marker-customer)' : 'var(--color-marker-prospect)',
          }}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{marker.name}</span>
            {/* Prospects only: a customer has no judgement to show, and an em
                dash in its place would read as one that failed. The number
                carries the band in its accessible name rather than in colour. */}
            {!isCustomer && (
              <span
                className="shrink-0 font-mono text-[12px] font-medium tabular-nums"
                aria-label={score
                  ? `Kelayakan kunjungan ${score.visitScore} dari 100, ${scoreBand(score.visitScore)}`
                  : 'Belum dinilai AI'}
              >
                {score ? score.visitScore : '—'}
              </span>
            )}
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
            {region && <span className="truncate">{region}</span>}
            {tag && (
              <span className={`shrink-0 rounded border border-border px-1 ${isCustomer ? 'font-mono' : ''}`}>
                {tag}
              </span>
            )}
          </span>
        </span>
      </button>
      <MapsLink target={marker} compact />
    </li>
  )
}
