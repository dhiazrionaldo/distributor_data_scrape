import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  openDb, migrate, upsertPlaces, upsertCustomers, listCustomers, listMatches, putMatch,
} from '@/lib/zonasi/db/repository'

const db = openDb(':memory:')
migrate(db)
vi.mock('@/lib/zonasi/db/connection', () => ({ getDb: () => db }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

// The real module reads a signed cookie through next/headers, which has no
// request to read here. hoisted so the flag exists before the mock factory.
const auth = vi.hoisted(() => ({ signedIn: true }))
vi.mock('@/lib/zonasi/auth/session', () => ({
  getSession: async () => (auth.signedIn ? { sub: 'admin', exp: 0 } : null),
}))

const place = (placeId: string) => ({
  placeId, name: 'TOKO KACA', nameNorm: 'TOKO KACA', address: null, city: null,
  provinceCode: 'dki-jakarta', lat: -6.2, lng: 106.8, phone: null,
  website: null, rating: null, ratingCount: null, rawTypes: [], kind: 'unknown' as const,
})

async function post(body: unknown): Promise<Response> {
  const { POST } = await import('./route')
  return POST(new Request('http://localhost/api/match', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }))
}

beforeEach(() => {
  auth.signedIn = true
  db.exec('DELETE FROM matches; DELETE FROM places; DELETE FROM customers; DELETE FROM customer_edits;')
  upsertPlaces(db, [place('p1')])
  upsertCustomers(db, [{
    code: 'C1', title: 'PT', name: 'PT KACA', nameNorm: 'PT KACA',
    addr1: null, addr2: null, addr3: null, city: 'JAKARTA',
    provinceCode: 'dki-jakarta', postal: null, phone: null,
  }])
})

describe('POST /api/match', () => {
  // The map's review queue and /manage/places are two doors into the same
  // decision, so confirming from the map must also give the customer row the
  // exact point the scrape has. Through `confirmMatch`, shared by both.
  it('gives the confirmed customer the place coordinates', async () => {
    const cid = listCustomers(db)[0].id
    expect(listCustomers(db)[0].lat).toBeNull()

    const res = await post({ placeId: 'p1', customerId: cid, status: 'confirmed' })
    expect(res.status).toBe(200)

    const c = listCustomers(db)[0]
    expect(c.lat).toBe(-6.2)
    expect(c.lng).toBe(106.8)
    expect(c.geocodeStatus).toBe('exact')
  })

  it('refuses a confirmation that names no customer', async () => {
    const res = await post({ placeId: 'p1', status: 'confirmed' })
    expect(res.status).toBe(400)
    expect(listMatches(db)).toHaveLength(0)
  })

  // A rejection says nothing about any customer row, so it must not touch one.
  it('leaves the customer alone on a rejection', async () => {
    const cid = listCustomers(db)[0].id
    await post({ placeId: 'p1', customerId: cid, status: 'rejected', reason: 'sudah tutup' })
    expect(listCustomers(db)[0].lat).toBeNull()
  })

  // The map is public; the verdict is not. This route used to be the one way
  // into `matches` that took no session at all, so a visitor could rewrite
  // every shop's status with one curl.
  it('refuses to write for a visitor with no session', async () => {
    auth.signedIn = false
    const cid = listCustomers(db)[0].id
    const res = await post({ placeId: 'p1', customerId: cid, status: 'confirmed' })
    expect(res.status).toBe(401)
    expect((await res.json()).error).toContain('Masuk')
    expect(listMatches(db)).toEqual([])
  })

  it('rejects a body that is not JSON', async () => {
    expect((await post('{oops')).status).toBe(400)
  })

  it('rejects a status it will not write', async () => {
    const res = await post({ placeId: 'p1', status: 'auto' })
    expect(res.status).toBe(400)
    expect(listMatches(db)).toEqual([])
  })

  // The same rule /manage/places applies. The review queue is the other way
  // into `matches`, and a rejection recorded here with no reason would be a
  // rejection the manage screen refuses to create but still has to display.
  it('refuses a rejection with no reason', async () => {
    const res = await post({ placeId: 'p1', status: 'rejected' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('Alasan')
    expect(listMatches(db)).toEqual([])
  })

  it('records a rejection with its reason', async () => {
    const res = await post({ placeId: 'p1', status: 'rejected', reason: 'Sudah tutup' })
    expect(res.status).toBe(200)
    const [m] = listMatches(db)
    expect(m.status).toBe('rejected')
    expect(m.reason).toBe('Sudah tutup')
  })

  // The queue sends the suggested customer along with the verdict, and that is
  // the customer the operator just ruled this place out against.
  it('keeps the customer a rejection was decided against', async () => {
    const cid = listCustomers(db)[0].id
    putMatch(db, { placeId: 'p1', customerId: cid, score: 0.8, status: 'auto' })
    await post({ placeId: 'p1', customerId: cid, status: 'rejected', reason: 'Beda usaha' })
    expect(listMatches(db)[0].customerId).toBe(cid)
  })

  it('confirms a customer without demanding a reason', async () => {
    const cid = listCustomers(db)[0].id
    const res = await post({ placeId: 'p1', customerId: cid, status: 'confirmed' })
    expect(res.status).toBe(200)
    const [m] = listMatches(db)
    expect(m.status).toBe('confirmed')
    expect(m.customerId).toBe(cid)
    expect(m.reason).toBeNull()
  })

  it('keeps a reason given with a confirmation', async () => {
    const cid = listCustomers(db)[0].id
    await post({
      placeId: 'p1', customerId: cid, status: 'confirmed', reason: 'Cocok dengan data ERP',
    })
    expect(listMatches(db)[0].reason).toBe('Cocok dengan data ERP')
  })

  it('refuses a reason longer than the column holds', async () => {
    const res = await post({
      placeId: 'p1', status: 'rejected', reason: 'x'.repeat(501),
    })
    expect(res.status).toBe(400)
    expect(listMatches(db)).toEqual([])
  })
})
