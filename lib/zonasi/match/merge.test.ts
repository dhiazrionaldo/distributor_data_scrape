import { describe, it, expect, beforeEach } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { migrate, listCustomerMerges, insertPendingMerge, getCustomerMerge } from '@/lib/zonasi/db/repository'
import { mergeCustomers } from './merge'

let db: DatabaseSync

function addCustomer(code: string, name: string, over: Record<string, unknown> = {}) {
  db.prepare(`
    INSERT INTO customers (code, name, name_norm, city, province_code, phone, geocode_status)
    VALUES (?,?,?,?,?,?,?)
  `).run(code, name, name.toUpperCase(), 'JAKARTA', 'dki-jakarta',
         (over.phone as string) ?? null, 'exact')
  return Number((db.prepare('SELECT id FROM customers WHERE code = ?').get(code) as { id: number }).id)
}

function addPlace(placeId: string) {
  db.prepare(`
    INSERT INTO places (place_id, name, name_norm, province_code, lat, lng, first_seen_at, last_seen_at)
    VALUES (?,?,?,?,?,?,?,?)
  `).run(placeId, 'P', 'P', 'dki-jakarta', -6.2, 106.8, 'now', 'now')
}

// Every merge is logged, so every merge needs a queue row. Both real callers
// create one first; the tests do the same.
function queue(winnerCode: string, loserCode: string): number {
  insertPendingMerge(db, { winnerCode, loserCode, nameScore: 1, addressScore: 1, metres: 0 })
  const row = listCustomerMerges(db, 'pending')
    .find((r) => r.winnerCode === winnerCode && r.loserCode === loserCode)!
  return row.id
}

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  migrate(db)
  // openDb enforces foreign keys in production; the raw constructor does not.
  // The matches repoint is what keeps the delete from violating
  // matches.customer_id, so the test must run under the same constraints.
  db.exec('PRAGMA foreign_keys = ON')
})

