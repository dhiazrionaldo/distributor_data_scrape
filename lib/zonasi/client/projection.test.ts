import { describe, it, expect } from 'vitest'
import { buildProjection } from './projection'

describe('buildProjection', () => {
  it('places Jakarta inside the viewport', () => {
    const { project } = buildProjection(1000, 500)
    const [x, y] = project(106.8, -6.2)!
    expect(x).toBeGreaterThan(0)
    expect(x).toBeLessThan(1000)
    expect(y).toBeGreaterThan(0)
    expect(y).toBeLessThan(500)
  })

  it('places Papua east of Sumatra', () => {
    const { project } = buildProjection(1000, 500)
    const papua = project(140.7, -2.5)!
    const medan = project(98.7, 3.6)!
    expect(papua[0]).toBeGreaterThan(medan[0])
  })

  it('renders a non-empty path for every province', () => {
    const { path, features } = buildProjection(1000, 500)
    expect(features).toHaveLength(38)
    for (const f of features) {
      const d = path(f)
      expect(d, `empty path for ${f.properties.PROVINSI}`).toBeTruthy()
    }
  })

  it('gives every feature a province code matching the vocabulary', async () => {
    const { allProvinces } = await import('@/lib/zonasi/provinces')
    const { features, codeOf } = buildProjection(1000, 500)
    const known = new Set(allProvinces().map((p) => p.code))
    for (const f of features) {
      expect(known.has(codeOf(f)), `unknown code for ${f.properties.PROVINSI}`).toBe(true)
    }
  })
})
