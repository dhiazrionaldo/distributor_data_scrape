'use client'

import { useEffect, useState, useTransition } from 'react'
import { Ban, Check, Info, Link2, Loader2, UserCheck, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Command, CommandDialog, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem,
} from '@/components/ui/command'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { setTag, searchCustomers } from '@/app/manage/actions'
import type { MatchStatus } from '@/lib/zonasi/types'
import { isSuggestion, type MarkerState } from '@/lib/zonasi/matchState'
import {
  requiresReason, validateReason, REASON_MAX, type TagChoice, type TagResult,
} from '@/lib/zonasi/manage/tagging'
import { shortDate } from '@/lib/zonasi/client/shortDate'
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
  /**
   * The operator's own words. Null for a machine link, which is explained by
   * its score and its distance, and for the decisions taken before the column
   * existed.
   */
  reason: string | null
  decidedAt: string | null
}

interface CustomerHit {
  id: number
  code: string
  name: string
}

export type { TagChoice }

interface ApplyOptions {
  customer?: { id: number; name: string }
  reason?: string | null
}

/**
 * Sends one tag decision and says what happened.
 *
 * Resolves with the server's own answer rather than toasting optimistically.
 * `setTag` has several ways to write nothing — a customer deleted since the
 * picker listed it, a rejection with no reason — and this used to report every
 * one of them as "Ditandai sebagai Customer", which is the one failure an
 * operator cannot see for themselves. The toast is raised here so all three
 * call sites word it the same way; the result is returned so a dialog can stay
 * open on failure.
 */
export function useTagAction(placeId: string) {
  const [pending, start] = useTransition()

  function apply(tag: TagChoice, opts: ApplyOptions = {}): Promise<TagResult> {
    const fd = new FormData()
    fd.set('placeId', placeId)
    fd.set('tag', tag)
    if (opts.customer) fd.set('customerId', String(opts.customer.id))
    if (opts.reason) fd.set('reason', opts.reason)

    return new Promise((resolve) => {
      start(async () => {
        let res: TagResult
        try {
          res = await setTag(fd)
        } catch {
          res = { ok: false, error: 'Gagal menyimpan' }
        }
        if (res.ok) {
          toast.success(
            tag === 'customer'
              ? 'Ditandai sebagai Customer'
              : tag === 'prospek'
                ? 'Ditandai bukan Customer'
                : 'Status dihapus',
          )
        } else {
          toast.error(res.error)
        }
        resolve(res)
      })
    })
  }

  return { apply, pending }
}

/**
 * The customer a row can be confirmed as without anyone choosing one.
 *
 * On a suggestion the matcher has already named a customer, so sending the
 * operator to the picker to find that same customer by hand repeats work the
 * row has done. Null elsewhere on purpose: a confirmed row's action is "Ganti
 * Customer", which is a choice by definition, and a rejected row's customer is
 * the one it was ruled out against — the last one to pre-fill a confirmation
 * with. A suggestion whose customer has since been deleted has no name to show
 * and falls back to the picker too.
 *
 * Load-bearing in two places at once: this is the condition under which the
 * Status cell grows its own Konfirmasi button, and therefore the condition
 * under which the row menu leaves that offer out rather than repeating it.
 * Both read it from here so they cannot drift into showing one without the
 * other.
 */
export function confirmableCustomer(
  tag: PlaceTag | null,
): { id: number; name: string } | null {
  if (!tag || !isSuggestion(tag.state)) return null
  if (tag.customerId === null || !tag.customerName) return null
  return { id: tag.customerId, name: tag.customerName }
}

/** The two decisions that carry a reason. 'belum' deletes the row instead. */
export type ReasonChoice = Extract<TagChoice, 'customer' | 'prospek'>

/** Exported so the wording is checked where it is written, not in a portal
 *  the test renderer cannot see. */
