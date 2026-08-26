import { getDb } from '@/lib/zonasi/db/connection'
import { putMatch } from '@/lib/zonasi/db/repository'
import type { MatchStatus } from '@/lib/zonasi/types'

export const dynamic = 'force-dynamic'

const ALLOWED: MatchStatus[] = ['confirmed', 'rejected']

export async function POST(request: Request): Promise<Response> {
  let body: { placeId?: string; customerId?: number | null; status?: MatchStatus }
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

  putMatch(getDb(), {
    placeId: body.placeId,
    customerId: body.status === 'confirmed' ? body.customerId ?? null : null,
    score: 1,
    status: body.status,
  })

  return Response.json({ ok: true })
}
