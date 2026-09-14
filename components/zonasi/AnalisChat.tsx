'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { Bot, Loader2, MessageCircle, RotateCcw, Send, X } from 'lucide-react'
import type { AnalisView } from '@/lib/zonasi/analis/contract'
import { useAnalis } from '@/lib/zonasi/client/useAnalis'
import { parseMarkdown, type MdSpan } from '@/lib/zonasi/client/markdown'

interface AnalisChatProps {
  view: AnalisView
}

const suggestions = [
  'Wilayah mana yang paling layak digarap?',
  'Bandingkan distributor dan toko keramik di zona ini.',
]

function Spans({ spans }: { spans: MdSpan[] }) {
  return (
    <>
      {spans.map((s, i) => {
        if (s.kind === 'strong') return <strong key={i} className="font-semibold">{s.text}</strong>
        if (s.kind === 'link') {
          return (
            <a key={i} href={s.href} target="_blank" rel="noopener noreferrer" className="text-emerald-700 underline underline-offset-2">
              {s.text}
            </a>
          )
        }
        return <span key={i}>{s.text}</span>
      })}
    </>
  )
}

function Markdown({ source }: { source: string }) {
  return (
    <div className="space-y-2 leading-relaxed">
      {parseMarkdown(source).map((node, i) => {
        if (node.kind === 'ul') {
          return (
            <ul key={i} className="list-disc space-y-1 pl-4">
              {node.items.map((item, j) => <li key={j}><Spans spans={item} /></li>)}
            </ul>
          )
        }
        if (node.kind === 'ol') {
          return (
            <ol key={i} className="list-decimal space-y-1 pl-4">
              {node.items.map((item, j) => <li key={j}><Spans spans={item} /></li>)}
            </ol>
          )
        }
        return <p key={i}><Spans spans={node.spans} /></p>
      })}
    </div>
  )
}

/**
 * The market-research chat, floating over the map.
 *
 * It overlays rather than replaces the detail pane: the pane holds the
 * selection the conversation is about, and closing it would discard exactly
 * the context the chat is carrying.
 */
export function AnalisChat({ view }: AnalisChatProps) {
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const { messages, busy, activity, error, send, reset } = useAnalis(view)
  const scrollRef = useRef<HTMLDivElement>(null)

  // Follow the answer as it streams in.
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, activity, error])

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = input
    setInput('')
    void send(text)
  }

  return (
    <div className="fixed bottom-4 left-4 z-40">
      {open && (
        <section
          className="mb-3 flex h-[min(620px,calc(100dvh-100px))] w-[min(420px,calc(100vw-32px))] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl"
          aria-label="Analis pasar"
          onKeyDown={(e) => {
            // Escape belongs to the chat, not the map behind it.
            if (e.key === 'Escape') {
              e.stopPropagation()
              setOpen(false)
            }
          }}
        >
          <header className="flex items-center justify-between border-b border-border bg-emerald-700 px-4 py-3 text-white">
            <div className="flex items-center gap-2">
              <Bot size={18} aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold">AI Market Research</p>
                <p className="text-[11px] text-emerald-100">Strategi penjualan keramik Indonesia</p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {messages.length > 0 && (
                <button type="button" onClick={reset} disabled={busy} aria-label="Mulai percakapan baru" title="Mulai percakapan baru" className="rounded-md p-1.5 hover:bg-emerald-800 disabled:opacity-50">
                  <RotateCcw size={16} aria-hidden="true" />
                </button>
              )}
              <button type="button" onClick={() => setOpen(false)} aria-label="Tutup analis" className="rounded-md p-1.5 hover:bg-emerald-800">
                <X size={17} aria-hidden="true" />
              </button>
            </div>
          </header>

          <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-sm">
            {messages.length === 0 && (
              <div className="space-y-3 text-muted-foreground">
                <p>Tanyakan peluang wilayah, strategi distributor, toko bangunan, atau sentimen pasar keramik.</p>
                <div className="space-y-2">
                  {suggestions.map((suggestion) => (
                    <button key={suggestion} type="button" onClick={() => void send(suggestion)} className="block w-full rounded-lg border border-border px-3 py-2 text-left text-xs hover:border-emerald-600 hover:bg-emerald-50">
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((message, index) => (
              <div key={`${message.role}-${index}`} className={message.role === 'user' ? 'ml-8 rounded-lg bg-muted px-3 py-2' : 'mr-4 rounded-lg border border-border px-3 py-2'}>
                {message.role === 'user'
                  ? <p className="whitespace-pre-wrap leading-relaxed">{message.content}</p>
                  : <Markdown source={message.content} />}
                {message.sources && message.sources.length > 0 && (
                  <ul className="mt-2 space-y-1 border-t border-border pt-2">
                    {message.sources.map((source) => (
                      <li key={source.url} className="truncate text-[11px]">
                        <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-emerald-700 underline underline-offset-2">
                          {source.title}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
            {activity && (
              <p className="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                {activity}
              </p>
            )}
            {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
          </div>

          <form onSubmit={onSubmit} className="flex gap-2 border-t border-border p-3">
            <input value={input} onChange={(event) => setInput(event.target.value)} disabled={busy} placeholder="Tulis pertanyaan…" aria-label="Pertanyaan untuk analis pasar" className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-emerald-600" />
            <button type="submit" disabled={busy || !input.trim()} aria-label="Kirim pertanyaan" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50">
              {busy ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <Send size={17} aria-hidden="true" />}
            </button>
          </form>
        </section>
      )}
      {!open && <button type="button" onClick={() => setOpen(true)} aria-label="Buka analis pasar" title="Analis pasar" className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-700 text-white shadow-lg transition-transform hover:scale-105 hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"><MessageCircle size={23} aria-hidden="true" /></button>}
    </div>
  )
}
