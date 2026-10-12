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
import { savePlace } from '@/app/manage/actions'
import type { FormState } from '@/app/manage/types'
import type { PlaceKind } from '@/lib/zonasi/types'
import { CoordinateFields } from './CoordinateFields'
import { KIND_LABEL } from './labels'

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

const KINDS: PlaceKind[] = ['distributor', 'processor', 'retail', 'unknown']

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
    if (!state.ok) return
    toast.success('Data disimpan')
    onOpenChange(false)
  }, [state.ok, onOpenChange])

  const provinceName = new Map(provinces.map((p) => [p.code, p.name]))

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit lokasi</DialogTitle>
          <DialogDescription>
            Sumber: Google Maps
          </DialogDescription>
        </DialogHeader>

        <form id="place-form" action={formAction} className="space-y-5">
          <input type="hidden" name="placeId" defaultValue={place.placeId} />

          <section className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="name">Nama usaha<span className="text-destructive"> *</span></Label>
              <Input id="name" name="name" defaultValue={place.name} required autoFocus />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="kind">Jenis usaha</Label>
              <Select name="kind" defaultValue={place.kind}>
                <SelectTrigger id="kind" className="w-full">
                  <SelectValue>
                    {(v: PlaceKind | null) => (v ? KIND_LABEL[v] : 'Pilih jenis')}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {KINDS.map((k) => (
                    <SelectItem key={k} value={k}>{KIND_LABEL[k]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="city">Kota / kabupaten</Label>
              <Input id="city" name="city" defaultValue={place.city ?? ''} />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="address">Alamat</Label>
              <Input id="address" name="address" defaultValue={place.address ?? ''} />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="provinceCode">Provinsi<span className="text-destructive"> *</span></Label>
              <Select name="provinceCode" defaultValue={place.provinceCode || undefined} required>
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
            </div>
          </section>

          <CoordinateFields
            lat={place.lat}
            lng={place.lng}
            required
            hint=""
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
          <Button type="submit" form="place-form" disabled={pending}>
            {pending && <Loader2 className="animate-spin" />}
            Simpan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
