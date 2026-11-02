import { describe, it, expect } from 'vitest'
import { scanState, type ScanPhase, type RunSnapshot } from './scanState'

const estimate = { provinces: 38, queries: 228, requests: 684, usd: 21.888 }

const run = (over: Partial<RunSnapshot> = {}): RunSnapshot => ({
  status: 'running', startedAt: '2026-08-31T00:00:00.000Z', finishedAt: null,
  requestsUsed: 0, placesFound: 0, error: null, ...over,
})

const at = (phase: ScanPhase, over: Parameters<typeof scanState>[0] = {}) =>
  scanState({ phase, estimate, ...over })

describe('scanState', () => {
  it('offers a scan when idle', () => {
    const s = at('idle')
    expect(s.busy).toBe(false)
    expect(s.canStart).toBe(true)
    expect(s.label).toBe('Scan ulang')
  })

  it('shows the cost before spending anything', () => {
    const s = at('confirming')
    expect(s.canStart).toBe(true)
    expect(s.confirmText).toBe('38 provinsi · 684 permintaan · ~$21.89')
  })

  // A second click must not start a second sweep — the server would 409, but
  // the button should never invite it in the first place.
  it('blocks a second start while a sweep is running', () => {
    const s = at('running', { run: run() })
    expect(s.busy).toBe(true)
    expect(s.canStart).toBe(false)
  })

  it('reports progress against the estimate', () => {
    const s = at('running', { run: run({ requestsUsed: 342, placesFound: 91 }) })
    expect(s.label).toBe('Memindai… 342/684')
    expect(s.percent).toBe(50)
  })

  it('summarises a completed sweep', () => {
    const s = at('done', {
      run: run({ status: 'ok', finishedAt: '2026-08-31T00:05:00.000Z',
        requestsUsed: 684, placesFound: 120 }),
    })
    expect(s.busy).toBe(false)
    expect(s.canStart).toBe(true)
    expect(s.summary).toBe('120 lokasi ditemukan.')
    expect(s.tone).toBe('ok')
  })

  // Partial results are kept on purpose (see runScrape), so the user must be
  // told the sweep was cut short rather than shown a clean success.
  it('says so when a sweep stopped early', () => {
    const s = at('done', {
      run: run({ status: 'partial', requestsUsed: 400, placesFound: 60,
        error: 'quota exceeded' }),
    })
    expect(s.tone).toBe('warning')
    expect(s.summary).toBe('Terhenti sebagian: 60 lokasi ditemukan. quota exceeded')
  })

  it('surfaces a failure with its reason', () => {
    const s = at('done', {
      run: run({ status: 'failed', error: 'GOOGLE_MAPS_API_KEY is not set' }),
    })
    expect(s.tone).toBe('error')
    expect(s.summary).toBe('Pemindaian gagal: GOOGLE_MAPS_API_KEY is not set')
  })

  it('treats an already-running sweep as running, not an error', () => {
    const s = at('running', { run: run(), conflict: true })
    expect(s.busy).toBe(true)
    expect(s.tone).toBe('neutral')
  })
})
