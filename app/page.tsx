import { ZonasiScreen } from '@/components/zonasi/ZonasiScreen'
import { getDb } from '@/lib/zonasi/db/connection'
import { buildZonesPayload } from '@/lib/zonasi/query/zones'

// Reads the local database, so this page cannot be prerendered.
export const dynamic = 'force-dynamic'

export default function Home() {
  // Read directly rather than fetching /api/zones: no HTTP round trip, no
  // loading flash on first paint, and no client fetch waterfall.
  const initialData = buildZonesPayload(getDb())
  return <ZonasiScreen initialData={initialData} />
}
