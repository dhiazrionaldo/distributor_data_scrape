/**
 * The .xlsx itself.
 *
 * Server-only: exceljs is listed in `serverExternalPackages`, so importing it
 * from a client component would fail the build. The dialog imports ./rows,
 * never this file.
 */
import ExcelJS from 'exceljs'
import { EXPORT_COLUMNS, type ExportRow } from './rows'

export const SHEET_NAME = 'Data'

export async function buildWorkbook(rows: readonly ExportRow[]): Promise<Uint8Array<ArrayBuffer>> {
  const wb = new ExcelJS.Workbook()
  const sheet = wb.addWorksheet(SHEET_NAME, {
    // The header has to stay put: these lists run to thousands of rows.
    views: [{ state: 'frozen', ySplit: 1 }],
  })

  sheet.columns = EXPORT_COLUMNS.map((c) => ({ key: c.key, width: c.width }))

  const header = sheet.getRow(1)
  header.values = EXPORT_COLUMNS.map((c) => c.header)
  header.font = { bold: true }

  for (const row of rows) {
    sheet.addRow({
      ...row,
      // A bare URL fills the column and reads as noise. The label is the link.
      maps: { text: 'Buka di Maps', hyperlink: row.maps },
    })
  }

  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: EXPORT_COLUMNS.length },
  }

  // exceljs declares a global `interface Buffer extends ArrayBuffer`, which
  // collides with Node's. Returning bytes keeps that name out of our types,
  // and a Uint8Array is a BodyInit the route can hand straight to Response.
  const out: unknown = await wb.xlsx.writeBuffer()
  const written = out instanceof Uint8Array ? out : new Uint8Array(out as ArrayBuffer)
  // Copied onto an ArrayBuffer of its own: in Node exceljs hands back a
  // Buffer, which is a view into a shared pool and not a body Response takes.
  const bytes = new Uint8Array(written.byteLength)
  bytes.set(written)
  return bytes
}
