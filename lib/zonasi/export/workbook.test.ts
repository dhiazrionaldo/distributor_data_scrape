import { describe, it, expect } from 'vitest'
import ExcelJS from 'exceljs'
import { buildWorkbook, SHEET_NAME } from './workbook'
import { EXPORT_COLUMNS } from './rows'
import type { ExportRow } from './rows'

function row(over: Partial<ExportRow> = {}): ExportRow {
  return {
    nama: 'Toko Kaca Sumber',
    asal: 'Hasil Scraping',
    kode: null,
    provinsi: 'Jawa Barat',
    kabupaten: 'Kota Bandung',
    kecamatan: 'Panyileukan',
    alamat: 'Jl. Merdeka 1',
    telepon: '021-555',
    rating: 4.5,
    maps: 'https://www.google.com/maps/search/?api=1&query=-6.2%2C106.8',
    status: 'Prospek',
    alasan: null,
    ...over,
  }
}

async function read(rows: ExportRow[]): Promise<ExcelJS.Worksheet> {
  const wb = new ExcelJS.Workbook()
  // exceljs types `load` against its own global Buffer interface; it reads
  // the bytes at runtime.
  await wb.xlsx.load((await buildWorkbook(rows)) as unknown as ArrayBuffer)
  const sheet = wb.getWorksheet(SHEET_NAME)
  if (!sheet) throw new Error(`no sheet named ${SHEET_NAME}`)
  return sheet
}

describe('buildWorkbook', () => {
  it('heads the sheet with the export columns', async () => {
    const sheet = await read([row()])
    expect(sheet.getRow(1).values).toEqual([undefined, ...EXPORT_COLUMNS.map((c) => c.header)])
  })

  it('writes one row per record, in column order', async () => {
    const sheet = await read([row({ nama: 'Aneka Kaca' }), row({ nama: 'Zamrud Kaca' })])
    expect(sheet.rowCount).toBe(3)
    expect(sheet.getCell('A2').value).toBe('Aneka Kaca')
    expect(sheet.getCell('A3').value).toBe('Zamrud Kaca')
    expect(sheet.getCell('D2').value).toBe('Jawa Barat')
  })

  // The two columns the manage screen's Status and Alasan cells read as; a
  // sheet is where someone counts how many places were ruled out and why.
  it('writes the status and its reason as plain text, last', async () => {
    const sheet = await read([row({
      status: 'Prospek (bukan Customer)', alasan: 'Sudah tutup sejak 2025',
    })])
    expect(sheet.getCell('K2').value).toBe('Prospek (bukan Customer)')
    expect(sheet.getCell('L2').value).toBe('Sudah tutup sejak 2025')
  })

  it('leaves the Alasan cell empty when nobody wrote one', async () => {
    const sheet = await read([row({ alasan: null })])
    expect(sheet.getCell('L2').value).toBeNull()
  })

  it('keeps a rating a number, so Excel can sort it', async () => {
    const sheet = await read([row({ rating: 4.5 })])
    expect(sheet.getCell('I2').value).toBe(4.5)
  })

  it('leaves a missing value as an empty cell', async () => {
    const sheet = await read([row({ kode: null, telepon: null, rating: null })])
    expect(sheet.getCell('C2').value).toBeNull()
    expect(sheet.getCell('H2').value).toBeNull()
    expect(sheet.getCell('I2').value).toBeNull()
  })

  it('makes the Maps column clickable', async () => {
    const url = 'https://www.google.com/maps/search/?api=1&query=-6.2%2C106.8'
    const sheet = await read([row({ maps: url })])
    expect(sheet.getCell('J2').value).toMatchObject({ hyperlink: url, text: 'Buka di Maps' })
  })

  it('freezes the header and turns on the filter, so a long list stays usable', async () => {
    const sheet = await read([row()])
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 })
    expect(sheet.autoFilter).toBeTruthy()
  })

  it('writes a header-only sheet when there is nothing to export', async () => {
    const sheet = await read([])
    expect(sheet.rowCount).toBe(1)
  })
})