export const REASON_COPY: Record<ReasonChoice, {
  title: string
  label: string
  placeholder: string
  save: string
  /** What the write does beyond the status, said before it is pressed. */
  note: string
}> = {
  customer: {
    title: 'Tandai sebagai Customer MGF',
    label: 'Alasan (opsional)',
    placeholder: 'Mis. cocok dengan data ERP, dikonfirmasi saat kunjungan…',
    save: 'Tandai Customer',
    note: 'Data Customer yang ditautkan akan dilengkapi titik lokasi presisi dari prospek ini, dan nomor telepon atau alamat yang belum ada.',
  },
  prospek: {
    title: 'Tandai bukan Customer',
    label: 'Alasan',
    placeholder: 'Mis. sudah tutup, bukan jenis usaha yang sesuai, duplikat lokasi…',
    save: 'Tandai bukan Customer',
    note: 'Status Customer tidak berubah; keputusan ini hanya tentang lokasi ini.',
  },
}

/**
 * The picker's own wording, exported for the same reason REASON_COPY is: it
 * renders inside a command dialog's portal.
 *
 * "Pilih Customer" was the whole misunderstanding. It reads as choosing what
 * this place becomes, while what it does is point the place at a row that is
 * already in the database — which is why marking places as customers never
 * grew Data Customer. The title now names the action and the note says where
 * a new customer is actually made.
 */
export const PICKER_COPY = {
  title: 'Hubungkan ke Customer yang ada',
  note: 'Pilih Customer MGF yang sudah terdaftar. Ini tidak membuat Customer baru — untuk itu gunakan “Daftarkan jadi Customer MGF” di menu baris.',
} as const

/**
 * Asks why, then records the decision.
 *
 * A rejection cannot be saved without a reason (`requiresReason`): it points
 * at no customer row, so the sentence typed here is the only account of why
 * this place is not a customer. A confirmation can — the customer it points at
 * is that account — so the field is offered rather than demanded.
 *
 * Mounted only while open, so every open starts from an empty box.
 */
export function TagReasonDialog({
  placeId, placeName, choice, customer, onDone,
}: {
  placeId: string
  placeName: string
  choice: ReasonChoice
  /** The customer being linked, when the choice is 'customer'. */
  customer?: { id: number; name: string }
  onDone: () => void
}) {
  const [reason, setReason] = useState('')
  const { apply, pending } = useTagAction(placeId)
  const copy = REASON_COPY[choice]
  const required = requiresReason(choice)
  // The same rule the server applies, so the button is disabled in exactly the
  // cases `setTag` would refuse — including a reason past REASON_MAX, which no
  // separate client check would have caught.
  const checked = validateReason(choice, reason)
  const problem = checked.ok ? null : checked.error

  function save() {
    if (!checked.ok) return
    void apply(choice, { customer, reason }).then((res) => {
      // A failure keeps the dialog open with the text intact: the operator
      // either has something to fix, or has typing worth not losing.
      if (res.ok) onDone()
    })
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onDone() }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>
            {customer ? `${placeName} → ${customer.name}` : placeName}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <div className="flex items-baseline justify-between">
            <Label htmlFor="tag-reason">
              {copy.label}
              {required && <span className="text-destructive" aria-hidden> *</span>}
            </Label>
            <span className="text-xs tabular-nums text-muted-foreground">
              {reason.length}/{REASON_MAX}
            </span>
          </div>
          <Textarea
            id="tag-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={REASON_MAX}
            required={required}
            disabled={pending}
            placeholder={copy.placeholder}
            className="min-h-24"
            autoFocus
          />
          {problem && reason.length > 0 ? (
            <p className="text-xs text-destructive">{problem}</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {required
                ? 'Wajib diisi agar operator lain tahu dasar keputusan ini.'
                : 'Catatan ini tampil di kolom Alasan pada daftar Prospect.'}
            </p>
          )}
        </div>

        <p className="flex items-start gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {copy.note}
        </p>

        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onDone}>Batal</Button>
          <Button
            variant={choice === 'prospek' ? 'destructive' : 'default'}
            disabled={pending || !checked.ok}
            onClick={save}
          >
            {pending ? <Loader2 className="animate-spin" /> : choice === 'prospek' ? <Ban /> : <UserCheck />}
            {copy.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The status cell. A human decision shows as settled; the matcher's own guess
 * shows as a question, with the answer two clicks away — the map already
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
  const { pending } = useTagAction(placeId)
  const [asking, setAsking] = useState<
    { choice: ReasonChoice; customer?: { id: number; name: string } } | null
  >(null)

  if (tag?.state === 'customer-confirmed') {
    return (
      <div className="min-w-0">
        <StatusDot color="var(--marker-customer)" label="Customer MGF" />
        {tag.customerName && (
          <div className="mt-0.5 truncate pl-3.5 text-xs text-muted-foreground">{tag.customerName}</div>
        )}
      </div>
    )
  }

  if (tag?.state === 'prospect-rejected') {
    return <StatusDot color="var(--marker-prospect)" label="Bukan Customer" />
  }

  const customer = confirmableCustomer(tag)
  if (customer) {
    return (
      <div className="min-w-0">
        <Tooltip>
          <TooltipTrigger render={<span className="cursor-help" />}>
            <StatusDot color="var(--warning)" label="Perlu konfirmasi" />
          </TooltipTrigger>
          <TooltipContent>
            Dicocokkan otomatis dengan {customer.name}
          </TooltipContent>
        </Tooltip>
        <div className="mt-1 flex items-center gap-1 pl-3.5">
          <span className="max-w-[140px] truncate text-xs text-muted-foreground">{customer.name}</span>
          <Button
            size="xs" variant="outline" disabled={pending}
            onClick={() => setAsking({ choice: 'customer', customer })}
            aria-label={`Benar, ${placeName} adalah ${customer.name}`}
          >
            <Check /> Konfirmasi
          </Button>
          <Button
            size="xs" variant="ghost" disabled={pending}
            onClick={() => setAsking({ choice: 'prospek' })}
            aria-label={`Bukan, ${placeName} bukan Customer`}
          >
            <X /> Tolak
          </Button>
        </div>
        {asking && (
          <TagReasonDialog
            placeId={placeId}
            placeName={placeName}
            choice={asking.choice}
            customer={asking.customer}
            onDone={() => setAsking(null)}
          />
        )}
      </div>
    )
  }

  return <StatusDot color="var(--muted-foreground)" label="Belum dikonfirmasi" />
}

