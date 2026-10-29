const df = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric', month: 'short', year: 'numeric',
})

/**
 * An ISO timestamp as "28 Okt 2026", or null when there is nothing to print.
 *
 * Written once because two screens print a stored timestamp — `scoredAt` on
 * the map's prospect card and `decidedAt` in the Alasan column — and both have
 * the same two ways to go wrong. An unparseable timestamp must not take the
 * surrounding card or row down with it: Intl throws a RangeError on an Invalid
 * Date rather than returning a bad string. And `new Date(null)` is the valid
 * epoch, which would print "1 Jan 1970" for a decision nobody ever made.
 */
export function shortDate(iso: string | null | undefined): string | null {
  if (!iso) return null
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? null : df.format(at)
}
