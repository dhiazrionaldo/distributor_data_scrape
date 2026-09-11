import { getDb } from '@/lib/zonasi/db/connection'
import { listPlaces, listMatches } from '@/lib/zonasi/db/repository'
import { readPlaceEdits } from '@/lib/zonasi/db/overlay'
import { filterRows, paginate, PER_PAGE } from '@/lib/zonasi/manage/query'
import { allProvinces } from '@/lib/zonasi/provinces'
import { PlaceTable } from '@/components/manage/PlaceTable'
import type { PlaceKind } from '@/lib/zonasi/types'

export const dynamic = 'force-dynamic'

const PLACE_KINDS: PlaceKind[] = ['distributor', 'retail', 'unknown']

export default async function PlacesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; prov?: string; kind?: string; page?: string }>
}) {
  const sp = await searchParams
  const db = getDb()
  const edits = readPlaceEdits(db)

  // Task 9 wires this into an interactive TagControl; for now it only feeds
  // a read-only indicator, but the lookup is keyed exactly as that control
  // will need it.
  const matchByPlace = new Map(listMatches(db).map((m) => [m.placeId, m]))

  const all = listPlaces(db)
  const filtered = filterRows(all, { q: sp.q ?? '', prov: sp.prov ?? null })
  const byKind = sp.kind && (PLACE_KINDS as string[]).includes(sp.kind)
    ? filtered.filter((p) => p.kind === sp.kind)
    : filtered
  const page = paginate(byKind, Number(sp.page ?? 1), PER_PAGE)

  return (
    <PlaceTable
      rows={page.rows.map((p) => {
        const match = matchByPlace.get(p.placeId) ?? null
        return {
          placeId: p.placeId,
          name: p.name,
          address: p.address,
          city: p.city,
          provinceCode: p.provinceCode,
          kind: p.kind,
          rating: p.rating,
          ratingCount: p.ratingCount,
          lat: p.lat,
          lng: p.lng,
          edited: edits.has(p.placeId),
          tag: match ? { status: match.status, customerId: match.customerId } : null,
        }
      })}
      provinces={allProvinces().map((pr) => ({ code: pr.code, name: pr.name }))}
      total={page.total}
      pageNum={page.page}
      pages={page.pages}
      query={sp.q ?? ''}
      prov={sp.prov ?? ''}
      kind={sp.kind ?? ''}
    />
  )
}
