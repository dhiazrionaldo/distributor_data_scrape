'use client'

import { useActionState, useEffect } from 'react'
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
}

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

  useEffect(() => {
    if (state.ok) onOpenChange(false)
  }, [state.ok, onOpenChange])

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{customer ? 'Ubah pelanggan' : 'Tambah pelanggan'}</DialogTitle>
          <DialogDescription>
            {customer
              ? 'Perubahan disimpan sebagai koreksi manual dan tidak akan hilang saat data ERP diperbarui.'
              : 'Pelanggan baru dibuat langsung, tanpa menunggu data ERP.'}
          </DialogDescription>
        </DialogHeader>

        <form id="customer-form" action={formAction} className="space-y-4">
          <input type="hidden" name="code" defaultValue={customer?.code ?? ''} />

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="name">Nama pelanggan *</Label>
              <Input id="name" name="name" defaultValue={customer?.name ?? ''} required />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="title">Judul/toko</Label>
              <Input id="title" name="title" defaultValue={customer?.title ?? ''} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="phone">Telepon</Label>
              <Input id="phone" name="phone" defaultValue={customer?.phone ?? ''} />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="addr1">Alamat 1</Label>
              <Input id="addr1" name="addr1" defaultValue={customer?.addr1 ?? ''} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="addr2">Alamat 2</Label>
              <Input id="addr2" name="addr2" defaultValue={customer?.addr2 ?? ''} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="addr3">Alamat 3</Label>
              <Input id="addr3" name="addr3" defaultValue={customer?.addr3 ?? ''} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="city">Kota *</Label>
              <Input id="city" name="city" defaultValue={customer?.city ?? ''} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="postal">Kode pos</Label>
              <Input id="postal" name="postal" defaultValue={customer?.postal ?? ''} />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="provinceCode">Provinsi *</Label>
              <Select name="provinceCode" defaultValue={customer?.provinceCode || undefined}>
                <SelectTrigger id="provinceCode" className="w-full">
                  <SelectValue placeholder="Pilih provinsi" />
                </SelectTrigger>
                <SelectContent>
                  {provinces.map((p) => (
                    <SelectItem key={p.code} value={p.code}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/*
            Per the design's risk list: an M- row never geocodes itself, so an
            operator who misses lat/lng creates a customer invisible on the
            map. These fields get their own highlighted block rather than
            blending in as trailing optional inputs.
          */}
          <div
            className="rounded-lg border p-3"
            style={{ borderColor: 'var(--color-warning)', background: 'color-mix(in oklch, var(--color-warning) 8%, transparent)' }}
          >
            <p className="mb-2 text-[12px] font-medium" style={{ color: 'var(--color-warning)' }}>
              Koordinat peta — isi keduanya agar pelanggan muncul di peta.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="lat">Lat</Label>
                <Input
                  id="lat" name="lat" type="number" step="any" inputMode="decimal"
                  defaultValue={customer?.lat ?? ''}
                  placeholder="-6.20000"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lng">Lng</Label>
                <Input
                  id="lng" name="lng" type="number" step="any" inputMode="decimal"
                  defaultValue={customer?.lng ?? ''}
                  placeholder="106.81600"
                />
              </div>
            </div>
          </div>

          {state.error && (
            <p className="text-[13px]" style={{ color: 'var(--color-error)' }} role="alert">
              {state.error}
            </p>
          )}
        </form>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" form="customer-form" disabled={pending}>
            {pending ? 'Menyimpan…' : 'Simpan'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
