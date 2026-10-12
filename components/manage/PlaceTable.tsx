'use client'

import { useState, useTransition } from 'react'
import {
  Ban, Eraser, ExternalLink, Link2, MoreHorizontal, Pencil, SearchX, Star, Trash2, Undo2,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  Table, TableHeader, TableBody, TableRow, TableHead, TableCell,
} from '@/components/ui/table'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { removePlace, revertPlace } from '@/app/manage/actions'
import type { PlaceKind } from '@/lib/zonasi/types'
import { cn } from '@/lib/utils'
import { PlaceDialog, type PlaceFormValues } from './PlaceDialog'
import { CustomerPicker, TagStatus, useTagAction, type PlaceTag } from './TagControl'
import {
  ConfirmDialog, EmptyState, FilterChips, OptionSelect, Pagination, SearchBox, type ActiveFilter,
} from './TableParts'
import { KIND_LABEL } from './labels'
import { useUrlParams } from './useUrlParams'

export interface PlaceTableRow extends PlaceFormValues {
  /** City, or the kabupaten the point falls in when Google gave none. */
  areaName: string | null
  rating: number | null
  ratingCount: number | null
  edited: boolean
  tag: PlaceTag | null
}

const KINDS: PlaceKind[] = ['distributor', 'processor', 'retail', 'unknown']

export const TAG_FILTER_LABEL: Record<string, string> = {
  prospek: 'Prospek',
  customer: 'Customer MKR',
  saran: 'Perlu konfirmasi',
  belum: 'Belum dikonfirmasi',
  bukan: 'Bukan Customer',
}

const nf = new Intl.NumberFormat('id-ID')

type Pending =
  | { kind: 'delete'; row: PlaceTableRow }
  | { kind: 'revert'; row: PlaceTableRow }

