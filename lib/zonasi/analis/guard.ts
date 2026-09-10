/**
 * Request guards for /api/analis.
 *
 * The rate limit is a runaway-loop brake, not a security boundary — the
 * forwarded header is trivially spoofed, and the app is internal. It exists so
 * one stuck browser tab cannot quietly spend the month's API budget.
 *
 * Pure by construction: the clock is a parameter, so the sliding window is
 * testable without waiting on real time.
 */
import { RATE_LIMIT, MAX_HISTORY, type ChatMessage } from './contract'

export interface RateState {
  hits: Map<string, number[]>
}

export function newRateState(): RateState {
  return { hits: new Map() }
}

export function clientKey(headers: Headers): string {
  const fwd = headers.get('x-forwarded-for')
  const first = fwd?.split(',')[0]?.trim()
  // 'local' is the normal case on localhost, where the header is absent.
  return first && first.length > 0 ? first : 'local'
}

export function allowRequest(state: RateState, key: string, now: number): boolean {
  const cutoff = now - RATE_LIMIT.windowMs
  const recent = (state.hits.get(key) ?? []).filter((t) => t > cutoff)

  if (recent.length >= RATE_LIMIT.max) {
    state.hits.set(key, recent)
    return false
  }

  recent.push(now)
  state.hits.set(key, recent)
  return true
}

/**
 * Last `max` messages, never opening on an assistant turn.
 *
 * The API rejects a history whose first message is an assistant turn, and
 * slicing the tail lands on one half the time.
 */
export function trimHistory(
  messages: ChatMessage[],
  max: number = MAX_HISTORY,
): ChatMessage[] {
  const tail = messages.slice(-max)
  const start = tail.findIndex((m) => m.role === 'user')
  return start === -1 ? [] : tail.slice(start)
}
