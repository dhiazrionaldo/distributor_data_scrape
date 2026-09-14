/**
 * A parser for exactly the markdown the Analis prompt permits: paragraphs,
 * bullet and numbered lists, bold, and links.
 *
 * Deliberately not react-markdown. The output format is already constrained by
 * the prompt, this repo keeps its dependency list short, and a pure function
 * is directly unit-testable. Anything unsupported degrades to plain text
 * rather than disappearing.
 */
export type MdSpan =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; text: string }
  | { kind: 'link'; text: string; href: string }

export type MdNode =
  | { kind: 'p'; spans: MdSpan[] }
  | { kind: 'ul'; items: MdSpan[][] }
  | { kind: 'ol'; items: MdSpan[][] }

const BULLET = /^[-*]\s+(.*)$/
const NUMBERED = /^\d+[.)]\s+(.*)$/
const HEADING = /^#{1,6}\s+(.*)$/
// Bold before link, so **[a](b)** does not split badly.
const INLINE = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g

/** Anything but http(s) is dropped — the model can emit whatever it likes. */
function safeHref(href: string): string | null {
  return /^https?:\/\//i.test(href) ? href : null
}

function parseSpans(line: string): MdSpan[] {
  const spans: MdSpan[] = []
  let last = 0

  for (const m of line.matchAll(INLINE)) {
    const at = m.index ?? 0
    if (at > last) spans.push({ kind: 'text', text: line.slice(last, at) })

    if (m[1] !== undefined) {
      spans.push({ kind: 'strong', text: m[1] })
    } else {
      const href = safeHref(m[3] ?? '')
      // An unsafe link keeps its visible text; only the href is discarded.
      spans.push(href ? { kind: 'link', text: m[2], href } : { kind: 'text', text: m[2] })
    }
    last = at + m[0].length
  }

  if (last < line.length) spans.push({ kind: 'text', text: line.slice(last) })
  return spans.length > 0 ? spans : [{ kind: 'text', text: line }]
}

export function parseMarkdown(src: string): MdNode[] {
  const nodes: MdNode[] = []
  // A blank line separates blocks; within a block, wrapped lines are one
  // paragraph, which is how the model actually emits prose.
  const blocks = src.trim().split(/\n\s*\n/)

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean)

    // The prompt rules out headings, and the model writes them anyway. A bold
    // line reads as the heading it meant; literal hashes read as a glitch.
    while (lines.length > 0 && HEADING.test(lines[0])) {
      nodes.push({ kind: 'p', spans: [{ kind: 'strong', text: lines.shift()!.match(HEADING)![1] }] })
    }
    if (lines.length === 0) continue

    const bullets = lines.every((l) => BULLET.test(l))
    if (bullets) {
      nodes.push({
        kind: 'ul',
        items: lines.map((l) => parseSpans(l.match(BULLET)![1])),
      })
      continue
    }

    const numbered = lines.every((l) => NUMBERED.test(l))
    if (numbered) {
      nodes.push({
        kind: 'ol',
        items: lines.map((l) => parseSpans(l.match(NUMBERED)![1])),
      })
      continue
    }

    nodes.push({ kind: 'p', spans: parseSpans(lines.join(' ')) })
  }

  return nodes
}
