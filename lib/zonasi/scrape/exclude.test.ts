import { describe, it, expect } from 'vitest'
import { excludeReason } from './exclude'

describe('excludeReason — MGF and its group', () => {
  it.each([
    'PT Muliaglass - Float Glass Division',
    'PT Muliaglass Float Div. 3',
    'PT Mulia Glass Safety Glass',
    'Muliaglass Container Div',
    'PT Mulia Industrindo Tbk',
    'PT Muliakeramik Indahraya',
    'Saint-Gobain Mulia Synergy',
  ])('excludes our own site %s', (name) => {
    expect(excludeReason(name)).toBe('own')
  })
})

describe('excludeReason — rival float-glass producers', () => {
  it.each([
    'PT Asahimas Flat Glass Tbk (Cikampek Factory)',
    'PT Asahimas Flat Glass Tbk (Head Office)',
    'PT. Asahimas Flat Glass, Tbk. - Sidoarjo Factory',
    'PT. Xinyi Glass Indonesia',
  ])('excludes producer %s', (name) => {
    expect(excludeReason(name)).toBe('float-producer')
  })
})

describe('excludeReason — brand mentions are NOT producers', () => {
  // These are shops that stock or fit the brand. Excluding them would delete
  // exactly the prospects the map exists to find. The Asahimas ones are real
  // places from the scrape.
  it.each([
    'Toko Kaca Asahimas',
    'Distributor kaca murah asahimas',
    'Toko KACA PELITA MANDIRI MAMASA (ASAHIMAS)',
    'DNA Alumunium & Kaca MULIA/ASAHIMAS glass furniture',
    'Mulia Jaya Aluminium',
    'Toko Mulia Kaca',
    'Toko Mulia Glass Cikarang',
    'CV Sumber Mulia Glass',
  ])('keeps %s', (name) => {
    expect(excludeReason(name)).toBeNull()
  })

  it('keeps the tempered and laminated processors that buy float glass', () => {
    for (const name of [
      'Kaca Tempered Jakarta',
      'PT. Intan Safety Glass',
      'GDMI GLASS - Processor Kaca',
      'Himalaya Abadi Cikarang Factory',
      'PT Tamindo Lamiglass',
    ]) {
      expect(excludeReason(name)).toBeNull()
    }
  })

  it('is not fooled by punctuation or case', () => {
    expect(excludeReason('pt muliaglass float div 3')).toBe('own')
    expect(excludeReason('P.T. ASAHIMAS FLAT GLASS TBK')).toBe('float-producer')
  })

  it('returns null for an empty name', () => {
    expect(excludeReason('')).toBeNull()
  })
})
