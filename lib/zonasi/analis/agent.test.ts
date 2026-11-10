import { describe, it, expect } from 'vitest'
import type Anthropic from '@anthropic-ai/sdk'
import { runAgent, type AgentClient } from './agent'
import { makeMarker, makePayload } from './fixtures'
import { MAX_TOOL_ITERATIONS, type AnalisEvent } from './contract'

const payload = makePayload({
  markers: [makeMarker({ provinceCode: 'jambi', kind: 'prospect' })],
})

const view = {
  level: 'province' as const,
  areaCode: null,
  islandCode: null,
  salesAreaCode: null,
  selectedMarkerId: null,
}

/**
 * A client that replays a scripted sequence of messages. Text blocks are
 * emitted as one delta each, which is enough to prove the plumbing.
 */
function fakeClient(script: Anthropic.Message[]): AgentClient {
  let turn = 0
  return {
    stream() {
      const message = script[Math.min(turn, script.length - 1)]
      turn++
      return {
        async *[Symbol.asyncIterator]() {
          for (const [index, block] of message.content.entries()) {
            yield {
              type: 'content_block_start',
              index,
              content_block: block,
            } as Anthropic.MessageStreamEvent
            if (block.type === 'text') {
              yield {
                type: 'content_block_delta',
                index: 0,
                delta: { type: 'text_delta', text: block.text },
              } as Anthropic.MessageStreamEvent
            }
          }
        },
        finalMessage: async () => message,
      }
    },
  }
}

function msg(
  content: Anthropic.ContentBlock[],
  stop_reason: Anthropic.Message['stop_reason'],
): Anthropic.Message {
  return {
    id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-4-5',
    content, stop_reason, stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  } as Anthropic.Message
}

const text = (t: string) =>
  ({ type: 'text', text: t, citations: null }) as Anthropic.ContentBlock

const toolUse = (name: string, input: unknown) =>
  ({ type: 'tool_use', id: 'tu1', name, input }) as Anthropic.ContentBlock

async function collect(gen: AsyncGenerator<AnalisEvent>): Promise<AnalisEvent[]> {
  const out: AnalisEvent[] = []
  for await (const e of gen) out.push(e)
  return out
}

const base = { payload, view, areaName: null, messages: [{ role: 'user' as const, content: 'halo' }] }

