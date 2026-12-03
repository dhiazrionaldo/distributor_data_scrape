'use client'

import { useMemo, useState } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { childrenOf } from '@/lib/zonasi/geo/areas'
import { ORIGIN_LABEL, type Origin } from '@/lib/zonasi/origin'
import { selectExportMarkers } from '@/lib/zonasi/export/rows'
import type { Marker } from '@/lib/zonasi/query/summarize'
import type { ProvinceCode } from '@/lib/zonasi/types'

const nf = new Intl.NumberFormat('id-ID')

const ORIGINS: Origin[] = ['erp', 'visit', 'manual', 'scrape']

/** Used when the response carries no name, so a download is never untitled. */
const FALLBACK_NAME = 'zonasi.xlsx'

function filenameOf(disposition: string | null): string {
  return disposition?.match(/filename="([^"]+)"/)?.[1] ?? FALLBACK_NAME
}

function toggle<T>(set: Set<T>, value: T): Set<T> {
  const next = new Set(set)
  if (next.has(value)) next.delete(value)
  else next.add(value)
  return next
}

/**
 * Picks what goes in the spreadsheet: which provinces, and which of the four
 * data sources.
 *
 * The count under the lists comes from the SAME function the route uses, over
 * the whole payload — so the number on screen is the number of rows in the
 * file. Deliberately ignores the header search box and the rail's origin
 * toggles: what this dialog shows is the whole of what it exports.
 *
 * Mounted only while open (see ZonasiScreen), so every open starts from the
 * province the map is on rather than from the last download.
 */
export function ExportDialog({
  markers, defaultProvinces, onOpenChange,
}: {
  /** The full payload, unfiltered. The dialog does its own scoping. */
  markers: Marker[]
  defaultProvinces: ProvinceCode[]
  onOpenChange: (open: boolean) => void
}) {
  // From the area index rather than provinces.ts: same 38 provinces, without
  // pulling 865 KB of province geometry into the browser. See export/scope.ts.
  const provinces = useMemo(() => childrenOf(null), [])
  const [picked, setPicked] = useState<Set<ProvinceCode>>(() => new Set(defaultProvinces))
  const [origins, setOrigins] = useState<Set<Origin>>(() => new Set(ORIGINS))
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)

  // Per-province totals follow the origin boxes, so unticking Hasil Scraping
  // shows at once how little is left in a province that is mostly prospects.
  const perProvince = useMemo(() => {
    const counts = new Map<ProvinceCode, number>()
    for (const m of markers) {
      if (!origins.has(m.origin)) continue
      counts.set(m.provinceCode, (counts.get(m.provinceCode) ?? 0) + 1)
    }
    return counts
  }, [markers, origins])

  const total = useMemo(
    () => selectExportMarkers(markers, {
      provinces: [...picked],
      origins: [...origins],
    }).length,
    [markers, picked, origins],
  )

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? provinces.filter((p) => p.name.toLowerCase().includes(q)) : provinces
  }, [provinces, query])

  async function download() {
    setBusy(true)
    try {
      const res = await fetch('/api/export', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provinces: [...picked], origins: [...origins] }),
      })
      if (!res.ok) throw new Error(`gagal menyiapkan file (${res.status})`)
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filenameOf(res.headers.get('content-disposition'))
      a.click()
      URL.revokeObjectURL(url)
      toast.success(`${nf.format(total)} lokasi diekspor`)
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      {/* A column, not the default grid: the province list is the only part
          that scrolls, so the count and the download button stay in view on a
          short window instead of falling off the bottom. */}
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Export Excel</DialogTitle>
          <DialogDescription>
            Pilih wilayah dan asal datanya. Filter di layar peta tidak ikut —
            isi file persis seperti yang dipilih di sini.
          </DialogDescription>
        </DialogHeader>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium">Asal data</h3>
            <span className="text-[11px] text-muted-foreground">
              {origins.size} dari {ORIGINS.length} dipilih
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1">
            {ORIGINS.map((o) => (
              <label
                key={o}
                className="flex h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-muted"
              >
                <input
                  type="checkbox"
                  checked={origins.has(o)}
                  onChange={() => setOrigins((s) => toggle(s, o))}
                  className="h-4 w-4"
                />
                {ORIGIN_LABEL[o]}
              </label>
            ))}
          </div>
        </section>

        <section className="flex min-h-0 flex-1 flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium">Provinsi</h3>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPicked(new Set(provinces.map((p) => p.code)))}
              >
                Pilih semua
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPicked(new Set())}
              >
                Kosongkan
              </Button>
            </div>
          </div>

          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari provinsi…"
            aria-label="Cari provinsi"
          />

          <div className="min-h-24 flex-1 overflow-y-auto rounded-md border border-border p-1">
            {shown.length === 0 ? (
              <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                Provinsi tidak ditemukan.
              </p>
            ) : (
              shown.map((p) => (
                <label
                  key={p.code}
                  className="flex h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-muted"
                >
                  <input
                    type="checkbox"
                    checked={picked.has(p.code)}
                    onChange={() => setPicked((s) => toggle(s, p.code))}
                    className="h-4 w-4"
                  />
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {nf.format(perProvince.get(p.code) ?? 0)}
                  </span>
                </label>
              ))
            )}
          </div>
        </section>

        <DialogFooter className="items-center sm:justify-between">
          <span className="text-sm text-muted-foreground">
            {total === 0
              ? 'Tidak ada data yang cocok'
              : `${nf.format(total)} lokasi akan diekspor`}
          </span>
          <Button type="button" onClick={() => void download()} disabled={busy || total === 0}>
            {busy
              ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
              : <Download aria-hidden className="h-4 w-4" />}
            Unduh Excel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
