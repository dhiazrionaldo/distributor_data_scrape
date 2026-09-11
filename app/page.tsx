import { ZonasiScreen } from '@/components/zonasi/ZonasiScreen'
import { getDb } from '@/lib/zonasi/db/connection'
import { buildZonesPayload } from '@/lib/zonasi/query/zones'
import { getSession } from '@/lib/zonasi/auth/session'

// Reads the local database, so this page cannot be prerendered.
export const dynamic = 'force-dynamic'

export default async function Home() {
  // Read directly rather than fetching /api/zones: no HTTP round trip, no
  // loading flash on first paint, and no client fetch waterfall.
  const initialData = buildZonesPayload(getDb())
  // Cosmetic only: this hides the door, it does not lock it. The lock is
  // requireSession() inside every action.
  const session = await getSession()
  return <ZonasiScreen initialData={initialData} canManage={session !== null} />
}
