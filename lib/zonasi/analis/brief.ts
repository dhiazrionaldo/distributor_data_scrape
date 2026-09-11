/**
 * The national brief: what the model knows before it calls any tool.
 *
 * Ordered by prospects descending, matching the opportunity ranking the map's
 * shading already encodes — so the model's default reading of the country
 * agrees with what the user is looking at.
 *
 * Kept to a compact pipe-delimited table rather than markdown: 38 rows of
 * markdown table syntax costs several times the tokens for no extra clarity
 * to a model.
 */
import { summarize, type ZonesPayload } from '@/lib/zonasi/query/summarize'

export function buildBrief(payload: ZonesPayload): string {
  const provinces = summarize(payload.markers, 'province', null)

  const customers = provinces.reduce((n, p) => n + p.customers, 0)
  const prospects = provinces.reduce((n, p) => n + p.prospects, 0)
  // Derive from the actual rows being printed rather than trust payload.whitespaceCount,
  // so the brief's count always matches what the table displays.
  const whitespace = provinces.filter((p) => p.whitespace)

  const ranked = [...provinces].sort(
    (a, b) => b.prospects - a.prospects || a.name.localeCompare(b.name, 'id'),
  )

  const scraped = payload.lastRun?.finishedAt ?? null

  const rows = ranked.map((p) =>
    [
      p.code,
      p.name,
      String(p.customers),
      String(p.prospects),
      p.whitespace ? 'BELUM-DIGARAP' : '-',
    ].join(' | '),
  )

  return [
    '# Ringkasan Data Nasional (Peta Zonasi MKR)',
    '',
    `Terakhir dipindai: ${scraped ?? 'belum pernah dipindai'}`,
    `Total: ${customers} pelanggan MKR, ${prospects} prospek.`,
    `Provinsi belum digarap (ada prospek, nol pelanggan): ${whitespace.length}`,
    `Antrian review pencocokan: ${payload.reviewCount}`,
    '',
    '## Provinsi, urut prospek terbanyak',
    'kode | nama | pelanggan | prospek | status',
    ...rows,
  ].join('\n')
}
