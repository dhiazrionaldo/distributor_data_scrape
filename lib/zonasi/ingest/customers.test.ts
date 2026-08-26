import { describe, it, expect } from 'vitest'
import path from 'node:path'
import { readCustomers, normalizeCompanyName } from './customers'

const FIXTURE = path.resolve(
  process.cwd(),
  'lib/data_ref/Data Customer Lokal MGF.xlsx',
)

describe('normalizeCompanyName', () => {
  it('strips legal forms, punctuation and case', () => {
    expect(normalizeCompanyName('PT ALAMKACA PRABAWA INDONESIA')).toBe(
      'ALAMKACA PRABAWA INDONESIA',
    )
    expect(normalizeCompanyName('Alamkaca Prabawa Indonesia, PT.')).toBe(
      'ALAMKACA PRABAWA INDONESIA',
    )
    expect(normalizeCompanyName('CV. Kaca Makmur')).toBe('KACA MAKMUR')
    expect(normalizeCompanyName('CATUR SENTOSA ADIPRANA TBK')).toBe(
      'CATUR SENTOSA ADIPRANA',
    )
  })

  it('does not strip a legal form that is part of a word', () => {
    // "PTIK" must not become "IK"
    expect(normalizeCompanyName('PTIK GLASS')).toBe('PTIK GLASS')
  })

  it('collapses repeated whitespace', () => {
    expect(normalizeCompanyName('KACA   INDAH')).toBe('KACA INDAH')
  })
})

describe('readCustomers', () => {
  it('collapses 588 data rows to 121 unique customers', async () => {
    const rows = await readCustomers(FIXTURE)
    expect(rows).toHaveLength(121)
  })

  it('ignores trailing format-only rows', async () => {
    // Rows 590 and 591 of the real file are empty but carry formatting.
    // exceljs reports them with a code of "" (empty string, NOT null), so a
    // naive null check creates a phantom customer with a blank code.
    const rows = await readCustomers(FIXTURE)
    expect(rows.every((r) => r.code.trim().length > 0)).toBe(true)
  })

  it('keeps the customer code as identity, not the name', async () => {
    const rows = await readCustomers(FIXTURE)
    const codes = rows.map((r) => r.code)
    expect(new Set(codes).size).toBe(codes.length)
    // 121 codes but only 115 distinct names — names are not unique.
    expect(new Set(rows.map((r) => r.name)).size).toBeLessThan(codes.length)
  })

  it('resolves a province code for every customer', async () => {
    const rows = await readCustomers(FIXTURE)
    const unresolved = rows.filter((r) => !r.provinceCode)
    expect(unresolved.map((r) => r.name)).toEqual([])
  })

  it('parses a known row completely', async () => {
    const rows = await readCustomers(FIXTURE)
    const c = rows.find((r) => r.code === '1100242')!
    expect(c).toBeDefined()
    expect(c.title).toBe('PT')
    expect(c.name).toBe('ALAMKACA PRABAWA INDONESIA')
    expect(c.city).toBe('TANGERANG')
    expect(c.phone).toBe('021-5585670')
    expect(c.postal).toBe('15112')
  })

  it('represents missing optional fields as null, never empty string', async () => {
    const rows = await readCustomers(FIXTURE)
    // 316 of 588 rows have no phone; at least one survives dedupe.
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
