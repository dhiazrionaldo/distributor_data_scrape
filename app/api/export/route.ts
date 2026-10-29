import { getDb } from '@/lib/zonasi/db/connection'
import { buildZonesPayload } from '@/lib/zonasi/query/zones'
import { selectExportMarkers, toExportRow } from '@/lib/zonasi/export/rows'
import { buildWorkbook } from '@/lib/zonasi/export/workbook'
import type { Origin } from '@/lib/zonasi/origin'

export const dynamic = 'force-dynamic'

const ORIGINS: Origin[] = ['erp', 'visit', 'manual', 'scrape']

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

function isStringList(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string')
}

/**
 * POST because the province list is long enough to strain a query string.
 *
 * The rows are rebuilt from the database rather than read from the request,
 * so the file is current even if the tab has been open since this morning,
 * and the body stays a few hundred bytes.
 */
export async function POST(req: Request): Promise<Response> {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return Response.json({ error: 'body bukan JSON' }, { status: 400 })
  }

  const { provinces, origins } = (body ?? {}) as Record<string, unknown>
  if (!isStringList(provinces) || !isStringList(origins)) {
    return Response.json(
      { error: 'provinces dan origins harus berupa daftar teks' },
      { status: 400 },
    )
  }
  const unknown = origins.filter((o) => !(ORIGINS as string[]).includes(o))
  if (unknown.length > 0) {
    return Response.json({ error: `asal data tidak dikenal: ${unknown.join(', ')}` }, { status: 400 })
  }

  const { markers } = buildZonesPayload(getDb())
  const rows = selectExportMarkers(markers, {
    provinces,
    origins: origins as Origin[],
  }).map(toExportRow)

  const bytes = await buildWorkbook(rows)
  const today = new Date().toISOString().slice(0, 10)
  return new Response(bytes, {
    headers: {
      'content-type': XLSX,
      'content-disposition': `attachment; filename="zonasi-${today}.xlsx"`,
    },
  })
}
