import { describe, it, expect } from 'vitest'
import { STATE_DASH } from './ZonaMap'
import type { MarkerState } from '@/lib/zonasi/matchState'

describe('STATE_DASH', () => {
  it('gives each state exactly the ring the spec asks for', () => {
    expect(STATE_DASH['customer-confirmed']).toBeUndefined()
    expect(STATE_DASH['customer-auto']).toBe('1 2')
    expect(STATE_DASH['customer-review']).toBe('3 2')
  })

  // Both prospect states are solid violet: the dash only ever carries
  // information on a green marker.
  it('leaves both prospect states solid', () => {
    expect(STATE_DASH['prospect-rejected']).toBeUndefined()
    expect(STATE_DASH['prospect-none']).toBeUndefined()
  })

  // Record<MarkerState, …> already guarantees this at compile time; the
  // runtime check catches a key being added without the type being updated.
  it('covers every state and nothing else', () => {
    const states: MarkerState[] = [
      'customer-confirmed', 'customer-auto', 'customer-review',
      'prospect-rejected', 'prospect-none',
    ]
    expect(Object.keys(STATE_DASH).sort()).toEqual([...states].sort())
  })
})
