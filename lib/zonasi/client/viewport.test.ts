import { describe, it, expect } from 'vitest'
import {
  IDENTITY, MIN_K, MAX_K, clampView, zoomAt, panBy, fitBox, unionBox, transformOf,
} from './viewport'

const W = 1000
const H = 460

/** Where a viewBox point lands on screen under a view. */
const project = (v: { k: number; x: number; y: number }, px: number, py: number) =>
  [v.x + px * v.k, v.y + py * v.k] as const

describe('clampView', () => {
  it('pins translation to zero when not zoomed in', () => {
    expect(clampView({ k: 1, x: -300, y: 120 }, W, H)).toEqual({ k: 1, x: 0, y: 0 })
  })

  it('never lets the content pull away from the viewport edge', () => {
    const v = clampView({ k: 2, x: -5000, y: -5000 }, W, H)
    expect(v.x).toBe(W * (1 - 2))
    expect(v.y).toBe(H * (1 - 2))
    // The right/bottom edge of the content is still at or past the viewport.
    expect(v.x + W * v.k).toBeGreaterThanOrEqual(W)
    expect(v.y + H * v.k).toBeGreaterThanOrEqual(H)
  })

  it('clamps the scale to the allowed range', () => {
    expect(clampView({ k: 0.01, x: 0, y: 0 }, W, H).k).toBe(MIN_K)
    expect(clampView({ k: 9999, x: 0, y: 0 }, W, H).k).toBe(MAX_K)
  })
})

describe('zoomAt', () => {
  it('keeps the anchored point under the cursor', () => {
    const px = 700
    const py = 300
    const before = project(IDENTITY, px, py)
    const after = zoomAt(IDENTITY, px, py, 4, W, H)
    const moved = project(after, px, py)
    expect(moved[0]).toBeCloseTo(before[0], 6)
    expect(moved[1]).toBeCloseTo(before[1], 6)
  })

  it('holds the anchor across repeated steps', () => {
    const px = 320
    const py = 180
    let v = IDENTITY
    for (let i = 0; i < 8; i++) v = zoomAt(v, px, py, 1.3, W, H)
    expect(v.k).toBeGreaterThan(4)
    const moved = project(v, px, py)
    expect(moved[0]).toBeCloseTo(px, 4)
    expect(moved[1]).toBeCloseTo(py, 4)
  })

  it('zooms back out to exactly the identity view', () => {
    const zoomed = zoomAt(IDENTITY, 400, 200, 6, W, H)
    const back = zoomAt(zoomed, 400, 200, 1 / 6, W, H)
    expect(back).toEqual(IDENTITY)
  })

  it('cannot zoom below the fit scale', () => {
    expect(zoomAt(IDENTITY, 500, 230, 0.2, W, H)).toEqual(IDENTITY)
  })

  it('cannot zoom past the ceiling', () => {
    let v = IDENTITY
    for (let i = 0; i < 100; i++) v = zoomAt(v, 500, 230, 1.5, W, H)
    expect(v.k).toBe(MAX_K)
  })
})

describe('panBy', () => {
  it('does nothing at the fit scale', () => {
    expect(panBy(IDENTITY, 200, 90, W, H)).toEqual(IDENTITY)
  })

  it('moves the content when zoomed in', () => {
    const zoomed = zoomAt(IDENTITY, 500, 230, 4, W, H)
    const panned = panBy(zoomed, -100, -50, W, H)
    expect(panned.x).toBeLessThan(zoomed.x)
    expect(panned.y).toBeLessThan(zoomed.y)
  })

  it('stops at the edge instead of running off', () => {
    const zoomed = zoomAt(IDENTITY, 500, 230, 4, W, H)
    const panned = panBy(zoomed, 99999, 99999, W, H)
    expect(panned.x).toBe(0)
    expect(panned.y).toBe(0)
  })
})

describe('fitBox', () => {
  it('centres a small box and zooms into it', () => {
    const v = fitBox([400, 200, 500, 260], W, H)
    expect(v.k).toBeGreaterThan(4)
    const [cx, cy] = project(v, 450, 230)
    expect(cx).toBeCloseTo(W / 2, 0)
    expect(cy).toBeCloseTo(H / 2, 0)
  })

  it('never zooms out past the fit scale', () => {
    expect(fitBox([0, 0, W, H], W, H).k).toBe(MIN_K)
  })

  it('survives a degenerate box', () => {
    const v = fitBox([300, 300, 300, 300], W, H)
    expect(Number.isFinite(v.k)).toBe(true)
    expect(v.k).toBeLessThanOrEqual(MAX_K)
  })
})

describe('transformOf', () => {
  it('emits translate before scale', () => {
    expect(transformOf({ k: 2, x: -10, y: -20 })).toBe('translate(-10,-20) scale(2)')
  })
})

describe('unionBox', () => {
  it('is null for no boxes', () => {
    expect(unionBox([])).toBeNull()
  })

  it('is the box itself for one box', () => {
    expect(unionBox([[10, 20, 30, 40]])).toEqual([10, 20, 30, 40])
  })

  it('spans every box given', () => {
    expect(unionBox([
      [10, 20, 30, 40],
      [-5, 25, 12, 90],
      [0, 0, 1, 1],
    ])).toEqual([-5, 0, 30, 90])
  })

  it('is unchanged by a box already inside the union', () => {
    const outer: [number, number, number, number] = [0, 0, 100, 100]
    expect(unionBox([outer, [10, 10, 20, 20]])).toEqual(outer)
  })
})
