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
import { savePlace } from '@/app/manage/actions'
import type { FormState } from '@/app/manage/types'
import type { PlaceKind } from '@/lib/zonasi/types'

export interface PlaceFormValues {
  placeId: string
  name: string
  address: string | null
  city: string | null
  provinceCode: string
  kind: PlaceKind
  lat: number
  lng: number
}

const KIND_OPTIONS: { value: PlaceKind; label: string }[] = [
  { value: 'distributor', label: 'Distributor' },
  { value: 'retail', label: 'Toko' },
  { value: 'unknown', label: 'Tidak diketahui' },
]

const initial: FormState = { error: null, ok: false }

/**
 * Mounted only while open (see PlaceTable), so every open is a fresh mount:
 * useActionState starts clean and there is no stale error or "ok" flag left
 * over from a previous save.
 */
export function PlaceDialog({
  onOpenChange, place, provinces,
}: {
  onOpenChange: (open: boolean) => void
  place: PlaceFormValues
  provinces: { code: string; name: string }[]
}) {
  const [state, formAction, pending] = useActionState(savePlace, initial)

  useEffect(() => {
    if (state.ok) onOpenChange(false)
  }, [state.ok, onOpenChange])

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Ubah prospek</DialogTitle>
          <DialogDescription>
            Perubahan disimpan sebagai koreksi manual dan tidak akan hilang saat pemindaian berikutnya berjalan.
          </DialogDescription>
        </DialogHeader>

        <form id="place-form" action={formAction} className="space-y-4">
          <input type="hidden" name="placeId" defaultValue={place.placeId} />

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="name">Nama *</Label>
              <Input id="name" name="name" defaultValue={place.name} required />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="address">Alamat</Label>
              <Input id="address" name="address" defaultValue={place.address ?? ''} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="city">Kota</Label>
              <Input id="city" name="city" defaultValue={place.city ?? ''} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="kind">Jenis</Label>
              <Select name="kind" defaultValue={place.kind}>
                <SelectTrigger id="kind" className="w-full">
                  <SelectValue placeholder="Pilih jenis" />
                </SelectTrigger>
                <SelectContent>
                  {KIND_OPTIONS.map((k) => (
                    <SelectItem key={k.value} value={k.value}>{k.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="provinceCode">Provinsi *</Label>
              <Select name="provinceCode" defaultValue={place.provinceCode || undefined}>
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
            Unlike a customer, a prospect exists only to be plotted, so lat/lng
            are required here rather than optional: a prospect with no
            location cannot appear on the map at all.
          */}
          <div
            className="rounded-lg border p-3"
            style={{ borderColor: 'var(--color-warning)', background: 'color-mix(in oklch, var(--color-warning) 8%, transparent)' }}
          >
            <p className="mb-2 text-[12px] font-medium" style={{ color: 'var(--color-warning)' }}>
              Koordinat peta — wajib diisi agar prospek muncul di peta.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="lat">Lat *</Label>
                <Input
                  id="lat" name="lat" type="number" step="any" inputMode="decimal"
                  defaultValue={place.lat}
                  placeholder="-6.20000"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lng">Lng *</Label>
                <Input
                  id="lng" name="lng" type="number" step="any" inputMode="decimal"
                  defaultValue={place.lng}
                  placeholder="106.81600"
                  required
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
          <Button type="submit" form="place-form" disabled={pending}>
            {pending ? 'Menyimpan…' : 'Simpan'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
