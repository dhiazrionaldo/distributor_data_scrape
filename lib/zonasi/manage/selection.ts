/**
 * The rows a bulk ruling may cover: on screen, ticked, and rulable.
 *
 * A tick left over from another page or filter must be inert, because a bulk
 * ruling may only ever cover rows the operator can currently see. Deriving
 * from `rows` (not from the tick set) keeps that true, and the `rulable`
 * check drops a row that became a customer while it was ticked, since the
 * Kelayakan axis does not apply to customers.
 */
export function tickedRows<T extends { placeId: string }>(
  rows: readonly T[],
  selected: ReadonlySet<string>,
  rulable: (row: T) => boolean,
): T[] {
  return rows.filter((row) => selected.has(row.placeId) && rulable(row))
}
