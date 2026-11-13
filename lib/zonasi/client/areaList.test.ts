import { describe, it, expect } from 'vitest'
import { buildAreaList, splitProspectsByTrade } from './areaList'
import type { Marker } from '../query/summarize'

const m = (id: string, kind: Marker['kind'], name: string) => ({ id, kind, name }) as Marker

describe('buildAreaList', () => {
  it('splits prospects from customers', () => {
    const out = buildAreaList([
      m('1', 'prospect', 'Kaca A'),
      m('2', 'customer', 'Customer B'),
      m('3', 'prospect', 'Kaca C'),
    ])
    expect(out.prospects.map((x) => x.id)).toEqual(['1', '3'])
    expect(out.customers.map((x) => x.id)).toEqual(['2'])
  })

  it('sorts each list by name, ignoring case and punctuation', () => {
    const out = buildAreaList([
      m('1', 'prospect', 'toko kaca Zamrud'),
      m('2', 'prospect', 'PT. Alamkaca'),
      m('3', 'prospect', 'Glassmart Bandung'),
    ])
    expect(out.prospects.map((x) => x.name)).toEqual([
      'PT. Alamkaca', 'Glassmart Bandung', 'toko kaca Zamrud',
    ])
  })

  it('does not let a legal-form prefix decide the order', () => {
    // Half the list starts with PT or CV; sorting on it would bury them together.
    const out = buildAreaList([
      m('1', 'prospect', 'CV Zaitun Kaca'),
      m('2', 'prospect', 'Berkah Kaca'),
    ])
    expect(out.prospects.map((x) => x.id)).toEqual(['2', '1'])
  })

  it('returns empty lists for no markers', () => {
    expect(buildAreaList([])).toEqual({ prospects: [], customers: [] })
  })

  it('does not reorder the array it was given', () => {
    const input = [m('1', 'prospect', 'Z'), m('2', 'prospect', 'A')]
    buildAreaList(input)
    expect(input.map((x) => x.id)).toEqual(['1', '2'])
  })
})

describe('buildAreaList, ordered by the AI judgement', () => {
  const p = (id: string, name: string, visitScore: number | null) => ({
    id,
    kind: 'prospect',
    name,
    score: visitScore === null ? null : {
      businessType: 'retail' as const,
      typeConfidence: 80,
      visitScore,
      reason: 'alasan',
      scoredAt: '2026-10-26T00:00:00.000Z',
    },
  }) as Marker

  it('puts the worthiest visit first, whatever its name', () => {
    const out = buildAreaList([
      p('1', 'Aaa Kaca', 40),
      p('2', 'Zzz Kaca', 92),
      p('3', 'Mmm Kaca', 70),
    ])
    expect(out.prospects.map((x) => x.id)).toEqual(['2', '3', '1'])
  })

  // "Not judged yet" is not "judged and found worthless": a zero was measured,
  // a null was never looked at, so the null cannot outrank it.
  it('files an unjudged prospect below a judged zero', () => {
    const out = buildAreaList([
      p('1', 'Aaa Kaca', null),
      p('2', 'Zzz Kaca', 0),
    ])
    expect(out.prospects.map((x) => x.id)).toEqual(['2', '1'])
  })

  it('still ignores a legal-form prefix when two judgements tie', () => {
    const out = buildAreaList([
      p('1', 'PT Zaitun Kaca', 55),
      p('2', 'CV Berkah Kaca', 55),
    ])
    expect(out.prospects.map((x) => x.id)).toEqual(['2', '1'])
  })

  it('sorts unjudged prospects among themselves by name', () => {
    const out = buildAreaList([
      p('1', 'Zzz Kaca', null),
      p('2', 'Aaa Kaca', null),
    ])
    expect(out.prospects.map((x) => x.id)).toEqual(['2', '1'])
  })

  // Customers carry no score by construction (query/zones.ts sends null for a
  // place that became a customer), so their tab must keep reading A-Z.
  it('leaves the customer tab in name order', () => {
    const c = (id: string, name: string) =>
      ({ id, kind: 'customer', name, score: null }) as Marker
    const out = buildAreaList([c('1', 'Zzz Kaca'), c('2', 'Aaa Kaca')])
    expect(out.customers.map((x) => x.id)).toEqual(['2', '1'])
  })
})

describe('splitProspectsByTrade', () => {
  const k = (id: string, placeKind: Marker['placeKind']) =>
    ({ id, kind: 'prospect', name: `Toko ${id}`, placeKind }) as Marker

  it('files each trade under its own tab', () => {
    const out = splitProspectsByTrade([
      k('1', 'distributor'), k('2', 'processor'), k('3', 'retail'),
    ])
    expect(out.distributor.map((x) => x.id)).toEqual(['1'])
    expect(out.processor.map((x) => x.id)).toEqual(['2'])
    expect(out.other.map((x) => x.id)).toEqual(['3'])
  })

  // Only distributor and processor have a tab of their own. Everything else
  // has to land somewhere, or a prospect would vanish from the area list.
  it('sends retail, unknown and unscraped kinds to the other tab', () => {
    const out = splitProspectsByTrade([k('1', 'retail'), k('2', 'unknown'), k('3', null)])
    expect(out.other.map((x) => x.id)).toEqual(['1', '2', '3'])
    expect(out.distributor).toEqual([])
    expect(out.processor).toEqual([])
  })

  // The caller has already ordered these by the AI's visit score, and a tab
  // that reshuffled them would quietly undo that.
  it('keeps the order it was given', () => {
    const out = splitProspectsByTrade([
      k('z', 'processor'), k('a', 'processor'), k('m', 'processor'),
    ])
    expect(out.processor.map((x) => x.id)).toEqual(['z', 'a', 'm'])
  })

  it('returns every tab for an empty list', () => {
    expect(splitProspectsByTrade([])).toEqual({ distributor: [], processor: [], other: [] })
  })
})

describe('splitProspectsByTrade follows the scorer, not the search query', () => {
  const scored = (id: string, placeKind: Marker['placeKind'], businessType: string | null) =>
    ({
      id, kind: 'prospect', name: `Toko ${id}`, placeKind,
      score: businessType === null ? null : { businessType },
    }) as Marker

  // The tab a row sits in and the label printed on that row have to agree, or
  // the tab is telling the reader something the row denies. 36 rows in the
  // distributor tab read `Toko kaca` before this.
  it('files a shop by the trade its row displays', () => {
    const out = splitProspectsByTrade([
      scored('a', 'retail', 'distributor'),
      scored('b', 'distributor', 'processor'),
    ])
    expect(out.distributor.map((x) => x.id)).toEqual(['a'])
    expect(out.processor.map((x) => x.id)).toEqual(['b'])
  })

  it('falls back to the scraped kind while nothing has scored the shop', () => {
    const out = splitProspectsByTrade([scored('a', 'distributor', null)])
    expect(out.distributor.map((x) => x.id)).toEqual(['a'])
  })
})
