/**
 * Where a row's data came from, derived from its customer code rather than
 * stored in a column.
 *
 * Deriving it means the value cannot drift out of step with reality, and it
 * needs no migration. SAP codes are numeric and hand-created rows use `M-`,
 * so those two cannot collide. The visit import has not run yet: it is
 * expected to use `no_toko` verbatim (`MT` + 6 digits) but that is unverified
 * until real rows exist, so `MT` is assumed distinct from `M-`, not known.
 *
 * No runtime imports, deliberately. The client components that import from
 * here (CustomerTable, DetailPanel, FilterRail) are bundled for the browser
 * and must not reach anything that pulls in `node:sqlite`, which is why
 * `MANUAL_PREFIX` and `isManual` live here rather than in
 * `lib/zonasi/manage/records.ts` with the rest of the manual-row logic.
 */
export type Origin = 'erp' | 'visit' | 'manual' | 'scrape'

/** Hand-created rows. One character away from VISIT_PREFIX — see isManual. */
export const MANUAL_PREFIX = 'M-'

/** Rows imported from the marketing-visit survey. */
export const VISIT_PREFIX = 'MT'

/**
 * A manual row has no machine source, so `deleteCustomer` hard-deletes it
 * instead of writing a tombstone. An imported visit row DOES have a machine
 * source, so it must not match: `'MT250001'.startsWith('M-')` is false, and a
 * test pins that, because getting it wrong would let every re-import resurrect
 * a row somebody deleted.
 */
export function isManual(key: string): boolean {
  return key.startsWith(MANUAL_PREFIX)
}

export function originOf(customerCode: string | null | undefined): Origin {
  // No customer means a bare scraped place.
  if (!customerCode) return 'scrape'
  if (isManual(customerCode)) return 'manual'
  if (customerCode.startsWith(VISIT_PREFIX)) return 'visit'
  // The SAP export is the only source that has ever produced an unprefixed
  // code, so anything else is reported as ERP rather than inventing an
  // 'unknown' state every call site would then have to render.
  return 'erp'
}

export const ORIGIN_LABEL: Record<Origin, string> = {
  erp: 'ERP (SAP)',
  visit: 'Kunjungan Marketing',
  manual: 'Manual',
  scrape: 'Hasil Scraping',
}
