'use client'

import { useActionState, useEffect, useState } from 'react'
import { AlertCircle, Info, Loader2, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { registerCustomer } from '@/app/manage/actions'
import type { FormState } from '@/app/manage/types'
import { customerDraftFromPlace } from '@/lib/zonasi/manage/promote'
import { REASON_MAX } from '@/lib/zonasi/manage/tagging'
import { CustomerFormFields } from './CustomerFormFields'

/** Exported so the wording is checked where it is written, not inside a
 *  portal the test renderer cannot see. */
export const REGISTER_COPY = {
  title: 'Daftarkan jadi Customer MGF',
  /** The sentence that answers the complaint this dialog was built for. */
  effect: 'Setelah disimpan, lokasi ini berstatus Customer MGF dan satu baris Customer baru muncul di Data Customer.',
  prefill: 'Data di bawah diambil dari data prospek — periksa dan perbaiki sebelum disimpan.',
  reasonLabel: 'Alasan (opsional)',
  reasonPlaceholder: 'Mis. sudah order pertama, dikonfirmasi saat kunjungan…',
  save: 'Daftarkan Customer',
}

const initial: FormState = { error: null, ok: false }

/**
 * Registers one prospect as a customer of its own.
 *
 * The missing half of the old flow. "Tandai sebagai Customer" only ever
 * pointed a place at a customer the database already held, so an operator
 * could mark places all day and watch Data Customer never grow — which is what
 * it was reported as. This writes the row.
 *
 * A form rather than a one-click confirmation, for two reasons the data
 * forces: `customers.city` is NOT NULL while a scraped place's city can be
 * empty, so some prospects arrive with a required field blank; and the scraped
 * name is a shopfront label ("Toko Kaca Jaya") where the customer row usually
 * wants the badan-usaha form. The operator sees exactly what will be saved.
 *
 * Mounted only while open (see PlaceTable), so every open is a fresh mount:
 * useActionState starts clean, with no stale error or "ok" flag from the row
 * registered before it.
 */
export function RegisterCustomerDialog({
  place, provinces, onOpenChange,
}: {
  /** The prospect being registered. `PlaceTableRow` satisfies this. */
  place: {
    placeId: string
    name: string
    address: string | null
    city: string | null
    /** The kabupaten the point falls in, when Google gave no city. */
    areaName: string | null
    phone: string | null
    provinceCode: string
    lat: number
    lng: number
  }
  provinces: { code: string; name: string }[]
  onOpenChange: (open: boolean) => void
}) {
  const [state, formAction, pending] = useActionState(registerCustomer, initial)
  const [reason, setReason] = useState('')
  // `city` falls back to the kabupaten the point lands in. customers.city is
  // NOT NULL and Google rarely fills a city, so without this most rows would
  // open with a required field blank — and the kabupaten is the same fact, as
  // the Wilayah column already says. Still editable; a wrong guess is visible.
  const draft = customerDraftFromPlace({
    ...place,
    city: place.city ?? place.areaName,
  })

  useEffect(() => {
    if (!state.ok) return
    toast.success('Customer baru ditambahkan')
    onOpenChange(false)
  }, [state.ok, onOpenChange])

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{REGISTER_COPY.title}</DialogTitle>
          <DialogDescription>{place.name}</DialogDescription>
        </DialogHeader>

        {/* What the button does, before it is pressed. The old flow's whole
            problem was that its outcome did not match its label. */}
        <p className="flex items-start gap-2 rounded-lg bg-primary/5 px-3 py-2 text-sm text-muted-foreground ring-1 ring-primary/15">
          <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <span>
            {REGISTER_COPY.effect}
            {' '}
            {REGISTER_COPY.prefill}
          </span>
        </p>

        <form id="register-customer-form" action={formAction} className="space-y-5">
          <input type="hidden" name="placeId" value={place.placeId} />

          <CustomerFormFields
            customer={draft}
            provinces={provinces}
            coordinatesRequired
            coordinateHint="Dari titik Google Maps prospek ini — koordinat paling presisi yang ada, sebaiknya tidak diubah."
          />

          <div className="grid gap-2">
            <div className="flex items-baseline justify-between">
              <Label htmlFor="reason">{REGISTER_COPY.reasonLabel}</Label>
              <span className="text-xs tabular-nums text-muted-foreground">
                {reason.length}/{REASON_MAX}
              </span>
            </div>
            <Textarea
              id="reason"
              name="reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={REASON_MAX}
              disabled={pending}
              placeholder={REGISTER_COPY.reasonPlaceholder}
              className="min-h-20"
            />
            <p className="text-xs text-muted-foreground">
              Catatan ini tampil di kolom Alasan pada daftar Prospect.
            </p>
          </div>

          {state.error && (
            <p role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              {state.error}
            </p>
          )}
        </form>

        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" form="register-customer-form" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : <UserPlus />}
            {REGISTER_COPY.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
