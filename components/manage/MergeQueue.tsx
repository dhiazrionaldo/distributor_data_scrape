'use client'

import { useState, useTransition } from 'react'
import { GitMerge } from 'lucide-react'
import { toast } from 'sonner'
import { confirmMerge, rejectMerge } from '@/app/manage/actions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from './TableParts'

export interface MergeQueueSide {
  code: string
  name: string
  address: string
  kecName: string | null
}

export interface MergeQueueItem {
  id: number
  nameScore: number
  /** `null` means no address could be compared, which is not the same as 0
   *  (the addresses disagree). */
  addressScore: number | null
  metres: number | null
  winner: MergeQueueSide
  loser: MergeQueueSide
}

/**
 * The pairs the dedupe pass refused to merge on its own.
 *
 * Both sides are shown in full, address included, because the address is what
 * the decision turns on: every pair here has an identical or near-identical
 * name, and some sit metres apart while naming different streets.
 */
export function MergeQueue({ items }: { items: MergeQueueItem[] }) {
  const [busy, startBusy] = useTransition()
  // Pairs decided in this session. The server action revalidates, but hiding
  // the row at once keeps the list steady while the refreshed page streams in.
  const [done, setDone] = useState<Set<number>>(new Set())
  // The pair whose merge awaits confirmation. Only merging asks: rejecting
  // records a decision and deletes nothing.
  const [confirm, setConfirm] = useState<MergeQueueItem | null>(null)

  const open = items.filter((i) => !done.has(i.id))
  if (open.length === 0) return null

  function act(id: number, kind: 'merge' | 'reject') {
    const fd = new FormData()
    fd.set('mergeId', String(id))
    startBusy(async () => {
      try {
        const result = kind === 'merge' ? await confirmMerge(fd) : await rejectMerge(fd)
        if (!result.ok) {
          toast.error(result.error)
          return
        }
        setDone((prev) => new Set(prev).add(id))
        setConfirm(null)
        toast.success(kind === 'merge' ? 'Customer digabungkan' : 'Ditandai bukan duplikat')
      } catch {
        toast.error('Gagal menyimpan')
      }
    })
  }

  return (
    <section
      aria-label="Dugaan duplikat Customer"
      className="rounded-xl bg-card p-4 ring-1 ring-foreground/10 sm:p-6"
    >
      <h2 className="font-heading text-base font-semibold tracking-tight">
        Dugaan duplikat ({open.length})
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Nama keduanya mirip, tapi alamatnya belum tentu sama. Periksa alamat
        kedua baris sebelum memutuskan. Baris &quot;Akan dihapus&quot; dihapus
        permanen saat digabungkan.
      </p>

      <ul className="mt-4 flex flex-col gap-3">
        {open.map((item) => (
          <li key={item.id} className="rounded-lg ring-1 ring-foreground/10">
            <div className="grid gap-3 p-3 sm:grid-cols-2">
              {[
                { side: item.winner, label: 'Dipertahankan' },
                { side: item.loser, label: 'Akan dihapus' },
              ].map(({ side, label }) => (
                <div key={side.code} className="min-w-0">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    {side === item.loser ? (
                      <Badge variant="destructive">{label}</Badge>
                    ) : label}
                  </p>
                  <p className="mt-0.5 text-sm font-medium">{side.name.trim()}</p>
                  <p className="font-mono text-xs text-muted-foreground">{side.code}</p>
                  <p className="mt-1 text-xs">{side.address || '— tanpa alamat —'}</p>
                  {side.kecName ? (
                    <p className="text-xs text-muted-foreground">Kec. {side.kecName}</p>
                  ) : null}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-foreground/10 px-3 py-2">
              <span className="text-xs text-muted-foreground">
                nama {item.nameScore.toFixed(2)}
                {' · '}
                {item.addressScore === null
                  ? 'alamat tidak bisa dibandingkan'
                  : `alamat ${item.addressScore.toFixed(2)}`}
                {item.metres === null ? '' : ` · ${Math.round(item.metres)} m`}
              </span>
              <div className="ml-auto flex gap-2">
                <Button
                  size="sm" variant="outline" disabled={busy}
                  onClick={() => act(item.id, 'reject')}
                >
                  Bukan duplikat
                </Button>
                <Button
                  size="sm" variant="destructive" disabled={busy}
                  onClick={() => setConfirm(item)}
                >
                  Gabungkan
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => { if (!o && !busy) setConfirm(null) }}
        icon={GitMerge}
        pending={busy}
        onConfirm={() => { if (confirm) act(confirm.id, 'merge') }}
        title="Gabungkan Customer?"
        confirmLabel="Gabungkan"
        description={confirm && (
          <>
            {confirm.loser.name.trim()} ({confirm.loser.code}) akan dihapus dan
            digabungkan ke {confirm.winner.code}. Baris beserta datanya (alamat,
            telepon, kode pos, koordinat) hilang dari daftar Customer; hanya
            riwayat dan perubahannya yang dipindahkan ke {confirm.winner.code}.
          </>
        )}
      />
    </section>
  )
}
