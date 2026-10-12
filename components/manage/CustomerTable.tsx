'use client'

import { useState, useTransition } from 'react'
import {
  MoreHorizontal, Pencil, Plus, Trash2, Undo2, UserRoundSearch,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  Table, TableHeader, TableBody, TableRow, TableHead, TableCell,
} from '@/components/ui/table'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { removeCustomer, revertCustomer } from '@/app/manage/actions'
import type { LocationState, CustomerView } from '@/lib/zonasi/manage/summary'
import { cn } from '@/lib/utils'
import { ORIGIN_LABEL, type Origin } from '@/lib/zonasi/origin'
import { CustomerDialog, type CustomerFormValues } from './CustomerDialog'
import {
  ConfirmDialog, EmptyState, FilterChips, OptionSelect, Pagination, SearchBox, type ActiveFilter,
} from './TableParts'
import { LOCATION_LABEL, StatusDot } from './labels'
import { useUrlParams } from './useUrlParams'

export interface CustomerTableRow extends CustomerFormValues {
  location: LocationState
  edited: boolean
  origin: Origin
}

const VIEW_LABEL: Record<Exclude<CustomerView, 'all'>, string> = {
  check: 'Lokasi perkiraan',
  missing: 'Tanpa lokasi',
  changed: 'Diubah',
}

type Pending =
  | { kind: 'delete'; row: CustomerTableRow }
  | { kind: 'revert'; row: CustomerTableRow }

