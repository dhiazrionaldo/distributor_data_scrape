import type { Marker } from '../query/summarize'

export interface AreaList {
  prospects: Marker[]
  customers: Marker[]
}

const collator = new Intl.Collator('id-ID', { sensitivity: 'base', ignorePunctuation: true })

/**
 * The name a salesperson would look a company up by. Legal forms are dropped
 * from the front: half the list starts with PT or CV, and sorting on that
 * would file them all together instead of by name.
 */
function sortKey(name: string): string {
  return name.replace(/^\s*(PT|CV|UD|PD)\b\.?\s*/i, '')
}

/** The open area's markers, split by tab and sorted A–Z. */
export function buildAreaList(markers: readonly Marker[]): AreaList {
  const sorted = [...markers].sort((a, b) => collator.compare(sortKey(a.name), sortKey(b.name)))
  return {
    prospects: sorted.filter((m) => m.kind === 'prospect'),
    customers: sorted.filter((m) => m.kind === 'customer'),
  }
}
