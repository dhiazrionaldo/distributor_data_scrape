import { describe, it, expect, vi, beforeEach } from 'vitest'
import { openDb, migrate, startRun, latestRun } from '@/lib/zonasi/db/repository'

const db = openDb(':memory:')
migrate(db)
vi.mock('@/lib/zonasi/db/connection', () => ({ getDb: () => db }))

// A real sweep costs money, so the engine is stubbed. What is under test here
// is the route's contract: does it hand control back immediately, does it
// refuse to start a second sweep, and does it report a missing key.
const runScrape = vi.hoisted(() => vi.fn())
vi.mock('@/lib/zonasi/scrape/runScrape', () => ({ runScrape }))

beforeEach(() => {
  db.exec('DELETE FROM scrape_runs;')
  runScrape.mockReset()
  runScrape.mockResolvedValue({ status: 'ok', placesFound: 0 })
  // vitest does not load .env, so the key is set here rather than inherited —
  // the route must see one for every case except the missing-key test.
  process.env.GOOGLE_MAPS_API_KEY = 'test-key'
})

describe('POST /api/scrape/start', () => {
  it('accepts the request without waiting for the sweep to finish', async () => {
    let release: () => void = () => {}
    runScrape.mockReturnValue(new Promise<void>((r) => { release = r }))

    const { POST } = await import('./route')
    const res = await POST()

    // The sweep is still in flight; the route has already answered.
    expect(res.status).toBe(202)
    release()
  })

  it('runs the real sweep, not a dry run', async () => {
    const { POST } = await import('./route')
    await POST()
    expect(runScrape).toHaveBeenCalledOnce()
    expect(runScrape.mock.calls[0][1]).toMatchObject({ dryRun: false })
  })

  it('refuses to start a second sweep while one is running', async () => {
    startRun(db)
    const { POST } = await import('./route')
    const res = await POST()
    expect(res.status).toBe(409)
    expect(runScrape).not.toHaveBeenCalled()
  })

  it('reports a missing API key instead of starting', async () => {
    const key = process.env.GOOGLE_MAPS_API_KEY
    delete process.env.GOOGLE_MAPS_API_KEY
    try {
      const { POST } = await import('./route')
      const res = await POST()
      expect(res.status).toBe(503)
      expect(runScrape).not.toHaveBeenCalled()
    } finally {
      if (key !== undefined) process.env.GOOGLE_MAPS_API_KEY = key
    }
  })

  // A crash inside the detached sweep must not take the server down, and must
  // leave the lock released so the next click is not met with a permanent 409.
  it('does not leave the run lock held when the sweep throws', async () => {
    runScrape.mockRejectedValue(new Error('boom'))
    const { POST } = await import('./route')
    await POST()
    await new Promise((r) => setTimeout(r, 0))
    expect(latestRun(db)?.status).not.toBe('running')
  })
})
