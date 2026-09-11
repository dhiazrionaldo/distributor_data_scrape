import { getDb } from '@/lib/zonasi/db/connection'
import { listCustomers } from '@/lib/zonasi/db/repository'
import { readCustomerEdits } from '@/lib/zonasi/db/overlay'
import { filterRows, paginate, PER_PAGE } from '@/lib/zonasi/manage/query'
import { allProvinces } from '@/lib/zonasi/provinces'
import { CustomerTable } from '@/components/manage/CustomerTable'

export const dynamic = 'force-dynamic'

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; prov?: string; page?: string }>
}) {
  const sp = await searchParams
  const db = getDb()
  const edits = readCustomerEdits(db)

  const all = listCustomers(db)
  const filtered = filterRows(all, { q: sp.q ?? '', prov: sp.prov ?? null })
  const page = paginate(filtered, Number(sp.page ?? 1), PER_PAGE)

  return (
    <CustomerTable
      rows={page.rows.map((c) => ({
        code: c.code, name: c.name, city: c.city,
        provinceCode: c.provinceCode, phone: c.phone,
        geocodeStatus: c.geocodeStatus, lat: c.lat, lng: c.lng,
        title: c.title, addr1: c.addr1, addr2: c.addr2, addr3: c.addr3,
        postal: c.postal,
        edited: edits.has(c.code),
      }))}
      provinces={allProvinces().map((p) => ({ code: p.code, name: p.name }))}
      total={page.total}
      pageNum={page.page}
      pages={page.pages}
      query={sp.q ?? ''}
      prov={sp.prov ?? ''}
    />
  )
}