function RowMenu({
  row, onEdit, onLink, onConfirm,
}: {
  row: PlaceTableRow
  onEdit: () => void
  onLink: () => void
  onConfirm: (p: Pending) => void
}) {
  const { apply, pending } = useTagAction(row.placeId)
  const decided = row.tag?.status === 'confirmed' || row.tag?.status === 'rejected'

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" disabled={pending} aria-label={`Aksi untuk ${row.name}`} />}
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Status</DropdownMenuLabel>
          <DropdownMenuItem onClick={onLink}>
            <Link2 /> {row.tag?.status === 'confirmed' ? 'Ganti Customer…' : 'Tandai sebagai Customer…'}
          </DropdownMenuItem>
          {row.tag?.status !== 'rejected' && (
            <DropdownMenuItem onClick={() => apply('prospek')}>
              <Ban /> Tandai bukan Customer
            </DropdownMenuItem>
          )}
          {decided && (
            <DropdownMenuItem onClick={() => apply('belum')}>
              <Eraser /> Hapus status
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Data</DropdownMenuLabel>
          <DropdownMenuItem onClick={onEdit}>
            <Pencil /> Edit
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => window.open(
              `https://www.google.com/maps/search/?api=1&query=${row.lat},${row.lng}`,
              '_blank', 'noopener,noreferrer',
            )}
          >
            <ExternalLink /> Buka di Google Maps
          </DropdownMenuItem>
          {row.edited && (
            <DropdownMenuItem onClick={() => onConfirm({ kind: 'revert', row })}>
              <Undo2 /> Batalkan perubahan
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => onConfirm({ kind: 'delete', row })}>
          <Trash2 /> Hapus
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function PlaceTable({
  rows, provinces, total, pageNum, pages, perPage, query, prov, kind, tag,
}: {
  rows: PlaceTableRow[]
  provinces: { code: string; name: string }[]
  total: number
  pageNum: number
  pages: number
  perPage: number
  query: string
  prov: string
  kind: string
  tag: string
}) {
  const { push, pending: loading } = useUrlParams()
  const [busy, startBusy] = useTransition()

  // There is no "add" here: places come from the Google Maps scan, and a
  // hand-made one would have no Google identity to match against.
  const [editing, setEditing] = useState<PlaceFormValues | undefined>(undefined)
  const [linking, setLinking] = useState<PlaceTableRow | null>(null)
  const [confirm, setConfirm] = useState<Pending | null>(null)

  const provinceName = new Map(provinces.map((p) => [p.code, p.name]))
  const clearAll = () => push({ q: null, prov: null, kind: null, tag: null, page: null })

  const filters: ActiveFilter[] = []
  if (query) filters.push({ label: `“${query}”`, clear: () => push({ q: null, page: null }) })
  if (prov) filters.push({ label: provinceName.get(prov) ?? prov, clear: () => push({ prov: null, page: null }) })
  if (kind) filters.push({ label: KIND_LABEL[kind as PlaceKind] ?? kind, clear: () => push({ kind: null, page: null }) })
  if (tag) filters.push({ label: TAG_FILTER_LABEL[tag] ?? tag, clear: () => push({ tag: null, page: null }) })

  function runConfirm() {
    if (!confirm) return
    const { kind: action, row } = confirm
    const fd = new FormData()
    fd.set('placeId', row.placeId)
    startBusy(async () => {
      try {
        if (action === 'delete') {
          await removePlace(fd)
          toast.success('Lokasi dihapus')
        } else {
          await revertPlace(fd)
          toast.success('Perubahan dibatalkan')
        }
        setConfirm(null)
      } catch {
        toast.error('Gagal menyimpan')
      }
    })
  }

  return (
    <div className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
      <div className="flex flex-col gap-3 border-b p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchBox
            value={query}
            onSearch={(q) => push({ q, page: null })}
            placeholder="Cari nama usaha atau kota…"
            pending={loading}
          />
          <OptionSelect
            value={prov}
            onChange={(v) => push({ prov: v, page: null })}
            options={provinces.map((p) => ({ value: p.code, label: p.name }))}
            allLabel="Semua provinsi"
          />
          <OptionSelect
            value={kind}
            onChange={(v) => push({ kind: v, page: null })}
            options={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
            allLabel="Semua jenis"
            className="h-9 w-full sm:w-40"
          />
        </div>
        <FilterChips filters={filters} onClearAll={clearAll} />
      </div>

      <div className={cn('transition-opacity', loading && 'pointer-events-none opacity-60')} aria-busy={loading}>
        {rows.length === 0 ? (
          <EmptyState
            icon={SearchX}
            title="Tidak ada data"
            description={filters.length > 0
              ? 'Ubah kata kunci atau filter.'
              : 'Belum ada data.'}
            action={filters.length > 0 && (
              <Button variant="outline" onClick={clearAll}>Hapus semua filter</Button>
            )}
          />
        ) : (
          <Table>
            <TableHeader className="bg-muted/50">
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Nama usaha</TableHead>
                <TableHead>Wilayah</TableHead>
                <TableHead className="hidden md:table-cell">Jenis</TableHead>
                <TableHead className="hidden lg:table-cell">Rating Google</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-12 pr-4"><span className="sr-only">Aksi</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.placeId}>
                  <TableCell className="max-w-[340px] py-3 pl-4">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditing(row)}
                        className="truncate text-left font-medium underline-offset-2 hover:text-primary hover:underline"
                      >
                        {row.name}
                      </button>
                      {row.edited && <Badge variant="outline" className="h-4 shrink-0 px-1.5 text-[10px]">Diedit</Badge>}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-muted-foreground" title={row.address ?? undefined}>
                      {row.address || '-'}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="text-sm">{row.areaName || '–'}</div>
                    <div className="text-xs text-muted-foreground">
                      {provinceName.get(row.provinceCode) ?? row.provinceCode}
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    <Badge variant={row.kind === 'distributor' ? 'default' : 'secondary'}>
                      {KIND_LABEL[row.kind]}
                    </Badge>
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    {row.rating === null ? (
                      <span className="text-sm text-muted-foreground">–</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-sm tabular-nums">
                        <Star className="size-3.5 fill-current" style={{ color: 'var(--zone-both)' }} aria-hidden />
                        {row.rating.toFixed(1)}
                        <span className="text-xs text-muted-foreground">({nf.format(row.ratingCount ?? 0)})</span>
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-[260px]">
                    <TagStatus placeId={row.placeId} placeName={row.name} tag={row.tag} />
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    <RowMenu
                      row={row}
                      onEdit={() => setEditing(row)}
                      onLink={() => setLinking(row)}
                      onConfirm={setConfirm}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <Pagination
        page={pageNum} pages={pages} total={total} perPage={perPage} noun="lokasi"
        onPage={(p) => push({ page: String(p) })}
      />

      {editing !== undefined && (
        <PlaceDialog
          place={editing}
          provinces={provinces}
          onOpenChange={(open) => { if (!open) setEditing(undefined) }}
        />
      )}

      {linking && (
        <CustomerPicker placeId={linking.placeId} placeName={linking.name} onClose={() => setLinking(null)} />
      )}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => { if (!open && !busy) setConfirm(null) }}
        icon={confirm?.kind === 'revert' ? Undo2 : Trash2}
        pending={busy}
        onConfirm={runConfirm}
        title={confirm?.kind === 'revert' ? 'Batalkan perubahan?' : 'Hapus lokasi?'}
        confirmLabel={confirm?.kind === 'revert' ? 'Batalkan perubahan' : 'Hapus'}
        description={
          confirm?.kind === 'revert'
            ? 'Data akan dikembalikan sesuai Google Maps.'
            : 'Lokasi tidak akan tampil di daftar dan peta, termasuk setelah scan berikutnya.'
        }
      />
    </div>
  )
}
