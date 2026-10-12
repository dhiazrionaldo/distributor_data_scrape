'use client'

import { useEffect, useState, useTransition } from 'react'
import { Check, Link2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Command, CommandDialog, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem,
} from '@/components/ui/command'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { setTag, searchCustomers } from '@/app/manage/actions'
import type { MatchStatus } from '@/lib/zonasi/types'
import { isSuggestion, type MarkerState } from '@/lib/zonasi/matchState'
import { StatusDot } from './labels'

export interface PlaceTag {
  status: MatchStatus
  /**
   * What the match means, from `markerStateOf` in the page that built this
   * row. `status` alone is not enough: a `confirmed` match whose customer was
   * deleted is a prospect, and only the state knows that.
   */
  state: MarkerState
  customerId: number | null
  customerName: string | null
}

interface CustomerHit {
  id: number
  code: string
  name: string
}

export type TagChoice = 'customer' | 'prospek' | 'belum'

/** Sends one tag decision and says what happened. */
export function useTagAction(placeId: string) {
  const [pending, start] = useTransition()

  function apply(tag: TagChoice, customer?: { id: number; name: string }) {
    const fd = new FormData()
    fd.set('placeId', placeId)
    fd.set('tag', tag)
    if (customer) fd.set('customerId', String(customer.id))
    start(async () => {
      try {
        await setTag(fd)
        toast.success(
          tag === 'customer'
            ? 'Ditandai sebagai Customer'
            : tag === 'prospek'
              ? 'Ditandai bukan Customer'
              : 'Status dihapus',
        )
      } catch {
        toast.error('Gagal menyimpan')
      }
    })
  }

  return { apply, pending }
}

/**
 * The status cell. A human decision shows as settled; the matcher's own guess
 * shows as a question, with the answer one click away — the map already
 * counts that guess as a customer, so a wrong one is worth catching here.
 *
 * Every branch is on `tag.state`, never `tag.status`, so this cell cannot
 * disagree with the cards or the map. The captions are this screen's own
 * wording rather than `STATE_LABEL`, which is written for the map's detail
 * panel ("Customer (dikonfirmasi)" is too long for a table cell).
 */
export function TagStatus({
  placeId, placeName, tag,
}: {
  placeId: string
  placeName: string
  tag: PlaceTag | null
}) {
  const { apply, pending } = useTagAction(placeId)

  if (tag?.state === 'customer-confirmed') {
    return (
      <div className="min-w-0">
        <StatusDot color="var(--marker-customer)" label="Customer MKR" />
        {tag.customerName && (
          <div className="mt-0.5 truncate pl-3.5 text-xs text-muted-foreground">{tag.customerName}</div>
        )}
      </div>
    )
  }

  if (tag?.state === 'prospect-rejected') {
    return <StatusDot color="var(--marker-prospect)" label="Bukan Customer" />
  }

  if (tag && isSuggestion(tag.state) && tag.customerId !== null && tag.customerName) {
    const customer = { id: tag.customerId, name: tag.customerName }
    return (
      <div className="min-w-0">
        <Tooltip>
          <TooltipTrigger render={<span className="cursor-help" />}>
            <StatusDot color="var(--warning)" label="Perlu konfirmasi" />
          </TooltipTrigger>
          <TooltipContent>
            Dicocokkan otomatis dengan {tag.customerName}
          </TooltipContent>
        </Tooltip>
        <div className="mt-1 flex items-center gap-1 pl-3.5">
          <span className="max-w-[140px] truncate text-xs text-muted-foreground">{tag.customerName}</span>
          <Button
            size="xs" variant="outline" disabled={pending}
            onClick={() => apply('customer', customer)}
            aria-label={`Benar, ${placeName} adalah ${tag.customerName}`}
          >
            <Check /> Konfirmasi
          </Button>
          <Button
            size="xs" variant="ghost" disabled={pending}
            onClick={() => apply('prospek')}
            aria-label={`Bukan, ${placeName} bukan Customer`}
          >
            <X /> Tolak
          </Button>
        </div>
      </div>
    )
  }

  return <StatusDot color="var(--muted-foreground)" label="Belum dikonfirmasi" />
}

/**
 * Search-and-pick for linking a place to a customer. Mounted only while open,
 * so each open starts from an empty search.
 */
export function CustomerPicker({
  placeId, placeName, onClose,
}: {
  placeId: string
  placeName: string
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<CustomerHit[]>([])
  const { apply } = useTagAction(placeId)

  useEffect(() => {
    const id = setTimeout(() => {
      void searchCustomers(query).then(setHits)
    }, 200)
    return () => clearTimeout(id)
  }, [query])

  return (
    <CommandDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title="Pilih Customer"
      description={placeName}
    >
      <Command shouldFilter={false}>
        <CommandInput value={query} onValueChange={setQuery} placeholder="Cari Customer…" />
        <CommandList>
          <CommandEmpty>Tidak ditemukan.</CommandEmpty>
          <CommandGroup heading="Customer">
            {hits.map((c) => (
              <CommandItem
                key={c.id}
                value={String(c.id)}
                onSelect={() => { apply('customer', c); onClose() }}
              >
                <Link2 className="text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{c.code}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
