import { describe, it, expect } from 'vitest'
import { originOf, isManual, ORIGIN_LABEL, MANUAL_PREFIX, VISIT_PREFIX } from './origin'

describe('originOf', () => {
  it('reads a numeric SAP code as ERP', () => {
    expect(originOf('1101319')).toBe('erp')
    expect(originOf('1100001')).toBe('erp')
  })

  it('reads an MT code as a marketing visit', () => {
    expect(originOf('MT250001')).toBe('visit')
    expect(originOf('MT260129')).toBe('visit')
  })

  it('reads an M- code as manual', () => {
    expect(originOf('M-1')).toBe('manual')
    expect(originOf('M-42')).toBe('manual')
  })

  it('reads a missing code as scrape', () => {
    expect(originOf(null)).toBe('scrape')
    expect(originOf(undefined)).toBe('scrape')
    expect(originOf('')).toBe('scrape')
  })

  // MT and M- differ by one character. Getting this wrong would make every
  // imported visit row hard-deletable, which is what isManual gates.
  it('does not confuse MT with M-', () => {
    expect(originOf('MT250001')).not.toBe('manual')
    expect(originOf('M-1')).not.toBe('visit')
  })
})

describe('isManual', () => {
  it('is true only for the M- prefix', () => {
    expect(isManual('M-1')).toBe(true)
    expect(isManual('1101319')).toBe(false)
  })

  // The visit import stakes its no-resurrection guarantee on this: a row that
  // isManual() matches gets hard-deleted and the next import brings it back.
  it('is false for an MT visit code', () => {
    expect(isManual('MT250001')).toBe(false)
  })
})

describe('ORIGIN_LABEL', () => {
  it('has Indonesian copy for every origin', () => {
    expect(ORIGIN_LABEL.erp).toBe('ERP (SAP)')
    expect(ORIGIN_LABEL.visit).toBe('Kunjungan Marketing')
    expect(ORIGIN_LABEL.manual).toBe('Manual')
    expect(ORIGIN_LABEL.scrape).toBe('Hasil Scraping')
  })
})

describe('prefixes', () => {
  it('exports the prefixes it tests against', () => {
    expect(MANUAL_PREFIX).toBe('M-')
    expect(VISIT_PREFIX).toBe('MT')
  })
})
