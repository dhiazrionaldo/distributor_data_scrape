import { allAreas, childrenOf } from '@/lib/zonasi/geo/areas'

/**
 * The administrative vocabulary: codes, names, parents and bounding boxes,
 * with no geometry. Geometry is served straight from public/geo as static
 * files; this endpoint is what powers breadcrumbs, search and zoom-to-bounds
 * without fetching a single polygon.
 *
 * Deliberately not force-dynamic: unlike /api/zones it reads no database and
 * cannot change between deploys.
 */
export async function GET(req: Request): Promise<Response> {
  const parent = new URL(req.url).searchParams.get('parent')
  const areas = parent === null ? allAreas() : childrenOf(parent)
  return Response.json(
    { areas },
    { headers: { 'cache-control': 'public, max-age=3600, immutable' } },
  )
}
