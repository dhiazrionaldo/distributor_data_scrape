'use client'

import { useState } from 'react'
import Link from 'next/link'
import type { Marker } from '@/lib/zonasi/query/summarize'
import { REASON_MAX } from '@/lib/zonasi/manage/tagging'
import { MapsLink } from './MapsLink'

export function ReviewQueue({
  items, canManage, onDecided,
}: {
  items: Marker[]
  /** Whether this visitor may actually write the verdict. The queue stays
   *  readable either way — knowing which shops need a look is not privileged —
   *  but /api/match requires a session, so an unsigned visitor is offered the
   *  login page instead of two buttons that can only fail. */
  canManage: boolean
  onDecided: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The place whose rejection is being explained. Confirming stays one click:
  // the customer the card names is the account of itself, while a rejection
  // leaves nothing behind but the sentence typed here.
  const [rejecting, setRejecting] = useState<string | null>(null)
  const [reason, setReason] = useState('')

  async function decide(m: Marker, status: 'confirmed' | 'rejected', why?: string) {
    if (!m.placeId) return
    setBusy(m.placeId)
    setError(null)
    try {
      const res = await fetch('/api/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          placeId: m.placeId,
          customerId: m.customerId,
          status,
          reason: why ?? null,
        }),
      })
      if (!res.ok) {
        // The route says why — an empty or over-long reason — and that is
        // worth more to the operator than the status code.
        const said = await res.json().catch(() => null)
        throw new Error(said?.error ?? `gagal menyimpan (${res.status})`)
      }
      setRejecting(null)
      setReason('')
      onDecided()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">Butuh Konfirmasi Status</h2>

      {error && (
        <p className="text-[11px]" style={{ color: 'var(--color-error)' }}>
          {error}
        </p>
      )}

      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Tidak ada yang perlu di konfirmasi.
        </p>
      ) : (
        items.map((m) => (
          <div key={m.id} className="rounded-lg border border-border bg-card p-4">
            <div className="mb-1 flex items-start gap-1">
              <div className="min-w-0 flex-1 text-[13px] font-medium leading-snug">
                {m.name}
              </div>
              {/* Deciding whether two records are the same business is far
                  easier with the street view open. */}
              <MapsLink target={m} compact />
            </div>
            <div className="mb-3 font-mono text-[11px] text-muted-foreground">
              {m.customerCode ?? '—'}
              {m.city ? ` · ${m.city}` : ''}
            </div>
            {/* Distance leads because matches.score holds name similarity,
                which reads misleadingly low on correct pairs: "GABINA GLASS"
                against "Toko Kaca Gabina" at 28 m scores 0.25, and a reviewer
                shown only the score would reject it. The visit import decides
                its links by distance outright (linkStatusFor). The matcher
                uses both: a co-located pair (within SAME_SITE_METRES) is
                linked even when its name score is below the review threshold,
                and is then sent to review on distance alone; a pair that is
                not co-located is decided by the score alone. So here the
                distance is either the reason the pair is in the queue or the
                second opinion the score cannot give. Absent when the linked
                customer has no coordinates — that is missing data, not a
                broken card. */}
            {m.matchMetres !== null && (
              <div className="mb-3 text-[12px]">
                <span className="font-medium">{Math.round(m.matchMetres)} m</span>
                <span className="text-muted-foreground"> dari lokasi distributor</span>
              </div>
            )}
            {!canManage ? (
              <Link
                href="/manage/login"
                className="flex h-8 items-center justify-center rounded-md border border-border text-sm text-muted-foreground hover:bg-muted"
              >
                Masuk untuk konfirmasi
              </Link>
            ) : rejecting === m.placeId ? (
              <div className="flex flex-col gap-2">
                <label className="text-[11px] font-medium" htmlFor={`alasan-${m.placeId}`}>
                  Alasan bukan Distributor MG (maks. {REASON_MAX} karakter)
                </label>
                <textarea
                  id={`alasan-${m.placeId}`}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={REASON_MAX}
                  rows={2}
                  autoFocus
                  placeholder="Mis. sudah tutup, beda usaha, duplikat lokasi…"
                  className="w-full rounded-md border border-border bg-transparent px-2 py-1.5 text-[12px] outline-none focus-visible:border-ring"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy === m.placeId || reason.trim().length === 0}
                    onClick={() => void decide(m, 'rejected', reason)}
                    className="h-8 flex-1 rounded-md bg-primary text-sm font-medium text-primary-foreground disabled:opacity-50"
                  >
                    Simpan
                  </button>
                  <button
                    type="button"
                    disabled={busy === m.placeId}
                    onClick={() => { setRejecting(null); setReason(''); setError(null) }}
                    className="h-8 flex-1 rounded-md border border-border text-sm text-muted-foreground disabled:opacity-50"
                  >
                    Batal
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy === m.placeId}
                  onClick={() => void decide(m, 'confirmed')}
                  className="h-8 flex-1 rounded-md bg-primary text-sm font-medium text-primary-foreground disabled:opacity-50"
                >
                  Distributor
                </button>
                <button
                  type="button"
                  disabled={busy === m.placeId}
                  onClick={() => { setRejecting(m.placeId); setReason(''); setError(null) }}
                  className="h-8 flex-1 rounded-md border border-border text-sm text-muted-foreground disabled:opacity-50"
                >
                  Bukan
                </button>
              </div>
            )}
          </div>
        ))
      )}
    </div>
  )
}
