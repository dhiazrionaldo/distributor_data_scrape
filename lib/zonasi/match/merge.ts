/**
 * Collapse two customer rows into one, destructively, in one transaction.
 *
 * The losing row is deleted, which cannot be undone — so its full contents go
 * into `customer_merges.loser_row` as JSON first. That column is the only way
 * back from a wrong merge, and it is why the merge takes a `mergeId`.
 */
import type { DatabaseSync } from 'node:sqlite'

export function mergeCustomers(db: DatabaseSync, args: {
  winnerCode: string
  loserCode: string
  mergeId?: number
  reason?: string | null
}): { ok: true } | { ok: false; error: string } {
  const { winnerCode, loserCode, mergeId, reason = null } = args

  if (winnerCode === loserCode) {
    return { ok: false, error: 'Tidak bisa menggabungkan satu baris dengan dirinya sendiri.' }
  }

  db.exec('BEGIN IMMEDIATE')
  try {
    const winner = db.prepare('SELECT id FROM customers WHERE code = ?').get(winnerCode) as
      { id: number } | undefined
    const loser = db.prepare('SELECT * FROM customers WHERE code = ?').get(loserCode) as
      Record<string, unknown> | undefined

    if (!winner || !loser) {
      db.exec('ROLLBACK')
      return { ok: false, error: 'Salah satu baris sudah tidak ada. Muat ulang halaman.' }
    }

    // A place maps to exactly one customer (matches.place_id is the primary
    // key), so repointing customer_id can never collide.
    db.prepare('UPDATE matches SET customer_id = ? WHERE customer_id = ?')
      .run(winner.id, Number(loser.id))

    // The winner's own hand edit outranks the loser's: it was made against the
    // row that survives. Only an unopposed loser edit carries over.
    const winnerHasEdit = db.prepare('SELECT 1 FROM customer_edits WHERE customer_code = ?')
      .get(winnerCode)
    if (winnerHasEdit) {
      db.prepare('DELETE FROM customer_edits WHERE customer_code = ?').run(loserCode)
    } else {
      db.prepare('UPDATE customer_edits SET customer_code = ? WHERE customer_code = ?')
        .run(winnerCode, loserCode)
    }

    if (mergeId !== undefined) {
      db.prepare(`
        UPDATE customer_merges
           SET status = 'merged', decided_at = ?, reason = ?, loser_row = ?
         WHERE id = ?
      `).run(new Date().toISOString(), reason, JSON.stringify(loser), mergeId)
    }

    db.prepare('DELETE FROM customers WHERE code = ?').run(loserCode)

    db.exec('COMMIT')
    return { ok: true }
  } catch (error) {
    db.exec('ROLLBACK')
    return { ok: false, error: error instanceof Error ? error.message : 'Gagal menggabungkan.' }
  }
}
