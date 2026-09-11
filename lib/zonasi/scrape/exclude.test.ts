import { describe, it, expect } from 'vitest'
import { excludeReason } from './exclude'

describe('excludeReason — MKR and its group', () => {
  it.each([
    'PT Muliakeramik Indahraya',
    'PT Mulia Keramik Indahraya - Plant Cikarang',
    'Muliakeramik Indahraya Tbk',
    'PT Mulia Industrindo Tbk',
    // Same group, glass side. A Mulia plant shown as a tile prospect is the
    // error this list exists to prevent, whichever product it presses.
    'PT Muliaglass - Float Glass Division',
  ])('excludes our own site %s', (name) => {
    expect(excludeReason(name)).toBe('own')
  })
})

describe('excludeReason — rival tile producers', () => {
  it.each([
    'PT Arwana Citramulia Tbk',
    'PT Arwana Citramulia Tbk (Plant 5 Mojokerto)',
    'PT Satyaraya Keramindo (Roman Factory)',
    'PT Platinum Ceramics Industry',
    'PT Keramika Indonesia Assosiasi',
    'PT Jui Shin Indonesia',
  ])('excludes producer %s', (name) => {
    expect(excludeReason(name)).toBe('tile-producer')
  })
})

describe('excludeReason — brand mentions are NOT producers', () => {
  // These are shops that stock or fit the brand. Excluding them would delete
  // exactly the prospects the map exists to find.
  it.each([
    'Toko Keramik Roman',
    'Toko Roman Granit Jaya',
    'TB Sumber Jaya - Keramik Arwana Platinum Roman',
    'Depo Bangunan Keramik Granit',
    'Toko Bangunan Mulia Jaya',
    // "Mulia" is an ordinary Indonesian business word, not a claim on us.
    'UD Mulia Keramik Bangunan Sejahtera',
    'CV Sumber Mulia Granit',
    'Gudang Granit Asia Tile Murah',
    'Showroom Niro Granite Bandung',
    'Essenza Tile Gallery Semarang',
  ])('keeps %s', (name) => {
    expect(excludeReason(name)).toBeNull()
  })

  it('keeps the toko bangunan and installers that buy tile', () => {
    for (const name of [
      'Toko Bangunan Sumber Rejeki',
      'UD Karya Material Bangunan',
      'Jasa Pasang Keramik Bandung',
      'Distributor Keramik Surabaya',
      'CV Granit Indah Perkasa',
    ]) {
      expect(excludeReason(name)).toBeNull()
    }
  })

  it('is not fooled by punctuation or case', () => {
    expect(excludeReason('pt. muliakeramik indahraya')).toBe('own')
    expect(excludeReason('P.T. ARWANA CITRAMULIA TBK')).toBe('tile-producer')
  })

  it('returns null for an empty name', () => {
    expect(excludeReason('')).toBeNull()
  })
})