export function CustomerTable({
  rows, provinces, total, pageNum, pages, perPage, query, prov, view,
}: {
  rows: CustomerTableRow[]
  provinces: { code: string; name: string }[]
  total: number
  pageNum: number
  pages: number
  perPage: number
  query: string
  prov: string
  view: CustomerView
}) {
  const { push, pending: loading } = useUrlParams()
  const [busy, startBusy] = useTransition()

  // undefined = closed, null = adding, object = editing that row.
  const [editing, setEditing] = useState<CustomerFormValues | null | undefined>(undefined)
  const [confirm, setConfirm] = useState<Pending | null>(null)

  const provinceName = new Map(provinces.map((p) => [p.code, p.name]))

  const filters: ActiveFilter[] = []
  if (query) filters.push({ label: `“${query}”`, clear: () => push({ q: null, page: null }) })
  if (prov) filters.push({ label: provinceName.get(prov) ?? prov, clear: () => push({ prov: null, page: null }) })
  if (view !== 'all') filters.push({ label: VIEW_LABEL[view], clear: () => push({ view: null, page: null }) })

  function runConfirm() {
    if (!confirm) return
    const { kind, row } = confirm
    const fd = new FormData()
    fd.set('code', row.code)
    startBusy(async () => {
      try {
        if (kind === 'delete') {
          await removeCustomer(fd)
          toast.success('Customer dihapus')
        } else {
          await revertCustomer(fd)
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
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchBox
            value={query}
            onSearch={(q) => push({ q, page: null })}
            placeholder="Cari nama atau kota…"
            pending={loading}
          />
          <OptionSelect
            value={prov}
            onChange={(v) => push({ prov: v, page: null })}
            options={provinces.map((p) => ({ value: p.code, label: p.name }))}
            allLabel="Semua provinsi"
          />
          <Button className="h-9 sm:ml-auto" onClick={() => setEditing(null)}>
            <Plus aria-hidden />
            Tambah Customer
          </Button>
        </div>
        <FilterChips filters={filters} onClearAll={() => push({ q: null, prov: null, view: null, page: null })} />
      </div>

      <div className={cn('transition-opacity', loading && 'pointer-events-none opacity-60')} aria-busy={loading}>
        {rows.length === 0 ? (
          <EmptyState
            icon={UserRoundSearch}
            title="Tidak ada data"
            description={filters.length > 0
              ? 'Ubah kata kunci atau filter.'
              : 'Belum ada Customer.'}
            action={filters.length > 0 && (
              <Button variant="outline" onClick={() => push({ q: null, prov: null, view: null, page: null })}>
                Hapus semua filter
              </Button>
            )}
          />
        ) : (
          <Table>
            <TableHeader className="bg-muted/50">
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Customer</TableHead>
                <TableHead>Kota</TableHead>
                <TableHead className="hidden lg:table-cell">Telepon</TableHead>
                <TableHead>Lokasi</TableHead>
                <TableHead className="w-12 pr-4"><span className="sr-only">Aksi</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const loc = LOCATION_LABEL[row.location]
                return (
                  <TableRow key={row.code} className="group">
                    <TableCell className="py-3 pl-4">
                      <button
                        type="button"
                        onClick={() => setEditing(row)}
                        className="block max-w-[320px] truncate text-left font-medium hover:text-primary hover:underline underline-offset-2"
                      >
                        {row.name}
                      </button>
                      <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="font-mono">{row.code}</span>
                        {row.title && <span className="truncate">· {row.title}</span>}
                        {row.manual && <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">Manual</Badge>}
                        {/* `erp` is the default for an unprefixed code, so badging every
                            row is noise; a manual row is already labelled by the
                            badge beside it. */}
                        {row.origin !== 'erp' && row.origin !== 'manual' && (
                          <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                            {ORIGIN_LABEL[row.origin]}
                          </Badge>
                        )}
                        {row.edited && <Badge variant="outline" className="h-4 px-1.5 text-[10px]">Diedit</Badge>}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="text-sm">{row.city || '–'}</div>
                      <div className="text-xs text-muted-foreground">
                        {provinceName.get(row.provinceCode) ?? row.provinceCode}
                      </div>
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs lg:table-cell">
                      {row.phone
                        ? <a href={`tel:${row.phone}`} className="hover:text-primary hover:underline">{row.phone}</a>
                        : <span className="text-muted-foreground">–</span>}
                    </TableCell>
                    <TableCell>
                      <Tooltip>
                        <TooltipTrigger render={<span className="cursor-help" />}>
                          <StatusDot color={loc.color} label={loc.label} />
                        </TooltipTrigger>
                        <TooltipContent>{loc.hint}</TooltipContent>
                      </Tooltip>
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={<Button variant="ghost" size="icon" aria-label={`Aksi untuk ${row.name}`} />}
                        >
                          <MoreHorizontal />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                          <DropdownMenuItem onClick={() => setEditing(row)}>
                            <Pencil /> Edit
                          </DropdownMenuItem>
                          {row.edited && (
                            <DropdownMenuItem onClick={() => setConfirm({ kind: 'revert', row })}>
                              <Undo2 /> Batalkan perubahan
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem variant="destructive" onClick={() => setConfirm({ kind: 'delete', row })}>
                            <Trash2 /> Hapus
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </div>

      <Pagination
        page={pageNum} pages={pages} total={total} perPage={perPage} noun="Customer"
        onPage={(p) => push({ page: String(p) })}
      />

      {editing !== undefined && (
        <CustomerDialog
          customer={editing}
          provinces={provinces}
          onOpenChange={(open) => { if (!open) setEditing(undefined) }}
        />
      )}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => { if (!open && !busy) setConfirm(null) }}
        icon={confirm?.kind === 'revert' ? Undo2 : Trash2}
        pending={busy}
        onConfirm={runConfirm}
        title={confirm?.kind === 'revert' ? 'Batalkan perubahan?' : 'Hapus Customer?'}
        confirmLabel={confirm?.kind === 'revert' ? 'Batalkan perubahan' : 'Hapus'}
        description={
          confirm?.kind === 'revert'
            ? 'Data akan dikembalikan sesuai ERP.'
            : confirm?.row.manual
              ? 'Data akan dihapus permanen.'
              : 'Customer tidak akan tampil di daftar dan peta.'
        }
      />
    </div>
  )
}
