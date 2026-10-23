import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { RATE_LIMIT } from '@/lib/zonasi/analis/contract'
import { TOP_UP_LIMIT } from '@/lib/zonasi/score/contract'

const ORIGINAL = process.env.ANTHROPIC_API_KEY

beforeEach(() => {
  vi.resetModules()
  // The mocked scorePlaces never reads the handle; without this the route's
  // getDb() call would open the real sqlite file just to build an argument.
  vi.doMock('@/lib/zonasi/db/connection', () => ({ getDb: () => null }))
})
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.ANTHROPIC_API_KEY
  else process.env.ANTHROPIC_API_KEY = ORIGINAL
})

function post(): Request {
  return new Request('http://localhost/api/score/top-up', { method: 'POST' })
}

describe('POST /api/score/top-up', () => {
  it('refuses with 503 when the key is missing', async () => {
    delete process.env.ANTHROPIC_API_KEY
    const { POST } = await import('./route')
    const res = await POST(post())
    expect(res.status).toBe(503)
    expect((await res.json()).error).toMatch(/ANTHROPIC_API_KEY/)
  })

  it('rate-limits a caller that will not stop', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test'
    vi.doMock('@/lib/zonasi/score/run', () => ({
      scorePlaces: async () => ({ scored: 0, failed: 0, remaining: 0 }),
    }))
    const { POST } = await import('./route')
    let last: Response | null = null
    for (let i = 0; i < RATE_LIMIT.max + 1; i++) last = await POST(post())
    expect(last?.status).toBe(429)
  })

  it('returns the run result', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test'
    vi.doMock('@/lib/zonasi/score/run', () => ({
      scorePlaces: async () => ({ scored: 3, failed: 1, remaining: 7 }),
    }))
    const { POST } = await import('./route')
    const res = await POST(post())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ scored: 3, failed: 1, remaining: 7 })
  })

  it('spends TOP_UP_LIMIT whatever the request body asks for', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test'
    const calls: Array<{ limit?: number; force?: boolean }> = []
    vi.doMock('@/lib/zonasi/score/run', () => ({
      scorePlaces: async (opts: { limit?: number; force?: boolean }) => {
        calls.push(opts)
        return { scored: 0, failed: 0, remaining: 0 }
      },
    }))
    const { POST } = await import('./route')
    await POST(new Request('http://localhost/api/score/top-up', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ limit: 9999, force: true }),
    }))
    expect(calls).toHaveLength(1)
    expect(calls[0].limit).toBe(TOP_UP_LIMIT)
    expect(calls[0].force).not.toBe(true)
  })

  it('answers 409 when scorePlaces reports another run holds the guard', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test'
    // The one-at-a-time rule lives in scorePlaces now (run.test.ts pins it);
    // the route's job is to turn its "skipped" into the 409.
    let skip = true
    const scorePlaces = vi.fn(async () => (skip
      ? { scored: 0, failed: 0, remaining: 0, skipped: true as const }
      : { scored: 1, failed: 0, remaining: 0 }))
    vi.doMock('@/lib/zonasi/score/run', () => ({ scorePlaces }))
    const { POST } = await import('./route')
    const res = await POST(post())
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/sedang berjalan/)
    skip = false
    expect((await POST(post())).status).toBe(200)
  })
})
