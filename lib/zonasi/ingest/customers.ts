import ExcelJS from 'exceljs'
import { allAreas } from '@/lib/zonasi/geo/areas'
import { buildKabIndex, provinceOf } from './kota'
import type { ProvinceCode } from '@/lib/zonasi/types'

/**
 * Built once from the shipped boundaries, so an ERP row naming a town rather
 * than a province still resolves. No network, no database.
 */
const KAB_INDEX = buildKabIndex(allAreas())

export interface RawCustomer {
  code: string
  title: string | null
  name: string
  nameNorm: string
  addr1: string | null
  addr2: string | null
  addr3: string | null
  city: string
  provinceCode: ProvinceCode
  postal: string | null
  phone: string | null
}

const EXPECTED_COLUMNS = [
  'Customer',
  'Title',
  'Nama Customer',
  'Street/House Number',
  'Street4',
  'Street5',
  'Kota',
  'Region Name',
  'Kode Pos',
  'Telepon',
] as const

/** Legal forms stripped before comparing company names. */
const LEGAL_FORMS = ['PT', 'CV', 'TBK', 'PERSERO', 'UD', 'PD', 'FA']

export function normalizeCompanyName(raw: string): string {
  const upper = String(raw)
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  // Only whole tokens are stripped, so "PTIK" survives intact.
  const kept = upper.split(' ').filter((tok) => !LEGAL_FORMS.includes(tok))
  return kept.join(' ').trim()
}

/** exceljs yields '', null, undefined and rich-text objects. Flatten them. */
function cell(v: unknown): string | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'object' && v !== null && 'richText' in v) {
    const rt = (v as { richText: { text: string }[] }).richText
    const joined = rt.map((r) => r.text).join('').trim()
    return joined.length ? joined : null
  }
  const s = String(v).trim()
  return s.length ? s : null
}

export async function readCustomers(filePath: string): Promise<RawCustomer[]> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(filePath)

  const ws = wb.getWorksheet('Data')
  if (!ws) throw new Error(`worksheet "Data" not found in ${filePath}`)

  const header = ws.getRow(1).values as unknown[]
  const headings = header.slice(1).map((v) => String(v ?? '').trim())
  for (const expected of EXPECTED_COLUMNS) {
    if (!headings.includes(expected)) {
      throw new Error(`missing expected column "${expected}" in ${filePath}`)
    }
  }
  const idx = (name: string) => headings.indexOf(name)

  const byCode = new Map<string, RawCustomer>()

  for (let r = 2; r <= ws.rowCount; r++) {
    const values = (ws.getRow(r).values as unknown[]).slice(1)

    const code = cell(values[idx('Customer')])
    const name = cell(values[idx('Nama Customer')])
    const city = cell(values[idx('Kota')])
    const region = cell(values[idx('Region Name')])

    // Trailing rows 590-591 carry formatting but no data; exceljs returns ''
    // for their cells, which `cell()` has already turned into null.
    if (!code || !name || !city || !region) continue
    if (byCode.has(code)) continue

    const provinceCode = provinceOf(KAB_INDEX, region, city)
    if (!provinceCode) {
      throw new Error(
        `row ${r}: cannot resolve province from region "${region}" or city "${city}"`,
      )
    }

    byCode.set(code, {
      code,
      title: cell(values[idx('Title')]),
      name,
      nameNorm: normalizeCompanyName(name),
      addr1: cell(values[idx('Street/House Number')]),
      addr2: cell(values[idx('Street4')]),
      addr3: cell(values[idx('Street5')]),
      city,
      provinceCode,
      postal: cell(values[idx('Kode Pos')]),
      phone: cell(values[idx('Telepon')]),
    })
  }

  return [...byCode.values()]
}
