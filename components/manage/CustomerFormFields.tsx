'use client'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import type { CustomerDraft } from '@/lib/zonasi/manage/promote'
import { CoordinateFields } from './CoordinateFields'

/**
 * One customer's fields, for every form that writes a customer row.
 *
 * Lifted out of CustomerDialog when registering a prospect became a second way
 * to create one. Two copies of these eleven inputs is how the two dialogs
 * would end up offering different fields to the same table — and the server
 * reads them through one `readCustomerInput`, so the form they are read from
 * should be one thing too.
 *
 * Field ids are fixed rather than prefixed: only one of these dialogs is ever
 * open, and CoordinateFields hardcodes its own ids on the same assumption.
 */

export function Field({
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

export function CustomerFormFields({
  customer, provinces, coordinatesRequired = false, coordinateHint = 'Opsional',
}: {
  customer: CustomerDraft | null
  provinces: { code: string; name: string }[]
  /**
   * True when the row is being created from a scraped place, which always has
   * a point: dropping it would throw away the one coordinate in this system
   * that is known to be exact.
   */
  coordinatesRequired?: boolean
  coordinateHint?: string
}) {
  const provinceName = new Map(provinces.map((p) => [p.code, p.name]))

  return (
    <>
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
        required={coordinatesRequired}
        hint={coordinateHint}
      />
    </>
  )
}
