/**
 * Login attempt throttle: a sliding window per client key.
 *
 * Same shape as `analis/guard.ts` — the clock is a parameter so the window is
 * testable without waiting on real time. Consumed from `app/manage/actions.ts`
 * against a single module-scope `AttemptState`, so it persists for the life of
 * the server process rather than resetting per request.
 */
export const LOGIN_LIMIT = { max: 10, windowMs: 15 * 60_000 } as const

export interface AttemptState {
  hits: Map<string, number[]>
}

export function newAttemptState(): AttemptState {
  return { hits: new Map() }
}

export function allowAttempt(state: AttemptState, key: string, now: number): boolean {
  const cutoff = now - LOGIN_LIMIT.windowMs
  const recent = (state.hits.get(key) ?? []).filter((t) => t > cutoff)

  if (recent.length >= LOGIN_LIMIT.max) {
    state.hits.set(key, recent)
    return false
  }

  recent.push(now)
  state.hits.set(key, recent)
  return true
}
