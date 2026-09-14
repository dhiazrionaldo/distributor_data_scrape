import { describe, it, expect } from 'vitest'
import { parseMarkdown } from './markdown'

describe('parseMarkdown', () => {
  it('reads a plain paragraph', () => {
    expect(parseMarkdown('Halo dunia')).toEqual([
      { kind: 'p', spans: [{ kind: 'text', text: 'Halo dunia' }] },
    ])
  })

  it('splits paragraphs on a blank line', () => {
    expect(parseMarkdown('Satu\n\nDua')).toHaveLength(2)
  })

  it('joins wrapped lines into one paragraph', () => {
    const out = parseMarkdown('baris satu\nbaris dua')
    expect(out).toHaveLength(1)
    expect(out[0]).toEqual({
      kind: 'p', spans: [{ kind: 'text', text: 'baris satu baris dua' }],
    })
  })

  it('reads a bullet list', () => {
    const out = parseMarkdown('- Jambi\n- Bali')
    expect(out).toEqual([
      { kind: 'ul', items: [
        [{ kind: 'text', text: 'Jambi' }],
        [{ kind: 'text', text: 'Bali' }],
      ] },
    ])
  })

  it('reads a numbered list', () => {
    const out = parseMarkdown('1. Jambi\n2. Bali')
    expect(out[0].kind).toBe('ol')
  })

  it('reads bold', () => {
    expect(parseMarkdown('ada **108 prospek** di sana')[0]).toEqual({
      kind: 'p',
      spans: [
        { kind: 'text', text: 'ada ' },
        { kind: 'strong', text: '108 prospek' },
        { kind: 'text', text: ' di sana' },
      ],
    })
  })

  it('reads links', () => {
    const node = parseMarkdown('lihat [sumber](https://contoh.id)')[0]
    expect(node.kind === 'p' && node.spans).toEqual([
      { kind: 'text', text: 'lihat ' },
      { kind: 'link', text: 'sumber', href: 'https://contoh.id' },
    ])
  })

  it('reads bold and links in the same line', () => {
    const node = parseMarkdown('**Jambi** — [data](https://a.id)')[0]
    expect(node.kind === 'p' && node.spans.map((s) => s.kind)).toEqual(['strong', 'text', 'link'])
  })

  it('renders a heading as a bold line rather than literal hashes', () => {
    expect(parseMarkdown('## Tren Pasar\nPermintaan naik.')).toEqual([
      { kind: 'p', spans: [{ kind: 'strong', text: 'Tren Pasar' }] },
      { kind: 'p', spans: [{ kind: 'text', text: 'Permintaan naik.' }] },
    ])
  })

  it('leaves unsupported syntax as plain text', () => {
    expect(parseMarkdown('> kutipan')[0]).toEqual({
      kind: 'p', spans: [{ kind: 'text', text: '> kutipan' }],
    })
  })

  it('drops javascript: links rather than rendering them', () => {
    const node = parseMarkdown('[x](javascript:alert(1))')[0]
    expect(node.kind).toBe('p')
    if (node.kind === 'p') expect(node.spans.every((s) => s.kind !== 'link')).toBe(true)
  })

  it('returns nothing for empty input', () => {
    expect(parseMarkdown('   ')).toEqual([])
  })
})
