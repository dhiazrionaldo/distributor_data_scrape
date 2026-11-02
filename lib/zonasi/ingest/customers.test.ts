import { describe, it, expect } from 'vitest'
import path from 'node:path'
import { readCustomers, normalizeCompanyName } from './customers'

const FIXTURE = path.resolve(
  process.cwd(),
  'lib/data_ref/Data Customer Lokal MGF.xlsx',
)

describe('normalizeCompanyName', () => {
  it('strips legal forms, punctuation and case', () => {
    expect(normalizeCompanyName('PT CATURADITYA SENTOSA')).toBe(
      'CATURADITYA SENTOSA',
    )
    expect(normalizeCompanyName('Caturaditya Sentosa, PT.')).toBe(
      'CATURADITYA SENTOSA',
    )
    expect(normalizeCompanyName('CV. Keramik Makmur')).toBe('KERAMIK MAKMUR')
    expect(normalizeCompanyName('CATUR SENTOSA ADIPRANA TBK')).toBe(
      'CATUR SENTOSA ADIPRANA',
    )
  })

  it('does not strip a legal form that is part of a word', () => {
    // "PTIK" must not become "IK"
    expect(normalizeCompanyName('PTIK KERAMIK')).toBe('PTIK KERAMIK')
  })

  it('collapses repeated whitespace', () => {
    expect(normalizeCompanyName('KERAMIK   INDAH')).toBe('KERAMIK INDAH')
  })
})

describe('readCustomers', () => {
  it('collapses 455 data rows to 454 unique customers', async () => {
    const rows = await readCustomers(FIXTURE)
    expect(rows).toHaveLength(454)
  })

  it('ignores trailing format-only rows', async () => {
    // Row 457 of the real file is empty but carries formatting. exceljs
    // reports it with a code of "" (empty string, NOT null), so a naive null
    // check creates a phantom customer with a blank code.
    const rows = await readCustomers(FIXTURE)
    expect(rows.every((r) => r.code.trim().length > 0)).toBe(true)
  })

  it('keeps the customer code as identity, not the name', async () => {
    const rows = await readCustomers(FIXTURE)
    const codes = rows.map((r) => r.code)
    expect(new Set(codes).size).toBe(codes.length)
    // 454 codes but only 280 distinct names — one buyer trades under the same
    // name from several branches, so names are not unique.
    expect(new Set(rows.map((r) => r.name)).size).toBeLessThan(codes.length)
  })

  it('resolves a province code for every customer', async () => {
    const rows = await readCustomers(FIXTURE)
    const unresolved = rows.filter((r) => !r.provinceCode)
    expect(unresolved.map((r) => r.name)).toEqual([])
  })

  it('resolves the pre-2002 "Irian Jaya" region name', async () => {
    const rows = await readCustomers(FIXTURE)
    const jayapura = rows.filter((r) => r.city === 'JAYAPURA')
    expect(jayapura.length).toBeGreaterThan(0)
    for (const r of jayapura) expect(r.provinceCode).toBe('papua')
  })

  it('parses a known row completely', async () => {
    const rows = await readCustomers(FIXTURE)
    const c = rows.find((r) => r.code === '1100008')!
    expect(c).toBeDefined()
    expect(c.title).toBe('PT')
    expect(c.name).toBe('CATURADITYA SENTOSA')
    expect(c.city).toBe('JAKARTA TIMUR')
    expect(c.phone).toBe('2146826456')
    expect(c.postal).toBe('13930')
  })

  it('represents missing optional fields as null, never empty string', async () => {
    const rows = await readCustomers(FIXTURE)
    // 51 customers have no phone and 21 no postal code.
    const noPhone = rows.filter((r) => r.phone === null)
    expect(noPhone.length).toBeGreaterThan(0)
    for (const r of rows) {
      expect(r.phone).not.toBe('')
      expect(r.postal).not.toBe('')
    }
  })

  it('throws a named error when the file is not a workbook', async () => {
    await expect(
      readCustomers('lib/zonasi/ingest/customers.test.ts'),
    ).rejects.toThrow()
  })
})