describe('runAgent', () => {
  it('streams text and finishes', async () => {
    const client = fakeClient([msg([text('Halo, ada yang bisa dibantu?')], 'end_turn')])
    const events = await collect(runAgent({ ...base, client }))

    expect(events.filter((e) => e.type === 'text').map((e) => e.delta).join(''))
      .toBe('Halo, ada yang bisa dibantu?')
    expect(events.at(-1)).toEqual({ type: 'done' })
  })

  it('runs a tool, reports it, then streams the answer', async () => {
    const client = fakeClient([
      msg([toolUse('list_areas', { level: 'province' })], 'tool_use'),
      msg([text('Jambi punya 1 prospek.')], 'end_turn'),
    ])
    const events = await collect(runAgent({ ...base, client }))

    const tool = events.find((e) => e.type === 'tool')
    expect(tool).toMatchObject({ name: 'list_areas' })
    expect(events.some((e) => e.type === 'text' && e.delta.includes('Jambi'))).toBe(true)
  })

  it('stops at the loop cap and says the answer is incomplete', async () => {
    // Always asks for another tool, never finishes.
    const client = fakeClient([msg([toolUse('data_overview', {})], 'tool_use')])
    const events = await collect(runAgent({ ...base, client }))

    expect(events.filter((e) => e.type === 'tool')).toHaveLength(MAX_TOOL_ITERATIONS)
    const err = events.find((e) => e.type === 'error')
    expect(err?.message).toMatch(/belum selesai/i)
  })

  it('ends the cached prefix after the brief, not just the system prompt', async () => {
    // Haiku 4.5 will not cache a prefix under 4096 tokens, and tools plus the
    // system prompt alone fall short. The brief is what carries it over.
    let seen: Anthropic.MessageStreamParams | undefined
    const inner = fakeClient([msg([text('ok')], 'end_turn')])
    const client: AgentClient = {
      stream(params) { seen = params; return inner.stream(params) },
    }
    await collect(runAgent({ ...base, client }))

    const system = seen?.system as Anthropic.TextBlockParam[]
    expect(system.at(-1)?.text).toMatch(/Ringkasan Data Nasional/)
    expect(system.at(-1)?.cache_control).toEqual({ type: 'ephemeral' })
  })

  it('separates text written before a tool call from the answer after it', async () => {
    const client = fakeClient([
      msg([text('Saya cek datanya dulu.'), toolUse('data_overview', {})], 'tool_use'),
      msg([text('## Hasil')], 'end_turn'),
    ])
    const events = await collect(runAgent({ ...base, client }))

    const joined = events.filter((e) => e.type === 'text').map((e) => e.delta).join('')
    expect(joined).toBe('Saya cek datanya dulu.\n\n## Hasil')
  })

  it('separates text around a server-side web search in the same turn', async () => {
    const search = { type: 'server_tool_use', id: 'ws1', name: 'web_search', input: {} } as unknown as Anthropic.ContentBlock
    const client = fakeClient([
      msg([text('Saya cari dulu.'), search, text('Berdasarkan sumber,'), text(' permintaan naik.')], 'end_turn'),
    ])
    const events = await collect(runAgent({ ...base, client }))

    // Citation-split text blocks stay one sentence; only the tool gets a break.
    const joined = events.filter((e) => e.type === 'text').map((e) => e.delta).join('')
    expect(joined).toBe('Saya cari dulu.\n\nBerdasarkan sumber, permintaan naik.')
  })

  it('says so when the answer is cut off at max_tokens', async () => {
    const client = fakeClient([msg([text('Provinsi teratas adalah')], 'max_tokens')])
    const events = await collect(runAgent({ ...base, client }))

    const deltas = events.filter((e) => e.type === 'text').map((e) => e.delta)
    expect(deltas.at(-1)).toMatch(/terpotong/i)
    expect(events.at(-1)).toEqual({ type: 'done' })
  })

  it('reports a refusal as an error rather than an empty answer', async () => {
    const client = fakeClient([msg([], 'refusal')])
    const events = await collect(runAgent({ ...base, client }))

    expect(events.some((e) => e.type === 'done')).toBe(false)
    expect(events.at(-1)).toMatchObject({ type: 'error', message: expect.stringMatching(/ditolak/i) })
  })

  it('resumes a paused server-tool turn instead of truncating', async () => {
    const client = fakeClient([
      msg([text('sedang mencari…')], 'pause_turn'),
      msg([text('selesai.')], 'end_turn'),
    ])
    const events = await collect(runAgent({ ...base, client }))
    expect(events.some((e) => e.type === 'text' && e.delta === 'selesai.')).toBe(true)
  })

  it('emits web search sources', async () => {
    const block = {
      type: 'web_search_tool_result',
      tool_use_id: 'ws1',
      content: [
        { type: 'web_search_result', title: 'Pasar Kaca 2026', url: 'https://contoh.id/a',
          encrypted_content: '', page_age: null },
      ],
    } as unknown as Anthropic.ContentBlock

    const client = fakeClient([msg([block, text('Menurut sumber…')], 'end_turn')])
    const events = await collect(runAgent({ ...base, client }))

    const sources = events.find((e) => e.type === 'sources')
    expect(sources).toMatchObject({ items: [{ title: 'Pasar Kaca 2026', url: 'https://contoh.id/a' }] })
  })

  it('survives a web search error, which arrives as an object not a list', async () => {
    const block = {
      type: 'web_search_tool_result',
      tool_use_id: 'ws1',
      content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' },
    } as unknown as Anthropic.ContentBlock

    const client = fakeClient([msg([block, text('Dari data internal saja:')], 'end_turn')])
    const events = await collect(runAgent({ ...base, client }))

    expect(events.some((e) => e.type === 'sources')).toBe(false)
    expect(events.at(-1)).toEqual({ type: 'done' })
  })

  it('reports an API failure in Indonesian rather than throwing', async () => {
    const client: AgentClient = {
      stream() {
        throw new Error('boom')
      },
    }
    const events = await collect(runAgent({ ...base, client }))
    expect(events.at(-1)?.type).toBe('error')
  })
})
