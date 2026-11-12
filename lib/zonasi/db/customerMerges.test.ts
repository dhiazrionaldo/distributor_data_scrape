import { describe, it, expect, beforeEach } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import {
  migrate, listCustomerMerges, insertPendingMerge, decidedMergePairs,
  mergePairKey, getCustomerMerge,
} from './repository'

let db: DatabaseSync

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  migrate(db)
})

describe('customer_merges', () => {
  it('is created by migrate', () => {
    const cols = db.prepare('PRAGMA table_info(customer_merges)').all()
      .map((c) => String((c as Record<string, unknown>).name))
    expect(cols).toEqual(expect.arrayContaining([
      'id', 'winner_code', 'loser_code', 'status', 'name_score',
      'address_score', 'metres', 'reason', 'decided_at', 'loser_row',
    ]))
  })

  it('stores and reads back a pending candidate', () => {
    insertPendingMerge(db, {
      winnerCode: 'MT250164', loserCode: 'MT260086',
      nameScore: 1, addressScore: 0, metres: 184,
    })

    const rows = listCustomerMerges(db, 'pending')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      winnerCode: 'MT250164', loserCode: 'MT260086',
      status: 'pending', nameScore: 1, addressScore: 0, metres: 184,
      decidedAt: null, loserRow: null,
    })
    expect(getCustomerMerge(db, rows[0].id)?.loserCode).toBe('MT260086')
  })

  it('keeps a null address score distinct from zero', () => {
    insertPendingMerge(db, {
      winnerCode: 'MT250386', loserCode: 'MT250387',
      nameScore: 1, addressScore: null, metres: 0,
    })
    expect(listCustomerMerges(db, 'pending')[0].addressScore).toBeNull()
  })

  it('does not insert the same pair twice', () => {
    const pair = {
      winnerCode: 'A', loserCode: 'B', nameScore: 1, addressScore: 1, metres: 0,
    }
    insertPendingMerge(db, pair)
    insertPendingMerge(db, pair)
    expect(listCustomerMerges(db)).toHaveLength(1)
  })

  it('reports a decided pair in both orders', () => {
    // The winner can swap when a field is filled in later, so a pair a person
    // already rejected must stay rejected whichever way round it is offered.
    insertPendingMerge(db, {
      winnerCode: 'A', loserCode: 'B', nameScore: 1, addressScore: 1, metres: 0,
    })
    const decided = decidedMergePairs(db)
    expect(decided.has(mergePairKey('A', 'B'))).toBe(true)
    expect(decided.has(mergePairKey('B', 'A'))).toBe(true)
  })

  it('rejects a status the table does not allow', () => {
    // The column drives the queue filter, the merge guard and the reject
    // guard; a typo'd status would make a row invisible to all three rather
    // than loudly wrong.
    expect(() => db.prepare(`
      INSERT INTO customer_merges (winner_code, loser_code, status, name_score)
      VALUES ('A', 'B', 'penidng', 1)
    `).run()).toThrow(/CHECK constraint/)
  })

  it('returns null for an id that does not exist', () => {
    expect(getCustomerMerge(db, 999)).toBeNull()
  })
})
