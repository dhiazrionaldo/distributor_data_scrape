import { describe, it, expect, vi, beforeEach } from 'vitest'
import { openDb, migrate, upsertPlaces } from '@/lib/zonasi/db/repository'

const db = openDb(':memory:')
migrate(db)
vi.mock('@/lib/zonasi/db/connection', () => ({ getDb: () => db }))

beforeEach(() => {
  db.exec('DELETE FROM matches; DELETE FROM places; DELETE FROM customers;')
})

describe('GET /api/zones', () => {
  it('returns all 38 provinces', async () => {
    const { GET } = await import('./route')
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.provinces).toHaveLength(38)
    expect(body.markers).toEqual([])
  })

  // `processor`, not `unknown`: only the trades this business sells to are
  // prospects, so an unclassified place is deliberately drawn nowhere and
  // this test would be asserting against an empty map.
  it('includes scraped markers', async () => {
    upsertPlaces(db, [{
      placeId: 'p1', name: 'KERAMIK X', nameNorm: 'KERAMIK X', address: null,
      city: null, provinceCode: 'dki-jakarta', lat: -6.2, lng: 106.8, phone: null,
      website: null, rating: null, ratingCount: null, rawTypes: [], kind: 'processor',
    }])
    const { GET } = await import('./route')
    const body = await (await GET()).json()
    expect(body.markers).toHaveLength(1)
    expect(body.markers[0].kind).toBe('prospect')
  })
})
