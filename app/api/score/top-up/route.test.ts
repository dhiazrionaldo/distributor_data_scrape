import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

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
    for (let i = 0; i < 25; i++) last = await POST(post())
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
})
