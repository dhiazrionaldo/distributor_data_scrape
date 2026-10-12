import { describe, it, expect } from 'vitest'
import { glassRelevance } from './relevance'

// Every name below is a real place from the scrape unless noted.

describe('glassRelevance — glass buyers are kept', () => {
  it.each([
    'DISTRIBUTOR KACA TEMPERED GLASS',
    'Gudang Kaca Jati Baru',
    'CV. Prisma Fortune Niaga (Agen Kaca)',
    'Kaca Bevel Makassar',
    'Raja Kaca Patri',
    'UD. NUSANTARA (Kaca & Alumunium)',
    'KUSEN JENDELA ALUMINIUM & KACA CIKARANG BEKASI',
    'PT. ARISTAR KENCANA GLASSINDO',
    'Toko Kaca Mutu Mandiri Cab. Kemayoran',
    'GDMI GLASS - Processor Kaca',
    'PT. Intan Safety Glass',
  ])('keeps %s', (name) => {
    expect(glassRelevance(name, ['establishment'])).toMatchObject({ verdict: 'keep', reason: 'glass' })
  })

  it.each([
    'PT. Alamkaca Prabawa Indonesia',
    'PT Indoglas Jaya',
    'Cahaya gravier',
    'Toko Kaca Grafir & aluminium',
  ])('reads glass in a closed-up name or an engraving word: %s', (name) => {
    expect(glassRelevance(name, [])).toMatchObject({ verdict: 'keep', reason: 'glass' })
  })

  it('keeps shops that stock a rival brand — they are prospects', () => {
    expect(glassRelevance('Toko Kaca Asahimas', []).verdict).toBe('keep')
    expect(glassRelevance('Distributor kaca murah asahimas', []).verdict).toBe('keep')
  })

  it('keeps a glass-and-tile shop, which still buys glass', () => {
    expect(glassRelevance('Toko Kaca & Keramik Sejahtera', []).verdict).toBe('keep') // invented
  })

  it('keeps a glazier that also fits window film', () => {
    expect(glassRelevance('Toko Kaca Aluminium & Kaca Film Jaya', []).verdict).toBe('keep') // invented
    expect(glassRelevance('Laiwoi Aluminium Glasses', []).verdict).toBe('keep')
  })
})

describe('glassRelevance — our own sites and rival producers are dropped', () => {
  it('drops our own group', () => {
    expect(glassRelevance('PT Muliaglass - Float Glass Division', [])).toMatchObject({ verdict: 'drop', reason: 'own' })
  })

  it('drops a float-glass producer', () => {
    expect(glassRelevance('PT Asahimas Flat Glass Tbk (Head Office)', [])).toMatchObject({ verdict: 'drop', reason: 'float-producer' })
  })
})

describe('glassRelevance — "kaca" and "glass" that are not flat glass', () => {
  it.each([
    ['Rumah kaca mata', 'eyewear'],
    ['Optik Melawai - Kacamata & Softlens - Gatot Subroto Denpasar', 'eyewear'],
    ['Toko Kacamata AI.GLASSES.ID (SUNGAILIAT)', 'eyewear'],
    ['Reza spesialis kaca film gedung cikarang', 'window film'],
    ['Master Kacafilm', 'window film'],
    ['Pabrik Kacamata', 'eyewear'],
    ['STICKER BALI | KACA FILM | STICKER SANDBLAST', 'window film'],
    ['Mega Botol kaca', 'bottles and tableware'],
    ['Produsen Kripik Kaca', 'food'],
  ])('drops %s', (name, detail) => {
    expect(glassRelevance(name, [])).toMatchObject({ verdict: 'drop', reason: 'not-flat-glass', detail })
  })

  it('does not read the wayang hero Gatotkaca as glass', () => {
    expect(glassRelevance('USER GATOT KACA', []).reason).not.toBe('glass')
  })

  it('does not trip on words that merely contain a short keyword', () => {
    // LAMPUNG contains LAMPU, FAJAR contains JAR.
    expect(glassRelevance('Toko Kaca Sinar Lampung', []).verdict).toBe('keep') // invented
    expect(glassRelevance('Fajar Kaca', []).verdict).toBe('keep') // invented
  })

  it('sends auto glass to review — a windshield fitter may still buy safety glass', () => {
    expect(glassRelevance('KACA MOBIL VISTA GLASS', [])).toMatchObject({ verdict: 'review', reason: 'auto-glass' })
  })
})

describe('glassRelevance — places with no glass in them', () => {
  it.each([
    'Toko Indah Keramik',
    'KERAMIK & GRANIT IKAD PADANG',
    'PT. Kien Cai Indonesia Kendari (Atena & Harmony Ceramic Tile)',
  ])('drops the tile business %s', (name) => {
    expect(glassRelevance(name, ['building_materials_store'])).toMatchObject({ verdict: 'drop', reason: 'ceramic' })
  })

  it.each([
    ['MR.DIY Palopo', ['home_improvement_store', 'hardware_store']],
    ['TOKO SEPATU SAFETY AA\'WIDY', ['shoe_store', 'store']],
    ['Alat Safety Murah Palembang', ['supplier', 'manufacturer']],
    ['Tarakan Indah Mebel', ['point_of_interest']],
    ['Liberty Store Sipin', ['shopping_mall']],
    ['Mr D.I.Y.', ['home_improvement_store']],
    ['Kawasan Industri JIIPE Gresik', ['corporate_office']],
  ])('drops the unrelated %s', (name, types) => {
    expect(glassRelevance(name, types)).toMatchObject({ verdict: 'drop', reason: 'unrelated' })
  })

  it('does not read KACANG (peanuts) as glass', () => {
    expect(glassRelevance('Toko Kacang Garuda', ['store']).reason).not.toBe('glass') // invented
  })

  it('sends an aluminium workshop to review — most of them glaze their frames', () => {
    expect(glassRelevance('Toko Berkah Aluminium', [])).toMatchObject({ verdict: 'review', reason: 'aluminium' })
  })

  it('sends a bare name to review, not to the bin — silence is not evidence', () => {
    // Found by a glass query; the name simply does not say what it sells.
    expect(glassRelevance('PT. Visi Prima Artha', ['manufacturer'])).toMatchObject({ verdict: 'review', reason: 'no-product-in-name' })
    expect(glassRelevance('Bintang Terang', ['supplier', 'store'])).toMatchObject({ verdict: 'review', reason: 'no-product-in-name' })
    expect(glassRelevance('ALVARINDO DJAJA MAKMUR', ['store'])).toMatchObject({ verdict: 'review', reason: 'no-product-in-name' })
  })
})
