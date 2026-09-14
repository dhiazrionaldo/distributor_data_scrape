import Anthropic from '@anthropic-ai/sdk'
import { getDb } from '@/lib/zonasi/db/connection'
import { buildZonesPayload } from '@/lib/zonasi/query/zones'
import { areaByCode } from '@/lib/zonasi/geo/areas'
import { islandByCode } from '@/lib/zonasi/geo/islands'
import { runAgent } from '@/lib/zonasi/analis/agent'
import { allowRequest, clientKey, newRateState, trimHistory } from '@/lib/zonasi/analis/guard'
import type { AnalisRequest } from '@/lib/zonasi/analis/contract'

export const dynamic = 'force-dynamic'

const rateState = newRateState()
const encoder = new TextEncoder()

function areaName(request: AnalisRequest): string | null {
  if (request.view.areaCode) return areaByCode(request.view.areaCode)?.name ?? null
  if (request.view.islandCode) return islandByCode(request.view.islandCode)?.name ?? null
  return null
}

function frame(event: unknown): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
}

export async function POST(request: Request): Promise<Response> {
  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json({ error: 'ANTHROPIC_API_KEY belum dikonfigurasi.' }, { status: 503 })
  }

  if (!allowRequest(rateState, clientKey(request.headers), Date.now())) {
    return Response.json({ error: 'Terlalu banyak permintaan. Coba lagi beberapa menit lagi.' }, { status: 429 })
  }

  let body: AnalisRequest
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'Format permintaan tidak valid.' }, { status: 400 })
  }

  if (!body || typeof body !== 'object' || !Array.isArray(body.messages) || !body.view) {
    return Response.json({ error: 'Pesan dan konteks peta wajib diisi.' }, { status: 400 })
  }

  const messages = trimHistory(body.messages)
  if (messages.length === 0 || messages[messages.length - 1]?.role !== 'user') {
    return Response.json({ error: 'Pertanyaan pengguna wajib menjadi pesan terakhir.' }, { status: 400 })
  }

  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  const payload = buildZonesPayload(getDb())
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of runAgent({
          client: client.messages,
          payload,
          view: body.view,
          areaName: areaName(body),
          messages,
        })) {
          controller.enqueue(frame(event))
        }
      } catch (err) {
        // runAgent yields its own errors; reaching here means the transport
        // itself broke, and the panel still deserves a readable last word.
        controller.enqueue(frame({
          type: 'error',
          message: err instanceof Error ? err.message : String(err),
        }))
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  })
}