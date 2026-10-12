'use client'

import { useState } from 'react'
import type { Marker } from '@/lib/zonasi/query/summarize'
import { MapsLink } from './MapsLink'

export function ReviewQueue({
  items, onDecided,
}: { items: Marker[]; onDecided: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function decide(m: Marker, status: 'confirmed' | 'rejected') {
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
        }),
      })
      if (!res.ok) throw new Error(`gagal menyimpan (${res.status})`)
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
                <span className="text-muted-foreground"> dari lokasi customer</span>
              </div>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy === m.placeId}
                onClick={() => void decide(m, 'confirmed')}
                className="h-8 flex-1 rounded-md bg-primary text-sm font-medium text-primary-foreground disabled:opacity-50"
              >
                Customer
              </button>
              <button
                type="button"
                disabled={busy === m.placeId}
                onClick={() => void decide(m, 'rejected')}
                className="h-8 flex-1 rounded-md border border-border text-sm text-muted-foreground disabled:opacity-50"
              >
                Bukan
              </button>
            </div>
          </div>
        ))
      )}
    </div>
  )
}