describe('mergeCustomers', () => {
  it('deletes the loser and keeps the winner', () => {
    addCustomer('MT250055', 'TOKO KACA SINAR RIAN')
    addCustomer('MT250287', 'TOKO KACA SINAR RIAN')

    expect(mergeCustomers(db, { winnerCode: 'MT250055', loserCode: 'MT250287', mergeId: queue('MT250055', 'MT250287') }))
      .toEqual({ ok: true })

    const codes = db.prepare('SELECT code FROM customers').all()
      .map((r) => String((r as Record<string, unknown>).code))
    expect(codes).toEqual(['MT250055'])
  })

  it('repoints a place match from the loser to the winner', () => {
    const winner = addCustomer('MT250098', 'SINAR CIRACAS')
    const loser = addCustomer('MT250254', 'SINAR CIRACAS')
    addPlace('place-1')
    db.prepare('INSERT INTO matches (place_id, customer_id, score, status) VALUES (?,?,?,?)')
      .run('place-1', loser, 1, 'confirmed')

    mergeCustomers(db, { winnerCode: 'MT250098', loserCode: 'MT250254', mergeId: queue('MT250098', 'MT250254') })

    const row = db.prepare('SELECT customer_id, status FROM matches WHERE place_id = ?')
      .get('place-1') as Record<string, unknown>
    expect(Number(row.customer_id)).toBe(winner)
    expect(String(row.status)).toBe('confirmed')
  })

  it('moves the loser overlay edit to the winner', () => {
    addCustomer('A1', 'SHOP')
    addCustomer('A2', 'SHOP')
    db.prepare('INSERT INTO customer_edits (customer_code, patch, deleted, updated_at) VALUES (?,?,?,?)')
      .run('A2', '{"phone":"021"}', 0, 'now')

    mergeCustomers(db, { winnerCode: 'A1', loserCode: 'A2', mergeId: queue('A1', 'A2') })

    // A2 keeps a row of its own, but only as the tombstone that stops the next
    // import resurrecting it: the patch itself has moved to A1.
    const rows = db.prepare('SELECT customer_code, patch, deleted FROM customer_edits ORDER BY customer_code')
      .all() as Record<string, unknown>[]
    expect(rows.map((r) => [String(r.customer_code), Number(r.deleted)]))
      .toEqual([['A1', 0], ['A2', 1]])
    expect(String(rows[0].patch)).toContain('021')
    expect(String(rows[1].patch)).toBe('{}')
  })

  it('keeps the winner overlay edit when both rows have one', () => {
    addCustomer('B1', 'SHOP')
    addCustomer('B2', 'SHOP')
    const stmt = db.prepare('INSERT INTO customer_edits (customer_code, patch, deleted, updated_at) VALUES (?,?,?,?)')
    stmt.run('B1', '{"phone":"WINNER"}', 0, 'now')
    stmt.run('B2', '{"phone":"LOSER"}', 0, 'now')

    mergeCustomers(db, { winnerCode: 'B1', loserCode: 'B2', mergeId: queue('B1', 'B2') })

    const rows = db.prepare('SELECT customer_code, patch, deleted FROM customer_edits ORDER BY customer_code')
      .all() as Record<string, unknown>[]
    expect(rows).toHaveLength(2)
    expect(String(rows[0].customer_code)).toBe('B1')
    expect(String(rows[0].patch)).toContain('WINNER')
    expect(Number(rows[0].deleted)).toBe(0)
    // The loser's row is gone and replaced by its tombstone, so LOSER survives
    // only in loser_row — which is what the test below checks.
    expect(String(rows[1].customer_code)).toBe('B2')
    expect(String(rows[1].patch)).toBe('{}')
    expect(Number(rows[1].deleted)).toBe(1)
  })

  it('records the deleted row as JSON against the queue entry', () => {
    addCustomer('C1', 'SHOP')
    addCustomer('C2', 'SHOP', { phone: '0211234' })
    insertPendingMerge(db, {
      winnerCode: 'C1', loserCode: 'C2', nameScore: 1, addressScore: 1, metres: 0,
    })
    const id = listCustomerMerges(db, 'pending')[0].id

    mergeCustomers(db, { winnerCode: 'C1', loserCode: 'C2', mergeId: id, reason: 'same shop' })

    const row = listCustomerMerges(db, 'merged')[0]
    expect(row.status).toBe('merged')
    expect(row.reason).toBe('same shop')
    expect(row.decidedAt).not.toBeNull()
    expect(JSON.parse(row.loserRow!))
      .toMatchObject({ customer: { code: 'C2', phone: '0211234' }, edit: null })
  })

  it('records the loser overlay edit in the log when both rows have one', () => {
    addCustomer('K1', 'SHOP')
    addCustomer('K2', 'SHOP')
    const stmt = db.prepare('INSERT INTO customer_edits (customer_code, patch, deleted, updated_at) VALUES (?,?,?,?)')
    stmt.run('K1', '{"phone":"WINNER"}', 0, 'now')
    stmt.run('K2', '{"phone":"LOSER-TYPED","addr1":"Jl. Diketik Tangan 9"}', 0, 'now')
    const id = queue('K1', 'K2')

    expect(mergeCustomers(db, { winnerCode: 'K1', loserCode: 'K2', mergeId: id })).toEqual({ ok: true })

    // The loser's own customer_edits row is destroyed by this branch, so the
    // log is the only place those hand-typed fields can survive. Without them
    // the deleted row cannot be reconstructed as the operator saw it.
    const logged = JSON.parse(getCustomerMerge(db, id)!.loserRow!)
    expect(logged.customer).toMatchObject({ code: 'K2' })
    expect(JSON.parse(String(logged.edit.patch)))
      .toEqual({ phone: 'LOSER-TYPED', addr1: 'Jl. Diketik Tangan 9' })
  })

  it('tombstones the loser code so a re-import cannot resurrect it', () => {
    addCustomer('L1', 'SHOP')
    addCustomer('L2', 'SHOP')

    expect(mergeCustomers(db, { winnerCode: 'L1', loserCode: 'L2', mergeId: queue('L1', 'L2') }))
      .toEqual({ ok: true })

    // Same mechanism deleteCustomer uses: applyVisits skips a tombstoned code
    // and listCustomers hides it, so the hard delete actually sticks.
    const tomb = db.prepare('SELECT deleted FROM customer_edits WHERE customer_code = ?')
      .get('L2') as Record<string, unknown> | undefined
    expect(tomb).toBeDefined()
    expect(Number(tomb!.deleted)).toBe(1)
  })

  it('does not move a tombstoned loser edit onto the winner', () => {
    addCustomer('M1', 'SHOP')
    addCustomer('M2', 'SHOP')
    // The operator tombstoned the loser after the page rendered, or after the
    // CLI took its read.
    db.prepare('INSERT INTO customer_edits (customer_code, patch, deleted, updated_at) VALUES (?,?,?,?)')
      .run('M2', '{"phone":"021"}', 1, 'now')

    expect(mergeCustomers(db, { winnerCode: 'M1', loserCode: 'M2', mergeId: queue('M1', 'M2') }))
      .toEqual({ ok: true })

    // Carrying `deleted = 1` across would tombstone the surviving row, and
    // both shops would disappear from the app and the map.
    expect(db.prepare('SELECT deleted FROM customer_edits WHERE customer_code = ?').get('M1'))
      .toBeUndefined()
    expect(db.prepare('SELECT COUNT(*) n FROM customers WHERE code = ?').get('M1'))
      .toMatchObject({ n: 1 })
  })

  it('refuses a loser that does not exist and changes nothing', () => {
    addCustomer('D1', 'SHOP')

    const result = mergeCustomers(db, { winnerCode: 'D1', loserCode: 'GONE', mergeId: queue('D1', 'GONE') })

    expect(result.ok).toBe(false)
    expect(db.prepare('SELECT COUNT(*) n FROM customers').get())
      .toMatchObject({ n: 1 })
    // A missing ROLLBACK leaves the write lock held; the row count alone
    // cannot show that, because nothing was written before the refusal.
    expect(db.isTransaction).toBe(false)
  })

  it('refuses to merge a row into itself', () => {
    addCustomer('E1', 'SHOP')
    expect(mergeCustomers(db, { winnerCode: 'E1', loserCode: 'E1', mergeId: queue('E1', 'X') }).ok).toBe(false)
    expect(db.prepare('SELECT COUNT(*) n FROM customers').get()).toMatchObject({ n: 1 })
    expect(db.isTransaction).toBe(false)
  })

  it('refuses a mergeId that names a different pair and changes nothing', () => {
    addCustomer('F1', 'SHOP')
    addCustomer('F2', 'SHOP')
    addCustomer('F3', 'OTHER')
    addCustomer('F4', 'OTHER')
    const otherPair = queue('F3', 'F4')

    const result = mergeCustomers(db, { winnerCode: 'F1', loserCode: 'F2', mergeId: otherPair })

    expect(result.ok).toBe(false)
    expect(db.prepare('SELECT COUNT(*) n FROM customers').get()).toMatchObject({ n: 4 })
    expect(db.prepare('SELECT status, loser_row FROM customer_merges WHERE id = ?').get(otherPair))
      .toMatchObject({ status: 'pending', loser_row: null })
    expect(db.isTransaction).toBe(false)
  })

  it('refuses a mergeId that matches no queue row and changes nothing', () => {
    addCustomer('G1', 'SHOP')
    addCustomer('G2', 'SHOP')

    const result = mergeCustomers(db, { winnerCode: 'G1', loserCode: 'G2', mergeId: 9999 })

    expect(result.ok).toBe(false)
    expect(db.prepare('SELECT COUNT(*) n FROM customers').get()).toMatchObject({ n: 2 })
    expect(db.prepare('SELECT COUNT(*) n FROM customer_merges WHERE loser_row IS NOT NULL').get())
      .toMatchObject({ n: 0 })
    expect(db.isTransaction).toBe(false)
  })

  it('refuses to re-merge an already merged id and keeps the first record intact', () => {
    addCustomer('H1', 'SHOP')
    addCustomer('H2', 'SHOP', { phone: 'FIRST' })
    const id = queue('H1', 'H2')
    expect(mergeCustomers(db, { winnerCode: 'H1', loserCode: 'H2', mergeId: id, reason: 'first' }))
      .toEqual({ ok: true })
    const before = getCustomerMerge(db, id)!

    // The same pair of codes turns up again, e.g. from a later import.
    addCustomer('H2', 'SHOP', { phone: 'SECOND' })
    const result = mergeCustomers(db, { winnerCode: 'H1', loserCode: 'H2', mergeId: id, reason: 'second' })

    expect(result.ok).toBe(false)
    const after = getCustomerMerge(db, id)!
    expect(after.loserRow).toBe(before.loserRow)
    expect(after.decidedAt).toBe(before.decidedAt)
    expect(after.reason).toBe('first')
    expect(JSON.parse(after.loserRow!)).toMatchObject({ customer: { phone: 'FIRST' } })
    expect(db.prepare("SELECT COUNT(*) n FROM customers WHERE code = 'H2'").get()).toMatchObject({ n: 1 })
    expect(db.isTransaction).toBe(false)
  })

  it('undoes the repoint and the overlay move when the merge is refused', () => {
    addCustomer('J1', 'SHOP')
    const loser = addCustomer('J2', 'SHOP')
    addPlace('place-j')
    db.prepare('INSERT INTO matches (place_id, customer_id, score, status) VALUES (?,?,?,?)')
      .run('place-j', loser, 1, 'confirmed')
    db.prepare('INSERT INTO customer_edits (customer_code, patch, deleted, updated_at) VALUES (?,?,?,?)')
      .run('J2', '{"phone":"021"}', 0, 'now')

    // Both statements above run before the log write fails on the bad id.
    const result = mergeCustomers(db, { winnerCode: 'J1', loserCode: 'J2', mergeId: 9999 })

    expect(result.ok).toBe(false)
    expect(Number((db.prepare('SELECT customer_id FROM matches WHERE place_id = ?').get('place-j') as
      Record<string, unknown>).customer_id)).toBe(loser)
    const edits = db.prepare('SELECT customer_code FROM customer_edits').all()
      .map((r) => String((r as Record<string, unknown>).customer_code))
    expect(edits).toEqual(['J2'])
    expect(db.isTransaction).toBe(false)
  })
})
