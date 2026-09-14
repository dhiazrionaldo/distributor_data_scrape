/**
 * The tool-use loop.
 *
 * A manual loop rather than the SDK's tool runner: the panel needs a `tool`
 * event per call for its activity line, a hard iteration cap, and a client
 * seam a fake can drive. The runner exposes none of those, and it is beta.
 *
 * An async generator is the seam's other half — the route turns each yielded
 * event into one SSE frame, and the test just collects them.
 */
import type Anthropic from '@anthropic-ai/sdk'
import {
  MODEL, MAX_TOKENS, MAX_TOOL_ITERATIONS,
  type AnalisEvent, type AnalisView, type ChatMessage, type Source,
} from './contract'
import { SYSTEM_PROMPT, viewContext } from './prompt'
import { buildBrief } from './brief'
import { TOOL_DEFS, WEB_SEARCH_TOOL, runTool } from './tools'
import type { ZonesPayload } from '@/lib/zonasi/query/summarize'

export interface AgentStream extends AsyncIterable<Anthropic.MessageStreamEvent> {
  finalMessage(): Promise<Anthropic.Message>
}

/** Structurally satisfied by `client.messages`. */
export interface AgentClient {
  stream(params: Anthropic.MessageStreamParams): AgentStream
}

export interface RunAgentOptions {
  client: AgentClient
  payload: ZonesPayload
  view: AnalisView
  /** Human name of the open zone, or null nationally. */
  areaName: string | null
  messages: ChatMessage[]
}

/**
 * Web search results arrive as a LIST on success and a single error OBJECT on
 * failure, both under `.content`. Branch on the shape before indexing.
 */
function extractSources(content: Anthropic.ContentBlock[]): Source[] {
  const out: Source[] = []
  for (const block of content) {
    if (block.type !== 'web_search_tool_result') continue
    const results = (block as { content?: unknown }).content
    if (!Array.isArray(results)) continue
    for (const r of results) {
      if (r && typeof r === 'object' && 'url' in r) {
        const hit = r as { title?: string; url: string }
        out.push({ title: hit.title ?? hit.url, url: hit.url })
      }
    }
  }
  return out
}

export async function* runAgent(
  opts: RunAgentOptions,
): AsyncGenerator<AnalisEvent> {
  const { client, payload, view, areaName } = opts

  const system: Anthropic.TextBlockParam[] = [
    // Frozen prefix, cached. Everything volatile lives after this.
    { type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } },
    { type: 'text', text: buildBrief(payload) },
  ]

  const history: Anthropic.MessageParam[] = opts.messages.map((m) => ({
    role: m.role,
    content: m.content,
  }))

  // The view rides on the latest user turn, never in `system` — it changes on
  // every map click and would reset the cache each time.
  const last = history[history.length - 1]
  if (last?.role === 'user') {
    last.content = `${viewContext(view, areaName)}\n\n${String(last.content)}`
  }

  const seen = new Set<string>()

  try {
    for (let i = 0; i < MAX_TOOL_ITERATIONS; i++) {
      const stream = client.stream({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system,
        tools: [...TOOL_DEFS, WEB_SEARCH_TOOL] as Anthropic.ToolUnion[],
        messages: history,
      })

      for await (const event of stream) {
        if (
          event.type === 'content_block_delta' &&
          event.delta.type === 'text_delta'
        ) {
          yield { type: 'text', delta: event.delta.text }
        }
      }

      const message = await stream.finalMessage()

      const sources = extractSources(message.content).filter((s) => !seen.has(s.url))
      if (sources.length > 0) {
        for (const s of sources) seen.add(s.url)
        yield { type: 'sources', items: sources }
      }

      if (message.stop_reason === 'end_turn') {
        yield { type: 'done' }
        return
      }

      // Truncation must announce itself. At max_tokens the answer stops
      // mid-sentence, and a bare `done` makes that look like a finished
      // thought — the exact silent failure this panel cannot afford.
      if (message.stop_reason === 'max_tokens') {
        yield {
          type: 'text',
          delta: '\n\n(Jawaban terpotong karena mencapai batas panjang. Coba persempit pertanyaannya.)',
        }
        yield { type: 'done' }
        return
      }

      // A refusal carries no text block at all, so falling through to `done`
      // would render an empty bubble that reads as a complete answer.
      if (message.stop_reason === 'refusal') {
        yield {
          type: 'error',
          message: 'Permintaan ini ditolak oleh layanan AI. Coba ubah pertanyaannya.',
        }
        return
      }

      // A server tool ran long and the turn paused. Push the assistant turn
      // back and continue, or the answer truncates silently.
      if (message.stop_reason === 'pause_turn') {
        history.push({ role: 'assistant', content: message.content })
        continue
      }

      const calls = message.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
      )

      if (calls.length === 0) {
        yield { type: 'done' }
        return
      }

      history.push({ role: 'assistant', content: message.content })

      const results: Anthropic.ToolResultBlockParam[] = []
      for (const call of calls) {
        const outcome = runTool(call.name, call.input, { payload })
        yield { type: 'tool', name: call.name, summary: outcome.summary }
        results.push({
          type: 'tool_result',
          tool_use_id: call.id,
          content: outcome.content,
        })
      }

      // All results in ONE user message. Splitting them teaches the model to
      // stop making parallel calls.
      history.push({ role: 'user', content: results })
    }

    yield {
      type: 'error',
      message:
        'Jawaban belum selesai — terlalu banyak langkah penelusuran. Coba persempit pertanyaannya.',
    }
  } catch (err) {
    yield {
      type: 'error',
      message: `Gagal menghubungi layanan AI: ${
        err instanceof Error ? err.message : String(err)
      }`,
    }
  }
}
