const nf = new Intl.NumberFormat('id-ID')

export type ScanPhase = 'idle' | 'confirming' | 'running' | 'done'

export interface ScanEstimate {
  provinces: number
  queries: number
  requests: number
  usd: number
}

export interface RunSnapshot {
  status: 'running' | 'ok' | 'partial' | 'failed'
  startedAt: string
  finishedAt: string | null
  requestsUsed: number
  placesFound: number
  error: string | null
}

export interface ScanView {
  busy: boolean
  canStart: boolean
  label: string
  confirmText: string | null
  percent: number | null
  summary: string | null
  tone: 'neutral' | 'ok' | 'warning' | 'error'
}

/**
 * What the scan control shows, derived from the phase and the latest run row.
 *
 * A national sweep costs real money and runs for minutes, so every state has
 * to be legible on its own: what it will cost before it starts, how far along
 * it is while running, and — crucially — whether it finished whole. runScrape
 * keeps partial results deliberately, so "partial" must never read as success.
 */
export function scanState({
  phase, estimate, run,
}: {
  phase?: ScanPhase
  estimate?: ScanEstimate | null
  run?: RunSnapshot | null
  /**
   * The start request came back 409: a sweep was already in flight, so we
   * joined it. That is the outcome we wanted, so it changes nothing here —
   * accepted only so callers can pass it without a cast.
   */
  conflict?: boolean
} = {}): ScanView {
  const idle: ScanView = {
    busy: false, canStart: true, label: 'Scan ulang',
    confirmText: null, percent: null, summary: null, tone: 'neutral',
  }

  if (phase === 'confirming') {
    return {
      ...idle,
      confirmText: estimate
        ? `${nf.format(estimate.provinces)} provinsi · ` +
          `${nf.format(estimate.requests)} permintaan · ` +
          `~$${estimate.usd.toFixed(2)}`
        : null,
    }
  }

  if (phase === 'running') {
    const used = run?.requestsUsed ?? 0
    const total = estimate?.requests ?? 0
    return {
      busy: true,
      canStart: false,
      label: total > 0
        ? `Memindai… ${nf.format(used)}/${nf.format(total)}`
        : 'Memindai…',
      confirmText: null,
      percent: total > 0 ? Math.round((used / total) * 100) : null,
      summary: null,
      tone: 'neutral',
    }
  }

  if (phase === 'done' && run) {
    const found = `${nf.format(run.placesFound)} lokasi ditemukan.`
    if (run.status === 'failed') {
      return {
        ...idle,
        summary: `Pemindaian gagal: ${run.error ?? 'penyebab tidak diketahui'}`,
        tone: 'error',
      }
    }
    if (run.status === 'partial') {
      return {
        ...idle,
        summary: `Terhenti sebagian: ${found}${run.error ? ` ${run.error}` : ''}`,
        tone: 'warning',
      }
    }
    return { ...idle, summary: found, tone: 'ok' }
  }

  return idle
}
