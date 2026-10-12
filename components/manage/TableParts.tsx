'use client'

import { useEffect, useRef, useState } from 'react'
import {
  ChevronLeft, ChevronRight, Loader2, Search, X, type LucideIcon,
} from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogMedia, AlertDialogTitle,
} from '@/components/ui/alert-dialog'

const nf = new Intl.NumberFormat('id-ID')
const ALL = '__all__'

export function SearchBox({
  value, onSearch, placeholder, pending,
}: {
  value: string
  onSearch: (q: string) => void
  placeholder: string
  pending: boolean
}) {
  const [q, setQ] = useState(value)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Follow the URL when it changes from outside (a cleared filter chip), but
  // not on every keystroke — the URL lags the input by the debounce.
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    setQ(value)
  }

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  function change(next: string) {
    setQ(next)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => onSearch(next), 300)
  }

  return (
    <div className="relative w-full sm:max-w-xs">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        value={q}
        onChange={(e) => change(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-9 pr-8 pl-8"
      />
      {pending ? (
        <Loader2 className="absolute top-1/2 right-2.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-label="Memuat" />
      ) : q && (
        <button
          type="button"
          onClick={() => { setQ(''); onSearch('') }}
          aria-label="Hapus pencarian"
          className="absolute top-1/2 right-2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  )
}

export function OptionSelect({
  value, onChange, options, allLabel, className,
}: {
  value: string
  onChange: (value: string | null) => void
  options: { value: string; label: string }[]
  allLabel: string
  className?: string
}) {
  return (
    <Select
      value={value || ALL}
      onValueChange={(v) => onChange(String(v) === ALL ? null : String(v))}
    >
      <SelectTrigger className={className ?? 'h-9 w-full sm:w-52'} aria-label={allLabel}>
        <SelectValue placeholder={allLabel}>
          {(v: string) => (v === ALL ? allLabel : options.find((o) => o.value === v)?.label ?? allLabel)}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export interface ActiveFilter {
  label: string
  clear: () => void
}

/** What is narrowing the table right now, each removable on its own. */
export function FilterChips({
  filters, onClearAll,
}: {
  filters: ActiveFilter[]
  onClearAll: () => void
}) {
  if (filters.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-muted-foreground">Filter:</span>
      {filters.map((f) => (
        <button
          key={f.label}
          type="button"
          onClick={f.clear}
          className="inline-flex h-6 items-center gap-1 rounded-full bg-secondary px-2.5 text-xs font-medium text-secondary-foreground hover:bg-secondary/70"
        >
          {f.label}
          <X className="size-3" aria-label="hapus filter" />
        </button>
      ))}
      {filters.length > 1 && (
        <button type="button" onClick={onClearAll} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
          Hapus semua
        </button>
      )}
    </div>
  )
}

export function Pagination({
  page, pages, total, perPage, noun, onPage,
}: {
  page: number
  pages: number
  total: number
  perPage: number
  noun: string
  onPage: (page: number) => void
}) {
  const from = total === 0 ? 0 : (page - 1) * perPage + 1
  const to = Math.min(total, page * perPage)

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-sm text-muted-foreground">
      <span>
        {total === 0
          ? `0 ${noun}`
          : <><b className="font-medium text-foreground">{nf.format(from)}–{nf.format(to)}</b> dari {nf.format(total)} {noun}</>}
      </span>
      {pages > 1 && (
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Halaman sebelumnya">
            <ChevronLeft />
          </Button>
          <span className="tabular-nums">{page} / {pages}</span>
          <Button variant="outline" size="icon" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Halaman berikutnya">
            <ChevronRight />
          </Button>
        </div>
      )}
    </div>
  )
}

export function EmptyState({
  icon: Icon, title, description, action,
}: {
  icon: LucideIcon
  title: string
  description: string
  action?: React.ReactNode
}) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <span className="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="mt-3 font-medium">{title}</p>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function ConfirmDialog({
  open, onOpenChange, icon: Icon, title, description, confirmLabel, pending, onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  icon: LucideIcon
  title: string
  description: React.ReactNode
  confirmLabel: string
  pending: boolean
  onConfirm: () => void
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-destructive/10 text-destructive">
            <Icon />
          </AlertDialogMedia>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Batal</AlertDialogCancel>
          <Button variant="destructive" disabled={pending} onClick={onConfirm}>
            {pending && <Loader2 className="animate-spin" />}
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
