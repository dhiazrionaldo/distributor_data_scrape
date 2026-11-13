import { CircleHelp, Crosshair, EyeOff, Factory, Sparkles, Store, UserCheck, UserX } from 'lucide-react'
import { getDb } from '@/lib/zonasi/db/connection'
import { listCustomers, listMatches, listPlaces, latestVisitRulings, listPlaceScores } from '@/lib/zonasi/db/repository'
import { readPlaceEdits } from '@/lib/zonasi/db/overlay'
import { filterRows, paginate, PER_PAGE } from '@/lib/zonasi/manage/query'
import { markerStateOf } from '@/lib/zonasi/matchState'
import { filterByVerdict, filterPlaces, PLACE_TAGS, summarizePlaces, summarizeVisits, VISIT_FILTERS } from '@/lib/zonasi/manage/summary'
import { allProvinces } from '@/lib/zonasi/provinces'
import { areaByCode } from '@/lib/zonasi/geo/areas'
import { PlaceTable } from '@/components/manage/PlaceTable'
import { PageHeader } from '@/components/manage/PageHeader'
import { StatCard } from '@/components/manage/StatCard'
import type { PlaceKind } from '@/lib/zonasi/types'

export const dynamic = 'force-dynamic'

const PLACE_KINDS: PlaceKind[] = ['distributor', 'processor', 'retail', 'unknown']
const nf = new Intl.NumberFormat('id-ID')

type Params = { q?: string; prov?: string; kind?: string; tag?: string; kelayakan?: string; page?: string }

