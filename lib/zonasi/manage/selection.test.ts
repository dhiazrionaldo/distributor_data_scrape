import { describe, it, expect } from 'vitest'
import { tickedRows } from './selection'

const row = (placeId: string, state = 'prospect-none') => ({ placeId, state })
const anyRow = () => true

describe('tickedRows', () => {
  it('returns a ticked row that is on screen', () => {
    const rows = [row('a'), row('b')]
    expect(tickedRows(rows, new Set(['a']), anyRow)).toEqual([row('a')])
  })

  it('drops a ticked id that is no longer on screen', () => {
    // The page-change case: 'gone' was ticked on page 1, page 2 is showing.
    const rows = [row('a'), row('b')]
    expect(tickedRows(rows, new Set(['gone']), anyRow)).toEqual([])
    expect(tickedRows(rows, new Set(['a', 'gone']), anyRow)).toEqual([row('a')])
  })

  it('drops a ticked row the predicate refuses', () => {
    // The became-a-customer case: ticked while prospect, now a customer.
    const rows = [row('a'), row('b', 'customer-matched')]
    const notCustomer = (r: { state: string }) => r.state !== 'customer-matched'
    expect(tickedRows(rows, new Set(['a', 'b']), notCustomer)).toEqual([row('a')])
  })

  it('returns nothing when nothing is ticked', () => {
    expect(tickedRows([row('a'), row('b')], new Set(), anyRow)).toEqual([])
  })

  it('follows the order of rows, not the insertion order of the set', () => {
    const rows = [row('a'), row('b'), row('c')]
    const selected = new Set(['c', 'a'])
    expect(tickedRows(rows, selected, anyRow).map((r) => r.placeId)).toEqual(['a', 'c'])
  })
})
