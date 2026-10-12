'use client'

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { KIND_LABEL } from '@/components/manage/labels'
import { areaByCode } from '@/lib/zonasi/geo/areas'
import { buildAreaList } from '@/lib/zonasi/client/areaList'
import type { Marker } from '@/lib/zonasi/query/summarize'
import type { Area, AreaLevel } from '@/lib/zonasi/types'
import { MapsLink } from './MapsLink'

const nf = new Intl.NumberFormat('id-ID')

type Tab = 'prospect' | 'customer'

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
  hiddenByFilter: Record<Tab, boolean>
  onSelect: (id: string) => void
  onClose: () => void
}) {
  const list = useMemo(() => buildAreaList(markers), [markers])
  const [tab, setTab] = useState<Tab>('prospect')
  const scrollTop = useRef<Record<Tab, number>>({ prospect: 0, customer: 0 })
  const scrollers = useRef<Record<Tab, HTMLDivElement | null>>({ prospect: null, customer: null })

  useLayoutEffect(() => {
    if (!active) return
    for (const t of ['prospect', 'customer'] as const) {
      const el = scrollers.current[t]
      if (el) el.scrollTop = scrollTop.current[t]
    }
  }, [active, tab])

  const panel = (t: Tab, rows: Marker[]) => (
    <TabsContent
      value={t}
      // Each tab keeps its own scroll position when the other is picked.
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
            {hiddenByFilter[t]
              ? `${t === 'prospect' ? 'Prospek' : 'Customer'} disembunyikan oleh filter.`
              : `Belum ada ${t === 'prospect' ? 'prospek' : 'customer'} di wilayah ini.`}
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
            <TabsTrigger value="prospect">
              Prospek
              <span className="font-mono text-[11px] text-muted-foreground">{nf.format(list.prospects.length)}</span>
            </TabsTrigger>
            <TabsTrigger value="customer">
              Customer
              <span className="font-mono text-[11px] text-muted-foreground">{nf.format(list.customers.length)}</span>
            </TabsTrigger>
          </TabsList>
        </div>
        {panel('prospect', list.prospects)}
        {panel('customer', list.customers)}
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
  const tag = isCustomer
    ? marker.customerCode
    : marker.placeKind && marker.placeKind !== 'unknown' ? KIND_LABEL[marker.placeKind] : null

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
          <span className="block truncate text-[13px] font-medium">{marker.name}</span>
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
