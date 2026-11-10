'use client'

import { useActionState, useEffect } from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { saveCustomer } from '@/app/manage/actions'
import type { FormState } from '@/app/manage/types'
import type { CustomerDraft } from '@/lib/zonasi/manage/promote'
import { CustomerFormFields } from './CustomerFormFields'

/**
 * The shape this form reads and writes. An alias rather than a second
 * declaration: `customerDraftFromPlace` builds one of these from a scraped
 * place to prefill the register dialog, and two identical interfaces would
 * drift the moment a column is added.
 */
export type CustomerFormValues = CustomerDraft

const initial: FormState = { error: null, ok: false }

/**
 * Mounted only while open (see CustomerTable), so every open is a fresh
 * mount: useActionState starts clean and there is no stale error or "ok"
 * flag left over from a previous save.
 */
export function CustomerDialog({
  onOpenChange, customer, provinces,
}: {
  onOpenChange: (open: boolean) => void
  customer: CustomerFormValues | null
  provinces: { code: string; name: string }[]
}) {
  const [state, formAction, pending] = useActionState(saveCustomer, initial)
  const creating = customer === null
  const fromErp = customer !== null && !customer.manual

  useEffect(() => {
    if (!state.ok) return
    toast.success(creating ? 'Customer ditambahkan' : 'Data disimpan')
    onOpenChange(false)
  }, [state.ok, onOpenChange, creating])

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{creating ? 'Tambah Customer' : 'Edit Customer'}</DialogTitle>
          <DialogDescription>
            {creating
              ? 'Kode Customer dibuat otomatis.'
              : fromErp
                ? `Kode ERP: ${customer.code}`
                : `Kode: ${customer.code}`}
          </DialogDescription>
        </DialogHeader>

        <form id="customer-form" action={formAction} className="space-y-5">
          <input type="hidden" name="code" defaultValue={customer?.code ?? ''} />

          <CustomerFormFields customer={customer} provinces={provinces} />

          {state.error && (
            <p role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              {state.error}
            </p>
          )}
        </form>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" form="customer-form" disabled={pending}>
            {pending && <Loader2 className="animate-spin" />}
            {creating ? 'Tambah Customer' : 'Simpan'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
