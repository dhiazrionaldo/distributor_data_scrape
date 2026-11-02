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

/**
 * The three things a human can say about a place on /manage/places. Lives here
 * rather than in TagControl because both tagging paths need the vocabulary:
 * the server action that writes the decision, and the map's /api/match.
 */
export type TagChoice = 'customer' | 'prospek' | 'belum'

/**
 * Longest reason we keep. A sentence or two of context is the point; a wall of
 * text would not fit the Alasan column and belongs in the place's notes.
 */
export const REASON_MAX = 500

/**
 * Which decisions a human must justify.
 *
 * Only the rejection. A confirmation is corroborated by the customer row it
 * points at — anyone can check whether the two records are the same business.
 * A rejection points at nothing, so the sentence the operator types is the
 * only record of why this place is not a customer, and the next operator has
 * no other way to tell a surveyed "sudah tutup" from a careless click.
 */
export function requiresReason(tag: TagChoice): boolean {
  return tag === 'prospek'
}

export type ReasonResult =
  | { ok: true; reason: string | null }
  | { ok: false; error: string }

/**
 * The text half of a reason check, with no opinion about what is being
 * decided: trim, reject empty, reject over REASON_MAX.
 *
 * Shared by `validateReason` here and `validateVisitReason` in
 * `lib/zonasi/visit/verdict.ts`. Two copies of "trim and measure" is how the
 * tag dialog and the kelayakan dialog would end up disagreeing about what a
 * 501-character reason is.
 */
export function validateReasonText(
  raw: unknown, opts: { required: boolean; missingError?: string },
): ReasonResult {
  const reason = typeof raw === 'string' && raw.trim().length ? raw.trim() : null

  if (reason === null) {
    return opts.required
      ? { ok: false, error: opts.missingError ?? 'Alasan wajib diisi.' }
      : { ok: true, reason: null }
  }
  if (reason.length > REASON_MAX) {
    return { ok: false, error: `Alasan terlalu panjang (maksimal ${REASON_MAX} karakter).` }
  }
  return { ok: true, reason }
}

/**
 * Validates the free-text reason attached to one tag decision.
 *
 * Shared by `setTag` and `/api/match` so the map's review queue cannot record
 * a rejection the manage screen would refuse. `raw` is deliberately `unknown`:
 * `FormData.get` returns `string | File | null` and a JSON body returns
 * anything at all.
 */
export function validateReason(tag: TagChoice, raw: unknown): ReasonResult {
  // 'belum' deletes the matches row outright, so there is nowhere left to keep
  // a reason. Accepting one and dropping it silently is the one outcome worth
  // ruling out explicitly.
  if (tag === 'belum') return { ok: true, reason: null }

  return validateReasonText(raw, {
    required: requiresReason(tag),
    missingError: 'Alasan wajib diisi untuk menandai bukan Customer.',
  })
}

/** What `setTag` reports back, so the UI can say what actually happened. */
export type TagResult = { ok: true } | { ok: false; error: string }
