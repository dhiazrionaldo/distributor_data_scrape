'use client'

import { useState, useTransition } from 'react'
import { Ban, Check, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { setVisitVerdict } from '@/app/manage/actions'
import { isCustomerState, type MarkerState } from '@/lib/zonasi/matchState'
import { REASON_MAX, type TagResult } from '@/lib/zonasi/manage/tagging'
import {
  validateVisitReason, VERDICT_LABEL, type VisitVerdict,
} from '@/lib/zonasi/visit/verdict'
import { shortDate } from '@/lib/zonasi/client/shortDate'
import { StatusDot } from './labels'

/** The ruling in force, as the page hands it to a row. Null when nobody has
 *  ruled. `reason` is never empty: the dialog refuses to save without one. */
export interface PlaceVisit {
  verdict: VisitVerdict
  reason: string
  decidedAt: string
}

/** Exported so the wording is checked where it is written, not in a portal the
 *  test renderer cannot see. */
export const VISIT_COPY: Record<VisitVerdict, {
  title: string
  label: string
  placeholder: string
  save: string
}> = {
  layak: {
    title: 'Tandai layak dikunjungi',
    label: 'Kenapa tempat ini layak dikunjungi?',
    placeholder: 'Mis. distributor kaca lembaran, 340 ulasan, dekat gudang Cikarang…',
    save: 'Tandai layak',
  },
  tidak_layak: {
    title: 'Tandai tidak layak dikunjungi',
    label: 'Kenapa tempat ini tidak layak dikunjungi?',
    placeholder: 'Mis. sudah tutup, cuma tukang kaca rumahan, duplikat lokasi…',
    save: 'Tandai tidak layak',
  },
}

/**
 * Sends one ruling, or the same ruling over a selection, and says what
 * happened.
 *
 * Resolves with the server's own answer rather than toasting optimistically:
 * `setVisitVerdict` has several ways to write nothing — a place deleted since
 * the page rendered, a reason that fails the shared check — and reporting
 * those as success is the one failure an operator cannot see for themselves.
 */
export function useVisitAction(placeIds: string[]) {
  const [pending, start] = useTransition()

  function apply(verdict: VisitVerdict, reason: string): Promise<TagResult> {
    // The action writes one history row per entry and does not dedupe, so an id
    // sent twice would be ruled twice. Dedupe here so the rows written and the
    // count in the toast both match what the operator selected.
    const ids = [...new Set(placeIds)]
    const fd = new FormData()
    for (const id of ids) fd.append('placeId', id)
    fd.set('verdict', verdict)
    fd.set('reason', reason)

    return new Promise((resolve) => {
      start(async () => {
        let res: TagResult
        try {
          res = await setVisitVerdict(fd)
        } catch {
          res = { ok: false, error: 'Gagal menyimpan' }
        }
        if (res.ok) {
          const what = VERDICT_LABEL[verdict].toLowerCase()
          toast.success(
            ids.length > 1
              ? `${ids.length} lokasi ditandai ${what}`
              : `Ditandai ${what}`,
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
 * Asks why, then records the ruling. Required on both verdicts, unlike the tag
 * dialog, where only a rejection must be justified.
 *
 * Mounted only while open, so every open starts from an empty box.
 */
export function VisitReasonDialog({
  placeIds, placeName, verdict, onDone,
}: {
  placeIds: string[]
  /** One place's name, or "N lokasi" for a selection. */
  placeName: string
  verdict: VisitVerdict
  onDone: () => void
}) {
  const [reason, setReason] = useState('')
  const { apply, pending } = useVisitAction(placeIds)
  const copy = VISIT_COPY[verdict]
  // The same function the server action calls, so the button is dead in
  // exactly the cases the action would refuse — including a reason past
  // REASON_MAX, which no separate client check would have caught.
  const checked = validateVisitReason(reason)
  const problem = checked.ok ? null : checked.error

  function save() {
    if (!checked.ok) return
    void apply(verdict, reason).then((res) => {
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
          <DialogDescription>{placeName}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <div className="flex items-baseline justify-between">
            <Label htmlFor="visit-reason">
              {copy.label}
              <span className="text-destructive" aria-hidden> *</span>
            </Label>
            <span className="text-xs tabular-nums text-muted-foreground">
              {reason.length}/{REASON_MAX}
            </span>
          </div>
          <Textarea
            id="visit-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={REASON_MAX}
            required
            disabled={pending}
            placeholder={copy.placeholder}
            className="min-h-24"
            autoFocus
          />
          {problem && reason.length > 0 ? (
            <p className="text-xs text-destructive">{problem}</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {verdict === 'tidak_layak'
                ? 'Lokasi ini akan disembunyikan dari peta, tapi datanya tetap tersimpan di sini.'
                : 'Catatan ini tampil di peta pada panel detail lokasi.'}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onDone}>Batal</Button>
          <Button
            variant={verdict === 'tidak_layak' ? 'destructive' : 'default'}
            disabled={pending || !checked.ok}
            onClick={save}
          >
            {pending ? <Loader2 className="animate-spin" /> : verdict === 'tidak_layak' ? <Ban /> : <Check />}
            {copy.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The Kelayakan cell.
 *
 * Branches on `state` before anything else: a customer is always worth
 * visiting, so the axis does not apply and offering the buttons would invite a
 * decision the map would then ignore. Same rule as `hiddenFromMap`.
 */
export function VisitCell({
  placeId, placeName, state, visit,
}: {
  placeId: string
  placeName: string
  state: MarkerState
  visit: PlaceVisit | null
}) {
  const [asking, setAsking] = useState<VisitVerdict | null>(null)

  if (isCustomerState(state)) {
    return <span className="text-sm text-muted-foreground">—</span>
  }

  if (visit) {
    const decided = shortDate(visit.decidedAt)
    const unworthy = visit.verdict === 'tidak_layak'
    return (
      <div className="min-w-0">
        <StatusDot
          color={unworthy ? 'var(--muted-foreground)' : 'var(--marker-prospect)'}
          label={VERDICT_LABEL[visit.verdict]}
        />
        <p className="mt-0.5 line-clamp-2 pl-3.5 text-xs leading-snug" title={visit.reason}>
          {visit.reason}
        </p>
        <p className="mt-0.5 truncate pl-3.5 text-[11px] text-muted-foreground">
          {[decided, unworthy && 'Disembunyikan dari peta'].filter(Boolean).join(' · ')}
        </p>
      </div>
    )
  }

  return (
    <div className="min-w-0">
      <StatusDot color="var(--muted-foreground)" label="Belum diputuskan" />
      <div className="mt-1 flex items-center gap-1 pl-3.5">
        <Button
          size="xs" variant="outline"
          onClick={() => setAsking('layak')}
          aria-label={`${placeName} layak dikunjungi`}
        >
          <Check /> Layak
        </Button>
        <Button
          size="xs" variant="ghost"
          onClick={() => setAsking('tidak_layak')}
          aria-label={`${placeName} tidak layak dikunjungi`}
        >
          <Ban /> Tidak layak
        </Button>
      </div>
      {asking && (
        <VisitReasonDialog
          placeIds={[placeId]}
          placeName={placeName}
          verdict={asking}
          onDone={() => setAsking(null)}
        />
      )}
    </div>
  )
}
