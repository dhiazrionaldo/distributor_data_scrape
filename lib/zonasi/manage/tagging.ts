/**
 * Validates a raw form value as a customer id that actually exists.
 *
 * `form.get('customerId')` is `null` when the field is absent and `''` when
 * present but empty; `Number(null)` and `Number('')` both coerce to `0`, and
 * a bare `Number.isFinite` guard lets that `0` straight through. That writes
 * a match the map (which cannot resolve customer id 0) and /manage/places
 * (which now also checks the customer exists) visibly disagree about. A well-formed
 * but nonexistent id — a typo, or a customer since deleted — is the same
 * failure by a different path, so both are rejected here in one place.
 */
export function resolveCustomerId(
  raw: unknown, customerIds: Set<number> | number[],
): number | null {
  const n = Number(raw)
  if (!Number.isInteger(n) || n <= 0) return null
  const ids = customerIds instanceof Set ? customerIds : new Set(customerIds)
  return ids.has(n) ? n : null
}
