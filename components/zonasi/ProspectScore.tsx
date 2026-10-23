import type { BusinessType, MarkerScore } from '@/lib/zonasi/score/contract'

const TYPE_LABEL: Record<BusinessType, string> = {
  distributor: 'Distributor kaca',
  processor: 'Prosesor kaca',
  retail: 'Toko kaca',
  not_glass: 'Kemungkinan bukan usaha kaca',
}

/** Word and number together, never colour alone: the band has to survive a
 *  greyscale print and a colour-blind reader. */
function band(score: number): string {
  if (score >= 70) return 'Prioritas tinggi'
  if (score >= 40) return 'Prioritas sedang'
  return 'Prioritas rendah'
}

const df = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric', month: 'short', year: 'numeric',
})

/** An unparseable timestamp must not take the card down with it: Intl throws
 *  a RangeError on an Invalid Date rather than returning a bad string. */
export function scoredOn(iso: string | null | undefined): string | null {
  // new Date(null) is the valid epoch, which would print "1 Jan 1970".
  if (!iso) return null
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? null : df.format(at)
}

export function ProspectScore({ score }: { score: MarkerScore | null }) {
  if (!score) {
    // No spinner: nothing is running on this user's behalf at this moment.
    return (
      <p className="mb-4 text-[11px] text-muted-foreground">Belum dinilai AI.</p>
    )
  }

  const date = scoredOn(score.scoredAt)

  return (
    <section
      className="mb-4 rounded-md border border-border p-3"
      aria-label="Penilaian AI"
    >
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-medium">
          {TYPE_LABEL[score.businessType]}
        </span>
        <span className="font-mono text-[11px] text-muted-foreground">
          {score.typeConfidence}% yakin
        </span>
      </div>

      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Kelayakan kunjungan
        </span>
        <span className="text-[13px]">
          <span className="font-mono font-medium">{score.visitScore}</span>
          <span className="text-muted-foreground"> · {band(score.visitScore)}</span>
        </span>
      </div>

      {/* A thin bar anchored to its track, the prospect hue it describes.
          role=img with a label, because a bar that repeats a number already
          on screen is decoration to a screen reader otherwise. */}
      <div
        role="img"
        aria-label={`Kelayakan kunjungan ${score.visitScore} dari 100, ${band(score.visitScore)}`}
        className="mb-2 h-1.5 w-full overflow-hidden rounded-full"
        style={{ background: 'var(--color-muted)' }}
      >
        <div
          className="h-full rounded-full"
          style={{
            width: `${score.visitScore}%`,
            background: 'var(--color-marker-prospect)',
          }}
        />
      </div>

      <p className="break-words text-[12px] leading-relaxed">{score.reason}</p>

      <p className="mt-2 text-[11px] text-muted-foreground">
        Penilaian AI{date ? ` · ${date}` : ''} · bukan hasil verifikasi lapangan
      </p>
    </section>
  )
}
