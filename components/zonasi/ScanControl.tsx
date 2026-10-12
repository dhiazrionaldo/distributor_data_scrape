'use client'

import { useScan } from '@/lib/zonasi/client/useScan'

const TONE_COLOR = {
  neutral: 'var(--color-muted-foreground)',
  ok: 'var(--color-primary)',
  warning: 'var(--color-warning)',
  error: 'var(--color-error)',
} as const

/**
 * Starts a national Places sweep.
 *
 * A sweep spends real money — hundreds of billed requests — so the cost is
 * shown and confirmed before anything starts, mirroring runScrape's own rule
 * that dry run is the default and spending is an explicit choice.
 */
export function ScanControl({ onFinished }: { onFinished: () => void }) {
  const { phase, view, error, ask, start, dismiss } = useScan(onFinished)

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => (phase === 'confirming' ? dismiss() : void ask())}
        disabled={view.busy}
        aria-busy={view.busy}
        className="h-9 rounded-md border border-border px-3 text-sm hover:bg-muted disabled:cursor-progress disabled:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {view.label}
      </button>

      {/* Progress is read from the run row, so it survives a reload mid-sweep. */}
      {view.busy && view.percent !== null && (
        <div
          className="absolute inset-x-0 -bottom-1 h-0.5 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuenow={view.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Kemajuan pemindaian"
        >
          <div
            className="h-full bg-primary transition-[width] duration-500 ease-out"
            style={{ width: `${view.percent}%` }}
          />
        </div>
      )}

      {phase === 'confirming' && view.confirmText && (
        <div className="absolute right-0 top-11 z-30 w-[280px] rounded-md border border-border bg-card p-3 shadow-lg">
          <p className="mb-1 text-[13px] font-medium">Scan ulang seluruh Indonesia?</p>
          <p className="mb-1 font-mono text-[11px] text-muted-foreground">
            {view.confirmText}
          </p>
          <p className="mb-3 text-[11px]" style={{ color: TONE_COLOR.warning }}>
            Biaya ini merupakan estimasi yang akan dikenakan setiap kali dijalankan.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void start()}
              className="h-8 flex-1 rounded-md bg-primary text-[13px] font-medium text-primary-foreground hover:opacity-90"
            >
              Mulai Scan
            </button>
            <button
              type="button"
              onClick={dismiss}
              className="h-8 flex-1 rounded-md border border-border text-[13px] hover:bg-muted"
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {(view.summary || error) && phase !== 'confirming' && (
        <div className="absolute right-0 top-11 z-30 w-[280px] rounded-md border border-border bg-card p-3 shadow-lg">
          <p
            className="mb-2 text-[12px]"
            style={{ color: error ? TONE_COLOR.error : TONE_COLOR[view.tone] }}
          >
            {error ?? view.summary}
          </p>
          <button
            type="button"
            onClick={dismiss}
            className="h-8 w-full rounded-md border border-border text-[13px] hover:bg-muted"
          >
            Tutup
          </button>
        </div>
      )}
    </div>
  )
}
