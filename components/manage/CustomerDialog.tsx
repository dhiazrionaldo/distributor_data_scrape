'use client'

import { useActionState, useEffect } from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { saveCustomer } from '@/app/manage/actions'
import type { FormState } from '@/app/manage/types'
import { CoordinateFields } from './CoordinateFields'

export interface CustomerFormValues {
  code: string
  title: string | null
  name: string
  addr1: string | null
  addr2: string | null
  addr3: string | null
  city: string
  provinceCode: string
  postal: string | null
  phone: string | null
  lat: number | null
  lng: number | null
  /** Hand-made (M-) rather than from the ERP. */
  manual: boolean
}

const initial: FormState = { error: null, ok: false }

function Field({
  id, label, required, className, children,
}: {
  id: string
  label: string
  required?: boolean
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={className ? `space-y-1.5 ${className}` : 'space-y-1.5'}>
      <Label htmlFor={id}>
        {label}{required && <span className="text-destructive"> *</span>}
      </Label>
      {children}
    </div>
  )
}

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

  const provinceName = new Map(provinces.map((p) => [p.code, p.name]))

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

          <section className="grid gap-3 sm:grid-cols-2">
            <Field id="name" label="Nama Customer" required className="sm:col-span-2">
              <Input id="name" name="name" defaultValue={customer?.name ?? ''} required autoFocus />
            </Field>
            <Field id="title" label="Badan usaha">
              <Input id="title" name="title" defaultValue={customer?.title ?? ''} placeholder="PT, CV, UD, Toko…" />
            </Field>
            <Field id="phone" label="Telepon">
              <Input id="phone" name="phone" type="tel" defaultValue={customer?.phone ?? ''} placeholder="0812…" />
            </Field>
          </section>

          <section className="space-y-3">
            <h3 className="text-sm font-medium">Alamat</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="addr1" label="Jalan" className="sm:col-span-2">
                <Input id="addr1" name="addr1" defaultValue={customer?.addr1 ?? ''} placeholder="Jl. …" />
              </Field>
              <Field id="addr2" label="Detail alamat" className="sm:col-span-2">
                <Input id="addr2" name="addr2" defaultValue={customer?.addr2 ?? ''} placeholder="Blok, nomor, RT/RW" />
              </Field>
              <Field id="addr3" label="Kelurahan / kecamatan" className="sm:col-span-2">
                <Input id="addr3" name="addr3" defaultValue={customer?.addr3 ?? ''} />
              </Field>
              <Field id="city" label="Kota / kabupaten" required>
                <Input id="city" name="city" defaultValue={customer?.city ?? ''} required />
              </Field>
              <Field id="postal" label="Kode pos">
                <Input id="postal" name="postal" inputMode="numeric" defaultValue={customer?.postal ?? ''} />
              </Field>
              <Field id="provinceCode" label="Provinsi" required className="sm:col-span-2">
                <Select name="provinceCode" defaultValue={customer?.provinceCode || undefined} required>
                  <SelectTrigger id="provinceCode" className="w-full">
                    <SelectValue placeholder="Pilih provinsi">
                      {(v: string | null) => (v ? provinceName.get(v) ?? v : 'Pilih provinsi')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {provinces.map((p) => (
                      <SelectItem key={p.code} value={p.code}>{p.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </section>

          <CoordinateFields
            lat={customer?.lat ?? null}
            lng={customer?.lng ?? null}
            required={false}
            hint="Opsional"
          />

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
