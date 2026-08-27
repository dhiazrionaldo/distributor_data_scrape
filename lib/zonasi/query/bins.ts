import type { AreaLevel } from '@/lib/zonasi/types'

/**
 * Lower bound of each bin, by level.
 *
 * Bins count UNSERVED PROSPECTS, not customers. The map answers "where should
 * we go next", so the darkest shade must mean the most untapped demand — a
 * customer-count choropleth makes saturated territory the most prominent,
 * which is exactly backwards for prospecting.
 *
 * Edges are fixed rather than quantile-derived, so a shade means the same
 * thing before and after a re-scrape. A province with 200 prospects and a
 * kecamatan with 5 are both dense in context, hence one table per level.
 */
export const BIN_EDGES: Record<AreaLevel, readonly number[]> = {
  province: [0, 1, 10, 30, 60, 100],
  kabupaten: [0, 1, 5, 12, 25, 40],
  kecamatan: [0, 1, 3, 6, 10, 15],
}

export function binFor(level: AreaLevel, prospects: number): number {
  const edges = BIN_EDGES[level]
  let bin = 0
  for (let i = 1; i < edges.length; i++) {
    if (prospects >= edges[i]) bin = i
  }
  return bin
}

const nf = new Intl.NumberFormat('id-ID')

/** Legend copy: '0', '1–9', … , '100+'. */
export function binLabels(level: AreaLevel): string[] {
  const edges = BIN_EDGES[level]
  return edges.map((lo, i) => {
    if (i === 0) return '0'
    if (i === edges.length - 1) return `${nf.format(lo)}+`
    const hi = edges[i + 1] - 1
    return lo === hi ? nf.format(lo) : `${nf.format(lo)}–${nf.format(hi)}`
  })
}
