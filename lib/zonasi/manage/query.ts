export const PER_PAGE = 50

export function filterRows<T extends { name: string; city: string | null; provinceCode: string }>(
  rows: T[], opts: { q: string; prov: string | null },
): T[] {
  const q = opts.q.trim().toLowerCase()
  return rows.filter((r) => {
    if (opts.prov && r.provinceCode !== opts.prov) return false
    if (!q) return true
    return r.name.toLowerCase().includes(q)
      || (r.city ?? '').toLowerCase().includes(q)
  })
}

export function paginate<T>(
  rows: T[], page: number, perPage: number,
): { rows: T[]; page: number; pages: number; total: number } {
  const pages = Math.max(1, Math.ceil(rows.length / perPage))
  const clamped = Math.min(Math.max(1, Math.trunc(page) || 1), pages)
  const start = (clamped - 1) * perPage
  return { rows: rows.slice(start, start + perPage), page: clamped, pages, total: rows.length }
}
