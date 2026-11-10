import { describe, it, expect } from 'vitest'
import { STATE_DASH, framedCodes } from './ZonaMap'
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

  // Record<MarkerState, …> already guarantees this at compile time, so this
  // is a readable statement of the contract, not a second guard.
  it('covers every state and nothing else', () => {
    const states: MarkerState[] = [
      'customer-confirmed', 'customer-auto', 'customer-review',
      'prospect-rejected', 'prospect-none',
    ]
    expect(Object.keys(STATE_DASH).sort()).toEqual([...states].sort())
  })
})

describe('framedCodes', () => {
  const base = {
    level: 'province' as const, areaCode: null, islandCode: null,
    salesAreaCode: null, grouping: 'area' as const, trail: [],
  }
  // What the loaded Area 1 collection supplies: each feature's code and its
  // parent province. Note the DKI kota: none of them is in JABODETABEK_KAB.
  const features = [
    { code: '32.75', parentCode: 'jawa-barat' }, // Kota Bekasi, Jabodetabek
    { code: '32.73', parentCode: 'jawa-barat' }, // Kota Bandung, not
    { code: '36.71', parentCode: 'banten' },     // Kota Tangerang, Jabodetabek
    { code: '36.01', parentCode: 'banten' },     // Pandeglang, not
    { code: '31.71', parentCode: 'dki-jakarta' },
    { code: '31.74', parentCode: 'dki-jakarta' },
  ]
  const jabo = { ...base, level: 'kabupaten' as const, salesAreaCode: 'jabodetabek' as const }
  const luar = { ...base, level: 'kabupaten' as const, salesAreaCode: 'luar-jabodetabek' as const }

  it('frames nothing at the national view, so nothing is dimmed', () => {
    expect(framedCodes(base)).toBeNull()
  })

  it('frames an island by its provinces', () => {
    const set = framedCodes({ ...base, islandCode: 'bali-nusra' })
    expect(set?.has('bali')).toBe(true)
    expect(set?.has('jawa-timur')).toBe(false)
  })

  it('frames a sales area by its provinces', () => {
    const set = framedCodes({ ...base, salesAreaCode: 'area-1' as const })
    expect(set?.has('banten')).toBe(true)
    expect(set?.has('jawa-tengah')).toBe(false)
  })

  it('frames Jabodetabek by its kabupaten', () => {
    const set = framedCodes(jabo, features)
    expect(set?.has('32.75')).toBe(true)
    expect(set?.has('32.73')).toBe(false)
  })

  it('frames Luar Jabodetabek as the complement within Area 1', () => {
    const set = framedCodes(luar, features)
    expect(set?.has('32.73')).toBe(true)
    expect(set?.has('32.75')).toBe(false)
  })

  // DKI is answered by province, not by code, so a code-set lookup would get
  // every DKI kota backwards.
  it('keeps a DKI kota bright under Jabodetabek and dims it under Luar Jabodetabek', () => {
    expect(framedCodes(jabo, features)?.has('31.71')).toBe(true)
    expect(framedCodes(jabo, features)?.has('31.74')).toBe(true)
    expect(framedCodes(luar, features)?.has('31.71')).toBe(false)
    expect(framedCodes(luar, features)?.has('31.74')).toBe(false)
  })

  it('partitions the loaded features: every code is bright in exactly one half', () => {
    const a = framedCodes(jabo, features)!
    const b = framedCodes(luar, features)!
    for (const f of features) expect(a.has(f.code)).not.toBe(b.has(f.code))
  })

  // The complement cannot be known before the geometry loads, and an empty
  // set would dim the whole map for a frame.
  it('dims nothing before the geometry has loaded', () => {
    expect(framedCodes(jabo)).toBeNull()
    expect(framedCodes(luar)).toBeNull()
  })

  // Once an administrative area is drilled the geometry already IS its
  // children, so there is nothing left to dim.
  it('frames nothing once a province is drilled', () => {
    expect(framedCodes({ ...jabo, areaCode: 'jawa-barat' }, features)).toBeNull()
  })
})
