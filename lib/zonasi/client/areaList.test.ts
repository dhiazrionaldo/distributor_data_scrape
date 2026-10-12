import { describe, it, expect } from 'vitest'
import { buildAreaList } from './areaList'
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
