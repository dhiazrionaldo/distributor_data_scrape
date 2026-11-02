'use client'

import { useState, useTransition } from 'react'
import {
  Ban, Eraser, ExternalLink, Link2, MoreHorizontal, Pencil, SearchX, Star, Trash2,
  Undo2,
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
import {
  confirmableCustomer, CustomerPicker, TagReason, TagReasonDialog, TagStatus,
  useTagAction, type PlaceTag, type ReasonChoice,
} from './TagControl'
import {
  ConfirmDialog, EmptyState, FilterChips, OptionSelect, Pagination, SearchBox, type ActiveFilter,
} from './TableParts'
import { KIND_LABEL } from './labels'
import { useUrlParams } from './useUrlParams'
import { RowCheckbox, SelectionBar, VisitCell, type PlaceVisit } from './VisitControl'
import { isCustomerState } from '@/lib/zonasi/matchState'
import { tickedRows } from '@/lib/zonasi/manage/selection'

export interface PlaceTableRow extends PlaceFormValues {
  /** City, or the kabupaten the point falls in when Google gave none. */
  areaName: string | null
  rating: number | null
  ratingCount: number | null
  edited: boolean
  tag: PlaceTag | null
  /** The visit ruling in force, or null. Null on a customer row too, where the
   *  cell renders an em dash rather than an offer. */
  visit: PlaceVisit | null
}

const KINDS: PlaceKind[] = ['distributor', 'processor', 'retail', 'unknown']

export const TAG_FILTER_LABEL: Record<string, string> = {
  prospek: 'Prospek',
  customer: 'Customer MGF',
  saran: 'Perlu konfirmasi',
  belum: 'Belum dikonfirmasi',
  bukan: 'Bukan Customer',
}

export const VISIT_FILTER_LABEL: Record<string, string> = {
  layak: 'Layak dikunjungi',
  'tidak-layak': 'Tidak layak dikunjungi',
  belum: 'Kelayakan belum diputuskan',
}

const nf = new Intl.NumberFormat('id-ID')

type Pending =
  | { kind: 'delete'; row: PlaceTableRow }
  | { kind: 'revert'; row: PlaceTableRow }

/**
 * Every branch is on `row.tag?.state`, the same rule the Status cell, the
 * cards and the map use. Asking `status` instead put this menu at odds with
 * the cell beside it: a `confirmed` match whose customer has been deleted
 * reads "Belum dikonfirmasi" in the cell, while the menu went on offering to
 * change a customer that is not there.
 *
 * The labels are the Status cell's own words ("Customer MGF", "bukan
 * Customer") rather than a third vocabulary. The previous ones said the
 * opposite of what they did: "Prospect Customer" opened the picker that marks
 * a place AS a customer, and "Bukan Prospect Customer" wrote the rejection.
 */
function RowMenu({
  row, onEdit, onLink, onReject, onConfirm,
}: {
  row: PlaceTableRow
  onEdit: () => void
  /** Opens the picker: the one thing the Status cell's buttons cannot do. */
  onLink: () => void
  onReject: () => void
  onConfirm: (p: Pending) => void
}) {
  const { apply, pending } = useTagAction(row.placeId)
  const state = row.tag?.state
  const suggested = confirmableCustomer(row.tag)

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
          {/* A suggestion already carries its own Konfirmasi button in the
              Status cell one column over — `confirmableCustomer` decides both,
              so the two cannot disagree — and repeating that offer here was
              only a second door to the same dialog. What the cell cannot do is
              send the row to a different customer, which is what is left. */}
          <DropdownMenuItem onClick={onLink}>
            <Link2 />
            {suggested
              ? 'Pilih Customer lain…'
              : state === 'customer-confirmed' ? 'Ganti Customer…' : 'Pilih Customer…'}
          </DropdownMenuItem>
          {state !== 'prospect-rejected' && (
            <DropdownMenuItem onClick={onReject}>
              <Ban /> Tandai bukan Customer…
            </DropdownMenuItem>
          )}
          {/* Offered whenever there is a row to delete, which is all this
              does. Gating it on the status string hid it from the rows that
              most need clearing: a match pointing at a deleted customer. */}
          {row.tag !== null && (
            <DropdownMenuItem onClick={() => void apply('belum')}>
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
  rows, provinces, total, pageNum, pages, perPage, query, prov, kind, tag, kelayakan,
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
  kelayakan: string
}) {
  const { push, pending: loading } = useUrlParams()
  const [busy, startBusy] = useTransition()

  // There is no "add" here: places come from the Google Maps scan, and a
  // hand-made one would have no Google identity to match against.
  const [editing, setEditing] = useState<PlaceFormValues | undefined>(undefined)
  const [linking, setLinking] = useState<PlaceTableRow | null>(null)
  // The one dialog every tag decision from this menu goes through, so a reason
  // cannot be skipped by taking a different route to the same write.
  const [asking, setAsking] = useState<{
    row: PlaceTableRow
    choice: ReasonChoice
    customer?: { id: number; name: string }
  } | null>(null)
  const [confirm, setConfirm] = useState<Pending | null>(null)

  // Ticks live per page on purpose. "Select every row matching this filter"
  // would be one click that hides thousands of places.
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const selectable = rows.filter((r) => !isCustomerState(r.tag?.state ?? 'prospect-none'))
  // Derived from the rows on screen, not from `selected`: a tick left over from
  // another page or filter is inert, so the count and the bulk write can only
  // ever cover rows the operator can currently see.
  const ticked = tickedRows(rows, selected, (r) => !isCustomerState(r.tag?.state ?? 'prospect-none'))
  const allTicked = selectable.length > 0 && ticked.length === selectable.length

  const toggle = (placeId: string) => setSelected((prev) => {
    const next = new Set(prev)
    if (next.has(placeId)) next.delete(placeId)
    else next.add(placeId)
    return next
  })
  const toggleAll = () => setSelected(
    allTicked ? new Set() : new Set(selectable.map((r) => r.placeId)),
  )

  const provinceName = new Map(provinces.map((p) => [p.code, p.name]))
  const clearAll = () => push({ q: null, prov: null, kind: null, tag: null, kelayakan: null, page: null })

  const filters: ActiveFilter[] = []
  if (query) filters.push({ label: `“${query}”`, clear: () => push({ q: null, page: null }) })
  if (prov) filters.push({ label: provinceName.get(prov) ?? prov, clear: () => push({ prov: null, page: null }) })
  if (kind) filters.push({ label: KIND_LABEL[kind as PlaceKind] ?? kind, clear: () => push({ kind: null, page: null }) })
  if (tag) filters.push({ label: TAG_FILTER_LABEL[tag] ?? tag, clear: () => push({ tag: null, page: null }) })
  if (kelayakan) {
    filters.push({
      label: VISIT_FILTER_LABEL[kelayakan] ?? kelayakan,
      clear: () => push({ kelayakan: null, page: null }),
    })
  }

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
        <SelectionBar
          placeIds={ticked.map((r) => r.placeId)}
          onDone={() => setSelected(new Set())}
        />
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
                <TableHead className="w-10 pl-4">
                  <RowCheckbox
                    checked={allTicked}
                    onChange={toggleAll}
                    label="Pilih semua lokasi di halaman ini"
                  />
                </TableHead>
                <TableHead>Nama usaha</TableHead>
                <TableHead>Wilayah</TableHead>
                <TableHead className="hidden md:table-cell">Jenis</TableHead>
                <TableHead className="hidden lg:table-cell">Rating Google</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden lg:table-cell">Alasan</TableHead>
                <TableHead className="hidden xl:table-cell">Kelayakan</TableHead>
                <TableHead className="w-12 pr-4"><span className="sr-only">Aksi</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.placeId}>
                  <TableCell className="w-10 pl-4">
                    <RowCheckbox
                      checked={selected.has(row.placeId)}
                      disabled={isCustomerState(row.tag?.state ?? 'prospect-none')}
                      onChange={() => toggle(row.placeId)}
                      label={`Pilih ${row.name}`}
                    />
                  </TableCell>
                  <TableCell className="max-w-[340px] py-3">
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
                  <TableCell className="hidden max-w-[220px] lg:table-cell">
                    <TagReason tag={row.tag} />
                  </TableCell>
                  <TableCell className="hidden max-w-[240px] xl:table-cell">
                    <VisitCell
                      placeId={row.placeId}
                      placeName={row.name}
                      state={row.tag?.state ?? 'prospect-none'}
                      visit={row.visit}
                    />
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    <RowMenu
                      row={row}
                      onEdit={() => setEditing(row)}
                      onLink={() => setLinking(row)}
                      onReject={() => setAsking({ row, choice: 'prospek' })}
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
        <CustomerPicker
          placeName={linking.name}
          onPicked={(customer) => {
            // The pick goes to the reason dialog rather than straight to the
            // database: the picker closes, the reason is asked once, and only
            // one place in this screen can write a confirmation.
            setAsking({ row: linking, choice: 'customer', customer })
            setLinking(null)
          }}
          onClose={() => setLinking(null)}
        />
      )}

      {asking && (
        <TagReasonDialog
          placeId={asking.row.placeId}
          placeName={asking.row.name}
          choice={asking.choice}
          customer={asking.customer}
          onDone={() => setAsking(null)}
        />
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
