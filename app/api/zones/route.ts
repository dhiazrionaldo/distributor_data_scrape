import { getDb } from '@/lib/zonasi/db/connection'
import { buildZonesPayload } from '@/lib/zonasi/query/zones'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  const payload = buildZonesPayload(getDb())
  return Response.json(payload)
}
