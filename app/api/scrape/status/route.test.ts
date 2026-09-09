import { describe, it, expect, vi, beforeEach } from 'vitest'
import { openDb, migrate, startRun, finishRun } from '@/lib/zonasi/db/repository'

const db = openDb(':memory:')
migrate(db)
vi.mock('@/lib/zonasi/db/connection', () => ({ getDb: () => db }))

beforeEach(() => {
  db.exec('DELETE FROM scrape_runs;')
})

describe('GET /api/scrape/status', () => {
  // The estimate must be free: it is fetched before the user has agreed to
  // spend anything, so it may never touch the Places API.
  it('quotes the full national sweep without calling Places', async () => {
    const { GET } = await import('./route')
    const body = await (await GET()).json()
    expect(body.estimate.provinces).toBe(38)
    expect(body.estimate.requests).toBe(38 * 6 * 3)
    expect(body.estimate.usd).toBeCloseTo(21.888, 3)
  })

  it('reports no run before anything has been scraped', async () => {
    const { GET } = await import('./route')
    const body = await (await GET()).json()
    expect(body.run).toBeNull()
  })

  it('reports a sweep that is still in flight', async () => {
    startRun(db)
    const { GET } = await import('./route')
    const body = await (await GET()).json()
    expect(body.run.status).toBe('running')
    expect(body.run.finishedAt).toBeNull()
  })

  it('reports the outcome once a sweep has finished', async () => {
    const id = startRun(db)
    finishRun(db, id, { status: 'partial', requestsUsed: 400, placesFound: 60,
      error: 'quota exceeded' })
    const { GET } = await import('./route')
    const body = await (await GET()).json()
    expect(body.run.status).toBe('partial')
    expect(body.run.placesFound).toBe(60)
    expect(body.run.error).toBe('quota exceeded')
  })
})
