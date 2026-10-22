import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type Anthropic from '@anthropic-ai/sdk'
import { openDb, migrate, upsertPlaces, putMatch, upsertCustomers, listCustomers, listPlaceScores } from '@/lib/zonasi/db/repository'
import type { PlaceInput } from '@/lib/zonasi/db/repository'
import { deleteCustomer } from '@/lib/zonasi/manage/records'
import { MODEL } from './contract'
import { RUBRIC } from './prompt'
import { scorePlaces, type ScoreClient } from './run'

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})

function place(placeId: string): PlaceInput {
  return {
    placeId, name: `KACA ${placeId}`, nameNorm: `KACA ${placeId}`,
    address: null, city: 'BANDUNG', provinceCode: 'jawa-barat',
    lat: -6.9, lng: 107.6, phone: null, website: null,
    rating: null, ratingCount: null, rawTypes: [], kind: 'unknown',
  }
}

/** Answers every id it is asked about. Records each request for assertions. */
function fakeClient(over: { fail?: boolean } = {}): ScoreClient & { calls: number } {
  const client = {
    calls: 0,
    async create(params: Anthropic.MessageCreateParamsNonStreaming) {
      client.calls++
      if (over.fail) throw new Error('boom')
      const text = String(
        (params.messages[0].content as string) ?? '',
      )
      const ids = [...text.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1])
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            scores: ids.map((id) => ({
              id, business_type: 'processor',
              type_confidence: 80, visit_score: 60, reason: 'Nama menyebut kaca.',
            })),
          }),
        }],
      } as unknown as Anthropic.Message
    },
  }
  return client
}

describe('scorePlaces', () => {
  it('scores every stale prospect and stores the result', async () => {
    upsertPlaces(db, [place('p1'), place('p2')])
    const client = fakeClient()
    const result = await scorePlaces({ client, db })
    expect(result).toEqual({ scored: 2, failed: 0, remaining: 0 })
    expect(listPlaceScores(db).get('p1')?.businessType).toBe('processor')
  })

  it('does nothing on a second run, because nothing is stale', async () => {
    upsertPlaces(db, [place('p1')])
    const client = fakeClient()
    await scorePlaces({ client, db })
    const second = await scorePlaces({ client, db })
    expect(second).toEqual({ scored: 0, failed: 0, remaining: 0 })
    expect(client.calls).toBe(1)
  })

  it('splits the work into batches of BATCH_SIZE', async () => {
    upsertPlaces(db, Array.from({ length: 26 }, (_, i) => place(`p${i}`)))
    const client = fakeClient()
    // Past the default limit (TOP_UP_LIMIT = 25), or only one batch would run.
    await scorePlaces({ client, db, limit: 26 })
    expect(client.calls).toBe(2)
  })

  it('reports what is left when the limit stops it short', async () => {
    upsertPlaces(db, [place('p1'), place('p2'), place('p3')])
    const result = await scorePlaces({ client: fakeClient(), db, limit: 2 })
    expect(result.scored).toBe(2)
    expect(result.remaining).toBe(1)
  })

  it('keeps a failed batch out of the database and counts it', async () => {
    upsertPlaces(db, [place('p1')])
    // Silenced so the expected log is not noise; asserted so the log is pinned.
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const result = await scorePlaces({ client: fakeClient({ fail: true }), db })
      expect(result).toEqual({ scored: 0, failed: 1, remaining: 1 })
      expect(listPlaceScores(db).size).toBe(0)
      expect(log).toHaveBeenCalledWith('[score] batch of 1 failed:', 'boom')
    } finally {
      log.mockRestore()
    }
  })

  it('skips a place that is already a confirmed customer', async () => {
    upsertCustomers(db, [{
      code: 'C1', title: 'PT', name: 'PT KACA', nameNorm: 'PT KACA',
      addr1: null, addr2: null, addr3: null, city: 'BANDUNG',
      provinceCode: 'jawa-barat', postal: null, phone: null,
    }])
    upsertPlaces(db, [place('p1')])
    // Looked up rather than assumed: the id is assigned by the insert.
    const customerId = listCustomers(db)[0].id
    putMatch(db, { placeId: 'p1', customerId, score: 1, status: 'confirmed' })
    const result = await scorePlaces({ client: fakeClient(), db })
    expect(result.scored).toBe(0)
  })

  it('scores only the places it is told to, when told', async () => {
    upsertPlaces(db, [place('p1'), place('p2')])
    const result = await scorePlaces({ client: fakeClient(), db, only: new Set(['p2']) })
    expect(result.scored).toBe(1)
    expect(listPlaceScores(db).has('p2')).toBe(true)
    expect(listPlaceScores(db).has('p1')).toBe(false)
  })

  it('scores a place whose matched customer was deleted in /manage', async () => {
    upsertPlaces(db, [place('p1')])
    upsertCustomers(db, [{
      code: 'C1', title: 'PT', name: 'PT KACA', nameNorm: 'PT KACA',
      addr1: null, addr2: null, addr3: null, city: 'BANDUNG',
      provinceCode: 'jawa-barat', postal: null, phone: null,
    }])
    putMatch(db, { placeId: 'p1', customerId: listCustomers(db)[0].id, score: 1, status: 'confirmed' })
    // The state production reaches: a tombstone hides the row from
    // listCustomers while the match still points at it.
    deleteCustomer(db, 'C1')
    expect(listCustomers(db)).toHaveLength(0)
    const result = await scorePlaces({ client: fakeClient(), db })
    expect(result.scored).toBe(1)
  })

  it('scores a place whose matched customer row is gone outright', async () => {
    upsertPlaces(db, [place('p1')])
    upsertCustomers(db, [{
      code: 'C1', title: 'PT', name: 'PT KACA', nameNorm: 'PT KACA',
      addr1: null, addr2: null, addr3: null, city: 'BANDUNG',
      provinceCode: 'jawa-barat', postal: null, phone: null,
    }])
    const customerId = listCustomers(db)[0].id
    putMatch(db, { placeId: 'p1', customerId, score: 1, status: 'confirmed' })
    // The schema's foreign key forbids a dangling match, so switch it off to
    // reproduce one. The map draws this as a prospect, so it must be judged.
    db.exec('PRAGMA foreign_keys = OFF')
    db.prepare('DELETE FROM customers WHERE id = ?').run(customerId)
    const result = await scorePlaces({ client: fakeClient(), db })
    expect(result.scored).toBe(1)
  })

  it('sends the request shape the model and the cache depend on', async () => {
    upsertPlaces(db, [place('p1')])
    const seen: Anthropic.MessageCreateParamsNonStreaming[] = []
    const inner = fakeClient()
    const client: ScoreClient = {
      create: (params) => { seen.push(params); return inner.create(params) },
    }
    await scorePlaces({ client, db })
    expect(seen).toHaveLength(1)
    const params = seen[0] as unknown as Record<string, any>
    expect(params.model).toBe(MODEL)
    expect('thinking' in params).toBe(false)
    expect('tool_choice' in params).toBe(false)
    expect(params.output_config.effort).toBe('low')
    expect(params.output_config.format.type).toBe('json_schema')
    expect(params.system[0].cache_control).toEqual({ type: 'ephemeral' })
    expect(params.system[0].text).toBe(RUBRIC)
    // Rubric in the user turn would defeat the cache on every call.
    // JSON.stringify escapes the rubric's newlines, so comparing against the
    // raw template literal can never fail. Strip the quotes off the encoded
    // form and look for THAT.
    const encodedRubric = JSON.stringify(RUBRIC).slice(1, -1)
    expect(JSON.stringify(params.messages)).not.toContain(encodedRubric)
  })
})
