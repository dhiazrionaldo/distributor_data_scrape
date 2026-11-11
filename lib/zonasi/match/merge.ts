/**
 * Collapse two customer rows into one, destructively, in one transaction.
 *
 * The losing row is deleted, which cannot be undone — so its full contents go
 * into `customer_merges.loser_row` as JSON first. That column is the only way
 * back from a wrong merge, and it is why the merge requires a `mergeId`.
 */
import type { DatabaseSync } from 'node:sqlite'

export function mergeCustomers(db: DatabaseSync, args: {
  winnerCode: string
  loserCode: string
  mergeId: number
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

    // The log write is neither optional nor best-effort. `loser_row` is the
    // only way back from the delete below, so a merge that cannot record what
    // it destroyed must not happen at all. Matching the pair as well as the id
    // makes `changes === 1` prove two things at once: that the queue row
    // exists, and that it is the row describing THIS pair rather than another.
    // Requiring 'pending' keeps a finished record from being overwritten: the
    // first deletion's loser_row must survive any later attempt on the same pair.
    const logged = db.prepare(`
      UPDATE customer_merges
         SET status = 'merged', decided_at = ?, reason = ?, loser_row = ?
       WHERE id = ? AND winner_code = ? AND loser_code = ? AND status = 'pending'
    `).run(new Date().toISOString(), reason, JSON.stringify(loser), mergeId, winnerCode, loserCode)

    if (logged.changes !== 1) {
      db.exec('ROLLBACK')
      return { ok: false, error: 'Catatan penggabungan tidak ditemukan. Muat ulang halaman.' }
    }

    db.prepare('DELETE FROM customers WHERE code = ?').run(loserCode)

    db.exec('COMMIT')
    return { ok: true }
  } catch (error) {
    db.exec('ROLLBACK')
    return { ok: false, error: error instanceof Error ? error.message : 'Gagal menggabungkan.' }
  }
}
