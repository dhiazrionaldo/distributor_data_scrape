import { describe, it, expect } from 'vitest'
import { GET } from './route'
import type { Area } from '@/lib/zonasi/types'

async function get(url: string): Promise<{ areas: Area[] }> {
  const res = await GET(new Request(url))
  expect(res.ok).toBe(true)
  return (await res.json()) as { areas: Area[] }
}

describe('GET /api/areas', () => {
  it('returns every area when no parent is given', async () => {
    const body = await get('http://localhost/api/areas')
    expect(body.areas).toHaveLength(7819)
  })

  it('returns only the children of a parent', async () => {
    const body = await get('http://localhost/api/areas?parent=jawa-barat')
    expect(body.areas.length).toBeGreaterThan(0)
    expect(body.areas.every((a) => a.parentCode === 'jawa-barat')).toBe(true)
    expect(body.areas.every((a) => a.level === 'kabupaten')).toBe(true)
  })

  it('returns an empty list for an unknown parent', async () => {
    const body = await get('http://localhost/api/areas?parent=nowhere')
    expect(body.areas).toEqual([])
  })

  it('ships no geometry', async () => {
    const body = await get('http://localhost/api/areas?parent=jawa-barat')
    expect(body.areas[0]).not.toHaveProperty('geometry')
    expect(body.areas[0].bbox).toHaveLength(4)
  })

  it('is cacheable', async () => {
    const res = await GET(new Request('http://localhost/api/areas'))
    expect(res.headers.get('cache-control')).toContain('max-age')
  })
})
