import { describe, it, expect } from 'vitest'
import { csvField } from './csv'

describe('csvField', () => {
  it('doubles an embedded double quote instead of backslash-escaping it', () => {
    // JSON.stringify writes \" here, which no spreadsheet parses — and the
    // dedupe report is the file the runbook tells operators to read before
    // --apply, so a shop name with a quote in it must not corrupt the row.
    expect(csvField('TOKO "SINAR" KACA')).toBe('"TOKO ""SINAR"" KACA"')
  })

  it('quotes an embedded comma', () => {
    expect(csvField('Jl. Raya 9, Periuk')).toBe('"Jl. Raya 9, Periuk"')
  })

  it('quotes an embedded newline', () => {
    expect(csvField('Jl. Raya 9\nPeriuk')).toBe('"Jl. Raya 9\nPeriuk"')
  })

  it('still quotes a plain value, so every column is uniform', () => {
    expect(csvField('YAYAN GLASS')).toBe('"YAYAN GLASS"')
  })
})
