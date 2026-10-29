import { describe, it, expect, vi } from 'vitest'
import ExcelJS from 'exceljs'
import type { Marker, ZonesPayload } from '@/lib/zonasi/query/summarize'

function marker(over: Partial<Marker>): Marker {
  return {
    id: 'p1', kind: 'prospect', name: 'Toko Kaca', lat: -6.2, lng: 106.8,
    provinceCode: 'jawa-barat', kabCode: null, kecCode: null, located: 'exact',
    city: null, source: 'place', origin: 'scrape', state: 'prospect-none',
    matchMetres: null, placeId: null, customerId: null, customerCode: null,
    placeKind: null, address: null, phone: null, website: null, rating: null,
    ratingCount: null, rawTypes: [], approximate: false, needsReview: false,
    ...over,
  } as Marker
}

const markers = [
  marker({ id: 'a', name: 'Jabar ERP', provinceCode: 'jawa-barat', origin: 'erp' }),
  marker({ id: 'b', name: 'Jabar Prospek', provinceCode: 'jawa-barat', origin: 'scrape' }),
  marker({ id: 'c', name: 'Bali ERP', provinceCode: 'bali', origin: 'erp' }),
]

vi.mock('@/lib/zonasi/db/connection', () => ({ getDb: () => ({}) }))
vi.mock('@/lib/zonasi/query/zones', () => ({
  buildZonesPayload: (): ZonesPayload => ({ markers } as unknown as ZonesPayload),
}))

async function post(body: unknown): Promise<Response> {
  const { POST } = await import('./route')
  return POST(new Request('http://localhost/api/export', {
    method: 'POST',
    body: JSON.stringify(body),
  }))
}

/** Company names in the returned sheet, top to bottom. */
async function names(res: Response): Promise<string[]> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await res.arrayBuffer())
  const sheet = wb.worksheets[0]
  const out: string[] = []
  sheet.eachRow((row, i) => { if (i > 1) out.push(String(row.getCell(1).value)) })
  return out
}

describe('POST /api/export', () => {
  it('returns only the provinces and origins that were asked for', async () => {
    const res = await post({ provinces: ['jawa-barat'], origins: ['erp'] })
    expect(res.status).toBe(200)
    expect(await names(res)).toEqual(['Jabar ERP'])
  })

  it('takes several provinces at once', async () => {
    const res = await post({ provinces: ['jawa-barat', 'bali'], origins: ['erp', 'scrape'] })
    expect((await names(res)).sort()).toEqual(['Bali ERP', 'Jabar ERP', 'Jabar Prospek'])
  })

  it('answers with a spreadsheet the browser will download', async () => {
    const res = await post({ provinces: ['bali'], origins: ['erp'] })
    expect(res.headers.get('content-type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    const today = new Date().toISOString().slice(0, 10)
    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename="zonasi-${today}.xlsx"`,
    )
  })

  it('rejects a body that is not two lists', async () => {
    expect((await post({ provinces: 'jawa-barat', origins: ['erp'] })).status).toBe(400)
    expect((await post({ origins: ['erp'] })).status).toBe(400)
  })

  it('rejects an origin it does not know', async () => {
    const res = await post({ provinces: ['bali'], origins: ['erp', 'tebakan'] })
    expect(res.status).toBe(400)
  })

  it('still answers with an empty sheet when nothing is selected', async () => {
    const res = await post({ provinces: [], origins: [] })
    expect(res.status).toBe(200)
    expect(await names(res)).toEqual([])
  })
})
