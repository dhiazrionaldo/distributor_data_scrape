'use client'

import { useMemo, useRef, useState } from 'react'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import {
  Table, TableHeader, TableBody, TableRow, TableHead, TableCell,
} from '@/components/ui/table'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { removeCustomer, revertCustomer } from '@/app/manage/actions'
import { CustomerDialog, type CustomerFormValues } from './CustomerDialog'
import type { GeocodeStatus } from '@/lib/zonasi/types'

const ALL_PROVINCES = '__all__'

const GEOCODE_LABEL: Record<GeocodeStatus, string> = {
  exact: 'Tepat',
  approximate: 'Perkiraan',
  city_centroid: 'Pusat kota',
  failed: 'Gagal',
}

export interface CustomerTableRow {
  code: string
  name: string
  city: string
  provinceCode: string
  phone: string | null
  geocodeStatus: GeocodeStatus
  lat: number | null
  lng: number | null
  title: string | null
  addr1: string | null
  addr2: string | null
  addr3: string | null
  postal: string | null
  edited: boolean
}

export function CustomerTable({
  rows, provinces, total, pageNum, pages, query, prov,
}: {
  rows: CustomerTableRow[]
  provinces: { code: string; name: string }[]
  total: number
  pageNum: number
  pages: number
  query: string
  prov: string
}) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const [q, setQ] = useState(query)
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null)

  // undefined = closed, null = "Tambah pelanggan", object = editing that row.
  const [editing, setEditing] = useState<CustomerFormValues | null | undefined>(undefined)

  const provinceLabel = useMemo(
    () => new Map(provinces.map((p) => [p.code, p.name])),
    [provinces],
  )

  function pushParams(next: Record<string, string | null>) {
    const params = new URLSearchParams(searchParams.toString())
    for (const [key, value] of Object.entries(next)) {
      if (value === null || value === '') params.delete(key)
      else params.set(key, value)
    }
    const qs = params.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname)
  }

  function onSearchChange(value: string) {
    setQ(value)
    if (debounce.current) clearTimeout(debounce.current)
    debounce.current = setTimeout(() => pushParams({ q: value, page: null }), 300)
  }

  function onProvinceChange(value: string) {
    pushParams({ prov: value === ALL_PROVINCES ? null : value, page: null })
  }

  function rowToFormValues(row: CustomerTableRow): CustomerFormValues {
    return {
      code: row.code,
      title: row.title,
      name: row.name,
      addr1: row.addr1,
      addr2: row.addr2,
      addr3: row.addr3,
      city: row.city,
      provinceCode: row.provinceCode,
      postal: row.postal,
      phone: row.phone,
      lat: row.lat,
      lng: row.lng,
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input
          value={q}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Cari nama atau kota…"
          className="w-full max-w-xs"
        />
        <Select
          value={prov || ALL_PROVINCES}
          onValueChange={(value) => onProvinceChange(String(value))}
        >
          <SelectTrigger className="w-56">
            <SelectValue placeholder="Semua provinsi" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_PROVINCES}>Semua provinsi</SelectItem>
            {provinces.map((p) => (
              <SelectItem key={p.code} value={p.code}>{p.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button className="ml-auto" onClick={() => setEditing(null)}>
          Tambah pelanggan
        </Button>
      </div>

      <div className="rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Kode</TableHead>
              <TableHead>Nama</TableHead>
              <TableHead>Kota</TableHead>
              <TableHead>Provinsi</TableHead>
              <TableHead>Telepon</TableHead>
              <TableHead>Geocode</TableHead>
              <TableHead className="text-right">Aksi</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground">
                  Tidak ada pelanggan yang cocok.
                </TableCell>
              </TableRow>
            )}
            {rows.map((row) => (
              <TableRow key={row.code}>
                <TableCell className="font-mono text-[12px]">{row.code}</TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <span className="max-w-[280px] truncate">{row.name}</span>
                    {row.edited && (
                      <Badge variant="outline" className="shrink-0">diubah manual</Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell>{row.city || '–'}</TableCell>
                <TableCell>{provinceLabel.get(row.provinceCode) ?? row.provinceCode}</TableCell>
                <TableCell className="font-mono text-[12px]">{row.phone || '–'}</TableCell>
                <TableCell>
                  {row.lat === null || row.lng === null
                    ? <span style={{ color: 'var(--color-warning)' }}>Tidak ada koordinat</span>
                    : GEOCODE_LABEL[row.geocodeStatus]}
                </TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <Button variant="outline" size="sm" onClick={() => setEditing(rowToFormValues(row))}>
                      Ubah
                    </Button>
                    {row.edited && (
                      <form action={revertCustomer}>
                        <input type="hidden" name="code" value={row.code} />
                        <Button type="submit" variant="outline" size="sm">
                          Kembalikan ke data ERP
                        </Button>
                      </form>
                    )}
                    <form
                      action={removeCustomer}
                      onSubmit={(e) => {
                        if (!confirm(`Hapus pelanggan "${row.name}"?`)) e.preventDefault()
                      }}
                    >
                      <input type="hidden" name="code" value={row.code} />
                      <Button type="submit" variant="destructive" size="sm">
                        Hapus
                      </Button>
                    </form>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="mt-3 flex items-center justify-between text-[13px] text-muted-foreground">
        <span>{total} pelanggan</span>
        <div className="flex items-center gap-2">
          <Button
            variant="outline" size="sm"
            disabled={pageNum <= 1}
            onClick={() => pushParams({ page: String(pageNum - 1) })}
          >
            Sebelumnya
          </Button>
          <span>Halaman {pageNum} dari {pages}</span>
          <Button
            variant="outline" size="sm"
            disabled={pageNum >= pages}
            onClick={() => pushParams({ page: String(pageNum + 1) })}
          >
            Berikutnya
          </Button>
        </div>
      </div>

      {editing !== undefined && (
        <CustomerDialog
          customer={editing}
          provinces={provinces}
          onOpenChange={(open) => {
            if (!open) setEditing(undefined)
          }}
        />
      )}
    </div>
  )
}
