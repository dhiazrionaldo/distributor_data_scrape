import { describe, it, expect } from 'vitest'
import { binFor, BIN_EDGES, binLabels } from './bins'

describe('binFor', () => {
  it('puts zero prospects in bin 0 at every level', () => {
    expect(binFor('province', 0)).toBe(0)
    expect(binFor('kabupaten', 0)).toBe(0)
    expect(binFor('kecamatan', 0)).toBe(0)
  })

  it('matches the province table', () => {
    expect(binFor('province', 1)).toBe(1)
    expect(binFor('province', 9)).toBe(1)
    expect(binFor('province', 10)).toBe(2)
    expect(binFor('province', 29)).toBe(2)
    expect(binFor('province', 30)).toBe(3)
    expect(binFor('province', 59)).toBe(3)
    expect(binFor('province', 60)).toBe(4)
    expect(binFor('province', 99)).toBe(4)
    expect(binFor('province', 100)).toBe(5)
    expect(binFor('province', 100000)).toBe(5)
  })

  it('matches the kabupaten table', () => {
    expect(binFor('kabupaten', 4)).toBe(1)
    expect(binFor('kabupaten', 5)).toBe(2)
    expect(binFor('kabupaten', 11)).toBe(2)
    expect(binFor('kabupaten', 12)).toBe(3)
    expect(binFor('kabupaten', 24)).toBe(3)
    expect(binFor('kabupaten', 25)).toBe(4)
    expect(binFor('kabupaten', 39)).toBe(4)
    expect(binFor('kabupaten', 40)).toBe(5)
  })

  it('matches the kecamatan table', () => {
    expect(binFor('kecamatan', 2)).toBe(1)
    expect(binFor('kecamatan', 3)).toBe(2)
    expect(binFor('kecamatan', 5)).toBe(2)
    expect(binFor('kecamatan', 6)).toBe(3)
    expect(binFor('kecamatan', 9)).toBe(3)
    expect(binFor('kecamatan', 10)).toBe(4)
    expect(binFor('kecamatan', 14)).toBe(4)
    expect(binFor('kecamatan', 15)).toBe(5)
  })

  it('never returns a bin outside 0..5', () => {
    for (const level of ['province', 'kabupaten', 'kecamatan'] as const) {
      for (const n of [0, 1, 7, 250, 99999]) {
        const b = binFor(level, n)
        expect(b).toBeGreaterThanOrEqual(0)
        expect(b).toBeLessThanOrEqual(5)
      }
    }
  })

  it('has six ascending edges per level, starting at 0', () => {
    for (const edges of Object.values(BIN_EDGES)) {
      expect(edges).toHaveLength(6)
      expect(edges[0]).toBe(0)
      for (let i = 1; i < edges.length; i++) {
        expect(edges[i]).toBeGreaterThan(edges[i - 1])
      }
    }
  })

  it('labels six bins per level', () => {
    expect(binLabels('kecamatan')).toHaveLength(6)
    expect(binLabels('kecamatan')[0]).toBe('0')
    expect(binLabels('kecamatan')[5]).toBe('15+')
    expect(binLabels('province')[1]).toBe('1–9')
    expect(binLabels('kecamatan')[1]).toBe('1–2')
  })
})
