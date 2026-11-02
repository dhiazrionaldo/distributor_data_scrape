import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type Anthropic from '@anthropic-ai/sdk'
import { openDb, migrate, upsertPlaces, putMatch, upsertCustomers, listCustomers, listPlaceScores, putVisitRulings } from '@/lib/zonasi/db/repository'
import type { PlaceInput } from '@/lib/zonasi/db/repository'
import { deleteCustomer } from '@/lib/zonasi/manage/records'
import { MODEL, MAX_TOKENS } from './contract'
import { RUBRIC } from './prompt'
import { scorePlaces, countStale, type ScoreClient } from './run'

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
function fakeClient(over: { fail?: boolean; empty?: boolean } = {}): ScoreClient & { calls: number } {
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
        stop_reason: over.empty ? 'max_tokens' : 'end_turn',
        content: [{
          type: 'text',
          text: JSON.stringify({
            scores: (over.empty ? [] : ids).map((id) => ({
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

  it('stops after 3 consecutive batches that score nothing, and says why', async () => {
    upsertPlaces(db, Array.from({ length: 100 }, (_, i) => place(`p${i}`)))
    const client = fakeClient({ empty: true })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const result = await scorePlaces({ client, db, limit: 100 })
      expect(client.calls).toBe(3)
      expect(result).toEqual({ scored: 0, failed: 75, remaining: 100 })
      const lines = log.mock.calls.map((c) => c.join(' '))
      // Each short batch names its stop_reason - the field that tells a
      // truncation from a refusal from a renamed field.
      expect(lines.filter((l) => l.includes('stop_reason: max_tokens'))).toHaveLength(3)
      expect(lines.some((l) => l.includes('run stopped'))).toBe(true)
    } finally {
      log.mockRestore()
    }
  })

  it('does not abort while batches still score something', async () => {
    upsertPlaces(db, Array.from({ length: 100 }, (_, i) => place(`p${i}`)))
    const inner = fakeClient()
    let n = 0
    // Empty, empty, good, empty: the good one resets the streak, so all 4 run.
    const client: ScoreClient = {
      create: (params) => (++n === 1 || n === 2 || n === 4 ? fakeClient({ empty: true }) : inner).create(params),
    }
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const result = await scorePlaces({ client, db, limit: 100 })
      expect(n).toBe(4)
      expect(result.scored).toBe(25)
    } finally {
      log.mockRestore()
    }
  })

  it('reports a local write failure as a write failure, not an API failure', async () => {
    upsertPlaces(db, [place('p1')])
    db.exec(`CREATE TRIGGER no_scores BEFORE INSERT ON place_scores
             BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const result = await scorePlaces({ client: fakeClient(), db })
      expect(result).toEqual({ scored: 0, failed: 1, remaining: 1 })
      const lines = log.mock.calls.map((c) => c.join(' '))
      expect(lines.some((l) => l.includes('write failed') && l.includes('disk full'))).toBe(true)
      expect(lines.some((l) => l.includes('batch of 1 failed'))).toBe(false)
    } finally {
      log.mockRestore()
    }
  })

  it('lets only one run score at a time, whoever started it', async () => {
    upsertPlaces(db, [place('p1')])
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const inner = fakeClient()
    const gated: ScoreClient = {
      create: async (params) => { await gate; return inner.create(params) },
    }
    const first = scorePlaces({ client: gated, db })
    const second = await scorePlaces({ client: inner, db })
    expect(second).toEqual({ scored: 0, failed: 0, remaining: 0, skipped: true })
    expect(inner.calls).toBe(0)
    release()
    expect((await first).scored).toBe(1)
    // Released afterwards: nothing stale is left, so this makes zero calls and
    // is not skipped.
    expect(await scorePlaces({ client: inner, db })).toEqual({ scored: 0, failed: 0, remaining: 0 })
  })

  it('releases the guard when a run throws', async () => {
    upsertPlaces(db, [place('p1')])
    db.exec('DROP TABLE place_scores')
    await expect(scorePlaces({ client: fakeClient(), db })).rejects.toThrow()
    const fresh = openDb(':memory:')
    migrate(fresh)
    expect((await scorePlaces({ client: fakeClient(), db: fresh })).skipped).toBeUndefined()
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
    const params = seen[0]
    // system is string | blocks; narrow it rather than cast, so a change to a
    // plain string (which would lose the cache breakpoint) fails here.
    if (!Array.isArray(params.system)) throw new Error('system must be a block array')
    const system = params.system
    expect(params.model).toBe(MODEL)
    // The one field whose silent drift truncates replies; thinking is billed under it.
    expect(params.max_tokens).toBe(MAX_TOKENS)
    expect('thinking' in params).toBe(false)
    expect('tool_choice' in params).toBe(false)
    expect(params.output_config?.effort).toBe('low')
    expect(params.output_config?.format?.type).toBe('json_schema')
    expect(system[0].cache_control).toEqual({ type: 'ephemeral' })
    expect(system[0].text).toBe(RUBRIC)
    // Rubric in the user turn would defeat the cache on every call.
    // JSON.stringify escapes the rubric's newlines, so comparing against the
    // raw template literal can never fail. Strip the quotes off the encoded
    // form and look for THAT.
    const encodedRubric = JSON.stringify(RUBRIC).slice(1, -1)
    expect(JSON.stringify(params.messages)).not.toContain(encodedRubric)
  })
})

describe('countStale', () => {
  it('does not count a place a human ruled not worth visiting', () => {
    // Two unscored prospects; one of them already ruled out.
    upsertPlaces(db, [place('s1'), place('s2')])
    putVisitRulings(db, [{
      placeId: 's2', verdict: 'tidak_layak', reason: 'sudah tutup',
      decidedAt: '2026-11-02T00:00:00.000Z',
    }])
    expect(countStale(db)).toBe(1)
  })

  it('reaches a ruled-out place when a human forces it', () => {
    upsertPlaces(db, [place('s1')])
    putVisitRulings(db, [{
      placeId: 's1', verdict: 'tidak_layak', reason: 'sudah tutup',
      decidedAt: '2026-11-02T00:00:00.000Z',
    }])
    expect(countStale(db, { force: true })).toBe(1)
  })
})
