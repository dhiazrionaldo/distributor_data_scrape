'use client'

import { useCallback, useRef, useState } from 'react'
import type {
  AnalisEvent, AnalisView, ChatMessage, Source,
} from '@/lib/zonasi/analis/contract'

/**
 * Drives the Analis chat: send a question, stream the answer back.
 *
 * The chat POSTs, so EventSource is unavailable and the body stream is parsed
 * by hand. Frames are `data:` lines separated by a blank line, and a chunk can
 * split mid-frame — hence the carry-over buffer.
 */
export function useAnalis(view: AnalisView) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [busy, setBusy] = useState(false)
  const [activity, setActivity] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Read inside send() so a request always carries the latest view without
  // re-creating the callback on every map click.
  const viewRef = useRef(view)
  viewRef.current = view

  const apply = useCallback((event: AnalisEvent) => {
    switch (event.type) {
      case 'text':
        setActivity(null)
        setMessages((prev) => {
          const next = [...prev]
          const last = next[next.length - 1]
          if (last?.role === 'assistant') {
            next[next.length - 1] = { ...last, content: last.content + event.delta }
          } else {
            next.push({ role: 'assistant', content: event.delta })
          }
          return next
        })
        break

      case 'tool':
        setActivity(event.summary)
        break

      case 'sources':
        setMessages((prev) => {
          const next = [...prev]
          const last = next[next.length - 1]
          // A search can finish before the model writes a word, so the
          // sources may arrive first and need a bubble to hang on.
          const target: ChatMessage =
            last?.role === 'assistant' ? last : { role: 'assistant', content: '' }
          const merged: Source[] = [...(target.sources ?? [])]
          for (const s of event.items) {
            if (!merged.some((m) => m.url === s.url)) merged.push(s)
          }
          if (last?.role === 'assistant') next[next.length - 1] = { ...target, sources: merged }
          else next.push({ ...target, sources: merged })
          return next
        })
        break

      case 'error':
        setError(event.message)
        break

      case 'done':
        setActivity(null)
        break
    }
  }, [])

  const send = useCallback(async (text: string) => {
    const question = text.trim()
    if (question.length === 0 || busy) return

    setError(null)
    setBusy(true)
    setActivity('Menganalisis data…')

    const history: ChatMessage[] = [...messages, { role: 'user', content: question }]
    setMessages(history)

    try {
      const res = await fetch('/api/analis', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // Sources are display-only; the server has no use for them.
        body: JSON.stringify({
          messages: history.map(({ role, content }) => ({ role, content })),
          view: viewRef.current,
        }),
      })

      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setError(body.error ?? `Gagal menghubungi analis (${res.status}).`)
        return
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        const frames = buffer.split('\n\n')
        // The tail may be a partial frame; keep it for the next chunk.
        buffer = frames.pop() ?? ''

        for (const frame of frames) {
          const line = frame.trim()
          if (!line.startsWith('data:')) continue
          try {
            apply(JSON.parse(line.slice(5).trim()) as AnalisEvent)
          } catch {
            // A frame we cannot parse is not worth killing the answer over.
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
      setActivity(null)
    }
  }, [messages, busy, apply])

  const reset = useCallback(() => {
    setMessages([])
    setError(null)
    setActivity(null)
  }, [])

  return { messages, busy, activity, error, send, reset }
}