/**
 * Why the status says what it says.
 *
 * Its own column because the Status cell already carries a dot, a caption and
 * sometimes two buttons, and because a reason that only appears on hover is a
 * reason nobody reads. A rejection names the customer it was decided against
 * when there is one: `setTag` keeps that id rather than blanking it, so
 * "bukan PT Kaca" is a fact this row can state.
 */
export function TagReason({ tag }: { tag: PlaceTag | null }) {
  const decided = shortDate(tag?.decidedAt)
  const against = tag?.state === 'prospect-rejected' ? tag.customerName : null
  const meta = [decided, against && `bukan ${against}`].filter(Boolean).join(' · ')

  if (!tag?.reason) {
    return <div className="text-xs text-muted-foreground">{meta || '–'}</div>
  }

  return (
    <div className="min-w-0">
      <p className="line-clamp-2 text-xs leading-snug" title={tag.reason}>{tag.reason}</p>
      {meta && <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{meta}</p>}
    </div>
  )
}

/**
 * Search-and-pick for linking a place to a customer. Mounted only while open,
 * so each open starts from an empty search.
 *
 * Picking does not save: `onPicked` hands the customer back so the caller can
 * ask for a reason first, which keeps every write going through one dialog.
 */
export function CustomerPicker({
  placeName, onPicked, onClose,
}: {
  placeName: string
  onPicked: (customer: { id: number; name: string }) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<CustomerHit[]>([])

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
      title={PICKER_COPY.title}
      description={placeName}
    >
      <Command shouldFilter={false}>
        <CommandInput value={query} onValueChange={setQuery} placeholder="Cari Customer…" />
        <p className="border-b px-3 py-2 text-xs text-muted-foreground">{PICKER_COPY.note}</p>
        <CommandList>
          <CommandEmpty>Tidak ditemukan.</CommandEmpty>
          <CommandGroup heading="Customer">
            {hits.map((c) => (
              <CommandItem
                key={c.id}
                value={String(c.id)}
                onSelect={() => onPicked({ id: c.id, name: c.name })}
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
