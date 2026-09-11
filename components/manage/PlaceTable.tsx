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
import { removePlace, revertPlace } from '@/app/manage/actions'
import { PlaceDialog, type PlaceFormValues } from './PlaceDialog'
import { TagControl } from './TagControl'
import { tagOf } from '@/lib/zonasi/manage/tagging'
import type { PlaceKind, MatchStatus } from '@/lib/zonasi/types'

const ALL_PROVINCES = '__all__'
const ALL_KINDS = '__all__'

const KIND_LABEL: Record<PlaceKind, string> = {
  distributor: 'distributor',
  retail: 'toko',
  unknown: '—',
}

const KIND_FILTER_OPTIONS: { value: PlaceKind; label: string }[] = [
  { value: 'distributor', label: 'Distributor' },
  { value: 'retail', label: 'Toko' },
  { value: 'unknown', label: 'Tidak diketahui' },
]

export interface PlaceTableRow {
  placeId: string
  name: string
  address: string | null
  city: string | null
  provinceCode: string
  kind: PlaceKind
  rating: number | null
  ratingCount: number | null
  lat: number
  lng: number
  edited: boolean
  tag: { status: MatchStatus; customerId: number | null } | null
}

/**
 * The page only hands over {status, customerId} rather than a full MatchRow
 * (it has no use for score or decidedAt), so rebuild just enough of one for
 * tagOf — which only ever reads .status — to answer correctly.
 */
function tagForRow(row: PlaceTableRow) {
  return tagOf(
    row.tag
      ? {
          placeId: row.placeId,
          customerId: row.tag.customerId,
          score: 0,
          status: row.tag.status,
          decidedAt: null,
        }
      : undefined,
  )
}

export function PlaceTable({
  rows, provinces, total, pageNum, pages, query, prov, kind,
}: {
  rows: PlaceTableRow[]
  provinces: { code: string; name: string }[]
  total: number
  pageNum: number
  pages: number
  query: string
  prov: string
  kind: string
}) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const [q, setQ] = useState(query)
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null)

  // undefined = closed, object = editing that row. There is no "create"
  // state: places come from the Google Places sweep, and a hand-created
  // prospect has no Google identity to match against.
  const [editing, setEditing] = useState<PlaceFormValues | undefined>(undefined)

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

  function onKindChange(value: string) {
    pushParams({ kind: value === ALL_KINDS ? null : value, page: null })
  }

  function rowToFormValues(row: PlaceTableRow): PlaceFormValues {
    return {
      placeId: row.placeId,
      name: row.name,
      address: row.address,
      city: row.city,
      provinceCode: row.provinceCode,
      kind: row.kind,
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
        <Select
          value={kind || ALL_KINDS}
          onValueChange={(value) => onKindChange(String(value))}
        >
          <SelectTrigger className="w-48">
            <SelectValue placeholder="Semua jenis" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_KINDS}>Semua jenis</SelectItem>
            {KIND_FILTER_OPTIONS.map((k) => (
              <SelectItem key={k.value} value={k.value}>{k.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nama</TableHead>
              <TableHead>Alamat</TableHead>
              <TableHead>Kota</TableHead>
              <TableHead>Provinsi</TableHead>
              <TableHead>Jenis</TableHead>
              <TableHead>Rating</TableHead>
              <TableHead>Tag</TableHead>
              <TableHead className="text-right">Aksi</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="text-center text-muted-foreground">
                  Tidak ada prospek yang cocok.
                </TableCell>
              </TableRow>
            )}
            {rows.map((row) => (
              <TableRow key={row.placeId}>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <span className="max-w-[240px] truncate">{row.name}</span>
                    {row.edited && (
                      <Badge variant="outline" className="shrink-0">diubah manual</Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <span className="block max-w-[220px] truncate text-muted-foreground">
                    {row.address || '–'}
                  </span>
                </TableCell>
                <TableCell>{row.city || '–'}</TableCell>
                <TableCell>{provinceLabel.get(row.provinceCode) ?? row.provinceCode}</TableCell>
                <TableCell>{KIND_LABEL[row.kind]}</TableCell>
                <TableCell>
                  {row.rating === null
                    ? '–'
                    : `${row.rating.toFixed(1)} (${row.ratingCount ?? 0})`}
                </TableCell>
                <TableCell>
                  <TagControl placeId={row.placeId} tag={tagForRow(row)} />
                </TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <Button variant="outline" size="sm" onClick={() => setEditing(rowToFormValues(row))}>
                      Ubah
                    </Button>
                    {row.edited && (
                      <form action={revertPlace}>
                        <input type="hidden" name="placeId" value={row.placeId} />
                        <Button type="submit" variant="outline" size="sm">
                          Kembalikan ke data asli
                        </Button>
                      </form>
                    )}
                    <form
                      action={removePlace}
                      onSubmit={(e) => {
                        if (!confirm(`Hapus "${row.name}"?`)) e.preventDefault()
                      }}
                    >
                      <input type="hidden" name="placeId" value={row.placeId} />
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
        <span>{total} prospek</span>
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
        <PlaceDialog
          place={editing}
          provinces={provinces}
          onOpenChange={(open) => {
            if (!open) setEditing(undefined)
          }}
        />
      )}
    </div>
  )
}
