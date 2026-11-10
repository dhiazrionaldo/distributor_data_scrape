import { getSession } from '@/lib/zonasi/auth/session'
import { getDb } from '@/lib/zonasi/db/connection'
import { getMatch, putMatch } from '@/lib/zonasi/db/repository'
import { confirmMatch } from '@/lib/zonasi/manage/confirm'
import { validateReason } from '@/lib/zonasi/manage/tagging'
import type { MatchStatus } from '@/lib/zonasi/types'

export const dynamic = 'force-dynamic'

const ALLOWED: MatchStatus[] = ['confirmed', 'rejected']

/**
 * The map's review queue writes its verdicts here.
 *
 * It is the second way into `matches`, so it answers to the same two rules as
 * /manage/places. A rejection must carry a reason — letting this path skip it
 * would produce rejections the manage screen refuses to create but still has
 * to display, with the Alasan column permanently empty for them. And the
 * caller must be signed in: the map itself is public, but deciding that a
 * place is or is not an MGF customer is a management decision, and this route
 * was the one door into `matches` that anyone could push open.
 *
 * The map's queue hides its buttons from a visitor who is not signed in
 * (ReviewQueue takes `canManage`), so a 401 here means a session that expired
 * while the tab sat open rather than a dead button.
 */
export async function POST(request: Request): Promise<Response> {
  // getSession, not requireSession: requireSession answers with redirect() to
  // the login page, which fetch() follows and reports back as a 200 of HTML.
  if (!(await getSession())) {
    return Response.json(
      { error: 'Sesi sudah berakhir. Masuk lagi di /manage/login, lalu coba sekali lagi.' },
      { status: 401 },
    )
  }

  let body: {
    placeId?: string
    customerId?: number | null
    status?: MatchStatus
    reason?: string | null
  }
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'invalid JSON body' }, { status: 400 })
  }

  if (!body.placeId || !body.status || !ALLOWED.includes(body.status)) {
    return Response.json(
      { error: 'placeId and status (confirmed|rejected) are required' },
      { status: 400 },
    )
  }

  // 'prospek' is what the manage screen calls a rejection; the requirement is
  // keyed on the decision, so the two paths cannot drift apart.
  const checked = validateReason(
    body.status === 'rejected' ? 'prospek' : 'customer',
    body.reason,
  )
  if (!checked.ok) return Response.json({ error: checked.error }, { status: 400 })

  const db = getDb()

  if (body.status === 'confirmed') {
    // A confirmation must name a live customer. Writing `customer_id: null`
    // with status 'confirmed' used to be allowed here, and `markerStateOf`
    // reads exactly that row back as 'prospect-none' — a decision the operator
    // took, saved, and then watched the map ignore.
    if (typeof body.customerId !== 'number') {
      return Response.json(
        { error: 'customerId is required to confirm a match' },
        { status: 400 },
      )
    }
    // The same function /manage/places calls, so confirming from the map also
    // gives the customer row the exact point the scrape has. Two doors, one
    // decision.
    const res = confirmMatch(db, {
      placeId: body.placeId,
      customerId: body.customerId,
      reason: checked.reason,
    })
    if (!res.ok) return Response.json({ error: res.error }, { status: 400 })
    return Response.json({ ok: true })
  }

  putMatch(db, {
    placeId: body.placeId,
    // A rejection keeps the customer it was decided against: the queue sends
    // the suggested customer along with the verdict, and "not PT Kaca" is what
    // the reason is written about. markerStateOf answers 'rejected' before it
    // looks at the customer, so no status anywhere changes because of this.
    // Nothing is written to that customer row — a rejection is a statement
    // about the place.
    customerId: body.customerId ?? getMatch(db, body.placeId)?.customerId ?? null,
    score: 1,
    status: body.status,
    reason: checked.reason,
  })

  return Response.json({ ok: true })
}
