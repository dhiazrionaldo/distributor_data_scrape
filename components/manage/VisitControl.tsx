'use client'

import { useEffect, useState, useTransition } from 'react'
import { Ban, Check, History, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { setVisitVerdict, visitHistory } from '@/app/manage/actions'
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

/**
 * A native checkbox, styled.
 *
 * Deliberately not a shadcn/Radix checkbox: this repo does not have one, and a
 * new dependency for a tick that the platform already renders accessibly —
 * keyboard, screen reader, indeterminate-free — is not worth the bundle.
 */
export function RowCheckbox({
  checked, disabled, onChange, label,
}: {
  checked: boolean
  disabled?: boolean
  onChange: () => void
  label: string
}) {
  return (
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      aria-label={label}
      className="size-4 cursor-pointer rounded border-border accent-[var(--color-primary)] disabled:cursor-not-allowed disabled:opacity-40"
    />
  )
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
  placeIds, placeName, verdict, onDone, onSaved,
}: {
  placeIds: string[]
  /** One place's name, or "N lokasi" for a selection. */
  placeName: string
  verdict: VisitVerdict
  /** Fires on every close, including Batal and Esc. */
  onDone: () => void
  /** Fires only after a successful write, just before `onDone`. */
  onSaved?: () => void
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
      if (res.ok) { onSaved?.(); onDone() }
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
  const [history, setHistory] = useState(false)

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
        <button
          type="button"
          onClick={() => setHistory(true)}
          className="mt-1 ml-3.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          <History className="size-3" aria-hidden /> Riwayat
        </button>
        {history && (
          <VisitHistoryDialog
            placeId={placeId}
            placeName={placeName}
            onDone={() => setHistory(false)}
          />
        )}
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

/**
 * The bar that appears once rows are ticked. One reason covers the whole
 * selection, written in one transaction — a bulk decision is one decision.
 */
export function SelectionBar({
  placeIds, onDone,
}: {
  placeIds: string[]
  /** Called after a successful write, so the caller can clear its ticks. */
  onDone: () => void
}) {
  const [asking, setAsking] = useState<VisitVerdict | null>(null)

  if (placeIds.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-3 py-2">
      <span className="text-sm font-medium tabular-nums">{placeIds.length} dipilih</span>
      <div className="flex items-center gap-1">
        <Button size="xs" variant="outline" onClick={() => setAsking('layak')}>
          <Check /> Tandai layak
        </Button>
        <Button size="xs" variant="ghost" onClick={() => setAsking('tidak_layak')}>
          <Ban /> Tandai tidak layak
        </Button>
      </div>
      {asking && (
        <VisitReasonDialog
          placeIds={placeIds}
          placeName={`${placeIds.length} lokasi`}
          verdict={asking}
          onDone={() => setAsking(null)}
          onSaved={onDone}
        />
      )}
    </div>
  )
}

/** Every ruling this place ever carried, newest first. Fetched when the dialog
 *  opens — the way CustomerPicker fetches customers — rather than shipped for
 *  every row of every page. */
export function VisitHistoryDialog({
  placeId, placeName, onDone,
}: {
  placeId: string
  placeName: string
  onDone: () => void
}) {
  const [rows, setRows] = useState<PlaceVisit[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    visitHistory(placeId)
      .then((h) => {
        if (cancelled) return
        setRows(h.map((r) => ({
          verdict: r.verdict, reason: r.reason, decidedAt: r.decidedAt,
        })))
      })
      .catch(() => { if (!cancelled) setFailed(true) })
    return () => { cancelled = true }
  }, [placeId])

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onDone() }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Riwayat kelayakan</DialogTitle>
          <DialogDescription>{placeName}</DialogDescription>
        </DialogHeader>

        {failed ? (
          <p className="text-sm text-destructive">Gagal memuat riwayat.</p>
        ) : rows === null ? (
          <p className="text-sm text-muted-foreground">Memuat…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Belum ada keputusan.</p>
        ) : (
          <ol className="space-y-3">
            {rows.map((r, i) => (
              <li key={i} className="border-l-2 border-border pl-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] font-medium">{VERDICT_LABEL[r.verdict]}</span>
                  <span className="text-[11px] text-muted-foreground">{shortDate(r.decidedAt)}</span>
                </div>
                <p className="mt-0.5 text-xs leading-relaxed">{r.reason}</p>
              </li>
            ))}
          </ol>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onDone}>Tutup</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
