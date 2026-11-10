/**
 * The wire contract between the Analis panel and /api/analis.
 *
 * Deliberately free of any Anthropic SDK import: this module is bundled for
 * the browser, and pulling the server SDK in here would ship it to the client.
 */
import type { AreaLevel } from '@/lib/zonasi/types'

/** Haiku 4.5. Rejects `output_config.effort` with a 400 — never send it. */
export const MODEL = 'claude-haiku-4-5'

/** Panel-sized answers. The panel is 420px wide; nobody scrolls a wall. */
export const MAX_TOKENS = 2048

/** A stuck loop stops and says so rather than burning credit silently. */
export const MAX_TOOL_ITERATIONS = 8

/** Bounded context growth across a long conversation. */
export const MAX_HISTORY = 20

export const RATE_LIMIT = { max: 20, windowMs: 5 * 60_000 } as const

/** What the user is looking at when they ask. Travels with every request. */
export interface AnalisView {
  level: AreaLevel
  areaCode: string | null
  islandCode: string | null
  /** The sales area framing the view, when one is open. Teaching the
   *  assistant to REASON across areas is a prompt and tool-schema change that
   *  belongs with the next analis change; this only tells it what is on
   *  screen. */
  salesAreaCode: string | null
  selectedMarkerId: string | null
}

export interface Source {
  title: string
  url: string
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  sources?: Source[]
}

export interface AnalisRequest {
  messages: ChatMessage[]
  view: AnalisView
}

/**
 * One SSE frame. Sent as a single `data:` line carrying `type`, rather than
 * SSE named events — the panel POSTs, so it cannot use EventSource and parses
 * the body stream by hand, where one line per frame is markedly simpler.
 */
export type AnalisEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; name: string; summary: string }
  | { type: 'sources'; items: Source[] }
  | { type: 'done' }
  | { type: 'error'; message: string }
