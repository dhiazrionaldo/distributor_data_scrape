import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const ORIGINAL = process.env.ANTHROPIC_API_KEY

beforeEach(() => { vi.resetModules() })
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.ANTHROPIC_API_KEY
  else process.env.ANTHROPIC_API_KEY = ORIGINAL
})

function post(body: unknown): Request {
  return new Request('http://localhost/api/analis', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

const valid = {
  messages: [{ role: 'user', content: 'halo' }],
  view: { level: 'province', areaCode: null, islandCode: null, selectedMarkerId: null },
}

describe('POST /api/analis', () => {
  it('refuses with 503 when the key is missing', async () => {
    delete process.env.ANTHROPIC_API_KEY
    const { POST } = await import('./route')
    const res = await POST(post(valid))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toMatch(/ANTHROPIC_API_KEY/)
  })

  it('rejects a body with no user message', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test'
    const { POST } = await import('./route')
    const res = await POST(post({ ...valid, messages: [] }))
    expect(res.status).toBe(400)
  })

  it('rejects a conversation that does not end on a user turn', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test'
    const { POST } = await import('./route')
    const res = await POST(post({
      ...valid,
      messages: [...valid.messages, { role: 'assistant', content: 'halo juga' }],
    }))
    expect(res.status).toBe(400)
  })

  it('rejects a body with no view', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test'
    const { POST } = await import('./route')
    const res = await POST(post({ messages: valid.messages }))
    expect(res.status).toBe(400)
  })

  it('rejects a malformed body', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test'
    const { POST } = await import('./route')
    const res = await POST(
      new Request('http://localhost/api/analis', { method: 'POST', body: 'not json' }),
    )
    expect(res.status).toBe(400)
  })

  it('rejects a JSON body that is not an object', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test'
    const { POST } = await import('./route')
    const res = await POST(post(null))
    expect(res.status).toBe(400)
  })
})
