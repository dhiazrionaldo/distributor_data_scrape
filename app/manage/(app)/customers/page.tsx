import Link from 'next/link'
import { CircleAlert, MapPin, MapPinOff, PencilLine, Users } from 'lucide-react'
import { getDb } from '@/lib/zonasi/db/connection'
import { listCustomerMerges, listCustomers } from '@/lib/zonasi/db/repository'
import { readCustomerEdits } from '@/lib/zonasi/db/overlay'
import { filterRows, paginate, PER_PAGE } from '@/lib/zonasi/manage/query'
import { isManual } from '@/lib/zonasi/manage/records'
import { originOf } from '@/lib/zonasi/origin'
import {
  CUSTOMER_VIEWS, filterCustomers, locationOf, summarizeCustomers, type CustomerView,
} from '@/lib/zonasi/manage/summary'
import { areaByCode } from '@/lib/zonasi/geo/areas'
import { customerAddress } from '@/lib/zonasi/match/duplicates'
import { allProvinces } from '@/lib/zonasi/provinces'
import { CustomerTable } from '@/components/manage/CustomerTable'
import { MergeQueue } from '@/components/manage/MergeQueue'
import { PageHeader } from '@/components/manage/PageHeader'
import { StatCard } from '@/components/manage/StatCard'

export const dynamic = 'force-dynamic'

const nf = new Intl.NumberFormat('id-ID')

type Params = { q?: string; prov?: string; view?: string; page?: string }

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Params>
}) {
  const sp = await searchParams
  const db = getDb()
  const edits = readCustomerEdits(db)
  // A tombstoned row carries an edit too, but it is already gone from the
  // list — only live corrections count as "edited".
  const edited = new Set([...edits].filter(([, e]) => !e.deleted).map(([code]) => code))

  const provinces = allProvinces().map((p) => ({ code: p.code, name: p.name }))
  const provinceName = new Map(provinces.map((p) => [p.code, p.name]))

  const q = sp.q ?? ''
  const prov = sp.prov ?? ''
  const view: CustomerView = (CUSTOMER_VIEWS as readonly string[]).includes(sp.view ?? '')
    ? (sp.view as CustomerView)
    : 'all'

  // The cards describe what search and province select; the view is what a
  // card click adds on top, so clicking one never zeroes the others.
  const allCustomers = listCustomers(db)
  const scoped = filterRows(allCustomers, { q, prov: prov || null })
  const s = summarizeCustomers(scoped, edited)
  const page = paginate(filterCustomers(scoped, view, edited), Number(sp.page ?? 1), PER_PAGE)

  const href = (next: CustomerView) => {
    const params = new URLSearchParams()
    if (q) params.set('q', q)
    if (prov) params.set('prov', prov)
    if (next !== 'all' && next !== view) params.set('view', next)
    const qs = params.toString()
    return qs ? `/manage/customers?${qs}` : '/manage/customers'
  }

  // Built from every customer, not `scoped`: a queued pair must not vanish
  // because the operator typed a search term or picked a province for the
  // table below.
  const byCode = new Map(allCustomers.map((c) => [c.code, c]))
  const kecNameOf = (code: string | null) =>
    code === null ? null : areaByCode(code)?.name ?? null
  const side = (c: (typeof allCustomers)[number]) => ({
    code: c.code, name: c.name, address: customerAddress(c), kecName: kecNameOf(c.kecCode),
  })
  const mergeItems = listCustomerMerges(db, 'pending').flatMap((m) => {
    const winner = byCode.get(m.winnerCode)
    const loser = byCode.get(m.loserCode)
    // A pair whose rows are gone is stale: the dedupe pass ran before an edit
    // deleted one of them. Drop it rather than render half a decision.
    if (!winner || !loser) return []
    return [{
      id: m.id, nameScore: m.nameScore, addressScore: m.addressScore, metres: m.metres,
      winner: side(winner), loser: side(loser),
    }]
  })

  const onMapPct = s.total ? Math.round((s.onMap / s.total) * 100) : 0
  const check = s.approximate + s.city
  const scope = prov ? provinceName.get(prov) ?? prov : null

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customer"
        description="Data Customer dari ERP."
      />

      <section aria-label="Ringkasan Customer" className="space-y-2">
        {(scope || q) && (
          <p className="text-xs text-muted-foreground">
            Filter: {[scope, q && `“${q}”`].filter(Boolean).join(', ')}
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label="Customers Total"
            value={s.total}
            icon={Users}
            hint={`${nf.format(s.provinces)} provinsi`}
            href={href('all')}
            active={view === 'all'}
          />
          <StatCard
            label="On Maps"
            value={s.onMap}
            icon={MapPin}
            tone="good"
            percent={onMapPct}
            hint={`${onMapPct}% dari total`}
          />
          <StatCard
            label="Review Needed"
            value={check}
            icon={CircleAlert}
            tone="warn"
            hint="Belum sesuai alamat"
            href={href('check')}
            active={view === 'check'}
          />
          <StatCard
            label="Unknown Location"
            value={s.missing}
            icon={MapPinOff}
            tone="bad"
            hint="Tidak tampil di peta"
            href={href('missing')}
            active={view === 'missing'}
          />
        </div>
        {(s.edited > 0 || s.manual > 0) && (
          <Link
            href={href('changed')}
            scroll={false}
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            aria-current={view === 'changed' ? 'true' : undefined}
          >
            <PencilLine className="size-3.5" aria-hidden />
            {nf.format(s.edited)} diedit, {nf.format(s.manual)} ditambah manual.{' '}
            <span className="font-medium text-primary underline-offset-2 hover:underline">
              {view === 'changed' ? 'Tampilkan semua' : 'Lihat'}
            </span>
          </Link>
        )}
      </section>

      <MergeQueue items={mergeItems} />

      <CustomerTable
        rows={page.rows.map((c) => ({
          code: c.code, name: c.name, title: c.title,
          addr1: c.addr1, addr2: c.addr2, addr3: c.addr3,
          city: c.city, provinceCode: c.provinceCode, postal: c.postal, phone: c.phone,
          lat: c.lat, lng: c.lng,
          manual: isManual(c.code),
          origin: originOf(c.code),
          edited: edited.has(c.code),
          location: locationOf(c),
        }))}
        provinces={provinces}
        total={page.total}
        pageNum={page.page}
        pages={page.pages}
        perPage={PER_PAGE}
        query={q}
        prov={prov}
        view={view}
      />
    </div>
  )
}