export default async function PlacesPage({
  searchParams,
}: {
  searchParams: Promise<Params>
}) {
  const sp = await searchParams
  const db = getDb()
  const edits = readPlaceEdits(db)
  const matchByPlace = new Map(listMatches(db).map((m) => [m.placeId, m]))
  const rulings = latestVisitRulings(db)
  // The scorer's trade is half the prospect rule; without it this screen would
  // count prospects the map does not draw.
  const scores = listPlaceScores(db)
  const customers = listCustomers(db)
  const customerName = new Map(customers.map((c) => [c.id, c.name]))
  const customerIds = new Set(customers.map((c) => c.id))

  const provinces = allProvinces().map((p) => ({ code: p.code, name: p.name }))
  const provinceName = new Map(provinces.map((p) => [p.code, p.name]))

  const q = sp.q ?? ''
  const prov = sp.prov ?? ''
  const kind = sp.kind && (PLACE_KINDS as string[]).includes(sp.kind) ? sp.kind : ''
  const tag = sp.tag && (PLACE_TAGS as readonly string[]).includes(sp.tag) ? sp.tag : ''
  const kelayakan = sp.kelayakan && (VISIT_FILTERS as readonly string[]).includes(sp.kelayakan)
    ? sp.kelayakan
    : ''

  // Cards follow search, province and type; the tag is what a card click adds.
  const scoped = filterRows(listPlaces(db), { q, prov: prov || null })
    .filter((p) => !kind || p.kind === kind)
  const stateOf = (p: { placeId: string }) =>
    markerStateOf(matchByPlace.get(p.placeId), (id) => customerIds.has(id))
  const s = summarizePlaces(scoped, matchByPlace, customerIds, rulings, scores)
  const v = summarizeVisits(scoped, rulings, stateOf)
  const page = paginate(
    filterByVerdict(filterPlaces(scoped, tag, matchByPlace, customerIds, rulings, scores), kelayakan, rulings, stateOf),
    Number(sp.page ?? 1),
    PER_PAGE,
  )

  const href = (next: string) => {
    const params = new URLSearchParams()
    if (q) params.set('q', q)
    if (prov) params.set('prov', prov)
    if (kind) params.set('kind', kind)
    if (kelayakan) params.set('kelayakan', kelayakan)
    if (next && next !== tag) params.set('tag', next)
    const qs = params.toString()
    return qs ? `/manage/places?${qs}` : '/manage/places'
  }

  const visitHref = (next: string) => {
    const params = new URLSearchParams()
    if (q) params.set('q', q)
    if (prov) params.set('prov', prov)
    if (kind) params.set('kind', kind)
    if (tag) params.set('tag', tag)
    if (next && next !== kelayakan) params.set('kelayakan', next)
    const qs = params.toString()
    return qs ? `/manage/places?${qs}` : '/manage/places'
  }

  const pct = (n: number) => (s.total ? Math.round((n / s.total) * 100) : 0)
  const scope = [
    prov && (provinceName.get(prov) ?? prov),
    kind && { distributor: 'distributor', processor: 'prosesor', retail: 'toko', unknown: 'lainnya' }[kind],
    q && `“${q}”`,
  ].filter(Boolean)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Prospect"
        description="Data toko dan distributor dari Google Maps."
      />

      <section aria-label="Ringkasan toko dan distributor" className="space-y-2">
        {scope.length > 0 && (
          <p className="text-xs text-muted-foreground">Filter: {scope.join(', ')}</p>
        )}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-7">
          <StatCard
            label="Location Total"
            value={s.total}
            icon={Store}
            hint={`${nf.format(s.distributor)} distributor, ${nf.format(s.processor)} prosesor, ${nf.format(s.retail)} toko${s.unknown ? `, ${nf.format(s.unknown)} lainnya` : ''}`}
            href={href('')}
            active={tag === ''}
          />
          <StatCard
            label="Prospect"
            value={s.prospects}
            icon={Crosshair}
            tone="prospect"
            percent={pct(s.prospects)}
            // Says where the rest went. This card counts what the map draws,
            // so it skips trades MG does not sell to and shops ruled tidak
            // layak — without the hint the gap against Location Total looks
            // like a number that lost rows.
            hint={
              s.offTarget > 0
                ? `${pct(s.prospects)}% dari total · ${nf.format(s.offTarget)} di luar target`
                : `${pct(s.prospects)}% dari total`
            }
            href={href('prospek')}
            active={tag === 'prospek'}
          />
          <StatCard
            label="Prosesor"
            value={s.processors}
            icon={Factory}
            percent={pct(s.processors)}
            // On the map and worth visiting, but not a distributor opening, so
            // it is counted here rather than inside Prospect.
            hint={`${pct(s.processors)}% dari total`}
            href={href('prosesor')}
            active={tag === 'prosesor'}
          />
          <StatCard
            label="MGF Customer"
            value={s.customer}
            icon={UserCheck}
            tone="good"
            percent={pct(s.customer)}
            hint="Sudah dikonfirmasi"
            href={href('customer')}
            active={tag === 'customer'}
          />
          <StatCard
            label="Review Needed"
            value={s.suggested}
            icon={Sparkles}
            tone="warn"
            hint="Automatic suggestion"
            href={href('saran')}
            active={tag === 'saran'}
          />
          <StatCard
            label="No Confirmation"
            value={s.belum}
            icon={CircleHelp}
            hint="Including Review Needed"
            href={href('belum')}
            active={tag === 'belum'}
          />
          <StatCard
            label="Not a Customer"
            value={s.rejected}
            icon={UserX}
            hint="Ditandai manual"
            href={href('bukan')}
            active={tag === 'bukan'}
          />
          <StatCard
            label="Tidak Layak"
            value={v.tidakLayak}
            icon={EyeOff}
            hint="Disembunyikan dari peta"
            href={visitHref('tidak-layak')}
            active={kelayakan === 'tidak-layak'}
          />
        </div>
      </section>

      <PlaceTable
        rows={page.rows.map((p) => {
          const match = matchByPlace.get(p.placeId)
          return {
            placeId: p.placeId,
            name: p.name,
            address: p.address,
            city: p.city,
            // Google rarely fills city; the kabupaten the point falls in is the
            // same fact, already resolved for the map.
            areaName: p.city ?? (p.kabCode ? areaByCode(p.kabCode)?.name ?? null : null),
            provinceCode: p.provinceCode,
            kind: p.kind,
            rating: p.rating,
            ratingCount: p.ratingCount,
            phone: p.phone,
            lat: p.lat,
            lng: p.lng,
            edited: edits.has(p.placeId) && !edits.get(p.placeId)!.deleted,
            tag: match
              ? {
                  status: match.status,
                  // The same rule the cards and the map use, asked once here.
                  state: markerStateOf(match, (id) => customerIds.has(id)),
                  customerId: match.customerId,
                  customerName: match.customerId === null ? null : customerName.get(match.customerId) ?? null,
                  // Why the operator decided this, and when. Both are shown in
                  // the Alasan column; a machine link has neither.
                  reason: match.reason,
                  decidedAt: match.decidedAt,
                }
              : null,
            visit: rulings.get(p.placeId)
              ? {
                  verdict: rulings.get(p.placeId)!.verdict,
                  reason: rulings.get(p.placeId)!.reason,
                  decidedAt: rulings.get(p.placeId)!.decidedAt,
                }
              : null,
          }
        })}
        provinces={provinces}
        total={page.total}
        pageNum={page.page}
        pages={page.pages}
        perPage={PER_PAGE}
        query={q}
        prov={prov}
        kind={kind}
        tag={tag}
        kelayakan={kelayakan}
      />
    </div>
  )
}
