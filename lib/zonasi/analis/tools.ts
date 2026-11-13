/**
 * The model's read-only window onto the scraped data.
 *
 * Every tool reads one in-memory ZonesPayload, built once per request. No SQL
 * here, no network, no writes — the aggregation is `summarize()`, which the
 * map already uses and which is already tested.
 *
 * Tool names and descriptions are English because the model reads them; only
 * the `summary` strings, which reach the UI, are Indonesian.
 */
import type Anthropic from '@anthropic-ai/sdk'
import { summarize, isProspectMarker } from '@/lib/zonasi/query/summarize'
import type { Marker, ZonesPayload } from '@/lib/zonasi/query/summarize'
import { areaByCode, ancestorsOf, childLevel } from '@/lib/zonasi/geo/areas'
import type { AreaLevel } from '@/lib/zonasi/types'

export interface ToolContext {
  payload: ZonesPayload
}

export interface ToolOutcome {
  /** JSON, handed back verbatim as the tool_result content. */
  content: string
  /** Indonesian one-liner for the panel's activity line. */
  summary: string
}

const DEFAULT_COMPANY_LIMIT = 25
const MAX_COMPANY_LIMIT = 100
const DEFAULT_SEARCH_LIMIT = 20
const MAX_SEARCH_LIMIT = 50

/** Which marker field carries the code at a given level. */
const CODE_FIELD: Record<AreaLevel, keyof Marker> = {
  province: 'provinceCode',
  kabupaten: 'kabCode',
  kecamatan: 'kecCode',
}

export const TOOL_DEFS: Anthropic.Tool[] = [
  {
    name: 'list_areas',
    description:
      'Roll up customer and prospect counts for every child area of a parent. ' +
      'Omit parentCode for the 38 provinces. Use this to compare territories ' +
      'and to answer "which area should we approach next".',
    input_schema: {
      type: 'object',
      properties: {
        level: {
          type: 'string',
          enum: ['province', 'kabupaten', 'kecamatan'],
          description: 'The level of the CHILD areas to return.',
        },
        parentCode: {
          type: 'string',
          description:
            'Code of the parent area. Omit for the national view. A province ' +
            'code is a name slug such as "jawa-barat"; kabupaten and kecamatan ' +
            'use numeric codes such as "32.16".',
        },
      },
      required: ['level'],
    },
  },
  {
    name: 'list_companies',
    description:
      'List the individual companies inside one area, at any level. Use this ' +
      'whenever the user asks who is in a territory, or for names, addresses ' +
      'or phone numbers.',
    input_schema: {
      type: 'object',
      properties: {
        areaCode: { type: 'string', description: 'Province slug, or kabupaten/kecamatan numeric code.' },
        kind: {
          type: 'string',
          enum: ['customer', 'prospect', 'all'],
          description: 'Existing MGF customers, prospects, or both. Defaults to all.',
        },
        placeKind: {
          type: 'string',
          enum: ['distributor', 'processor', 'retail'],
          description:
            'Optional channel filter. distributor = gudang or agen carrying regional '+
            'sheet stock; processor = tempering, laminating, mirror or kusen aluminium '+
            'workshop; retail = toko kaca cutting to size.',
        },
        limit: { type: 'number', description: 'Default 25, maximum 100.' },
      },
      required: ['areaCode'],
    },
  },
  {
    name: 'search_companies',
    description:
      'Find companies by name across the whole country. Use this to check ' +
      'whether a specific company appears in our data. Includes companies ' +
      'with no confirmed location on the map (located: "none"); those are ' +
      'excluded from every area-based tool\'s counts, so do not attribute ' +
      'them to a territory.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Substring of the company name, case-insensitive.' },
        limit: { type: 'number', description: 'Default 20, maximum 50.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_area',
    description:
      'One area in full: its own counts, its ancestor chain, and the rollup ' +
      'of its children. Use this to focus on a single territory.',
    input_schema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'Province slug, or kabupaten/kecamatan numeric code.' },
      },
      required: ['code'],
    },
  },
  {
    name: 'data_overview',
    description:
      'Totals, business-type breakdown, and when the data was last scraped. ' +
      'Call this before making any claim about how current or complete the ' +
      'data is.',
    input_schema: { type: 'object', properties: {} },
  },
]

/**
 * Anthropic-hosted. Haiku 4.5 takes the 2025 variant; web_search_20260209
 * requires Opus 4.6+ or Sonnet 4.6+ and is rejected here.
 */
export const WEB_SEARCH_TOOL = {
  type: 'web_search_20250305' as const,
  name: 'web_search' as const,
  max_uses: 3,
  user_location: {
    type: 'approximate' as const,
    country: 'ID',
    timezone: 'Asia/Jakarta',
  },
}

function ok(data: unknown, summary: string): ToolOutcome {
  return { content: JSON.stringify(data), summary }
}

function notFound(code: string): ToolOutcome {
  return ok(
    { error: `Area dengan kode "${code}" tidak ditemukan.` },
    `mencari area ${code}`,
  )
}

function badRequest(message: string, summary: string): ToolOutcome {
  return ok({ error: message }, summary)
}

/** Markers a polygon actually claimed, so tool counts match the map's. */
function locatedIn(markers: Marker[], level: AreaLevel, code: string): Marker[] {
  const field = CODE_FIELD[level]
  return markers.filter((m) => m.located !== 'none' && m[field] === code)
}

function company(m: Marker) {
  return {
    name: m.name,
    kind: m.kind,
    placeKind: m.placeKind,
    city: m.city,
    address: m.address,
    phone: m.phone,
    website: m.website,
    rating: m.rating,
    ratingCount: m.ratingCount,
    provinceCode: m.provinceCode,
    // 'none' here means unmapped: search_companies returns these, area tools don't.
    located: m.located,
  }
}

/** Prospects first — the ones worth a visit — then by how established they look. */
function byOpportunity(a: Marker, b: Marker): number {
  if (a.kind !== b.kind) return a.kind === 'prospect' ? -1 : 1
  return (b.ratingCount ?? 0) - (a.ratingCount ?? 0)
}

function clamp(n: unknown, fallback: number, max: number): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0
    ? Math.min(Math.floor(n), max)
    : fallback
}

const VALID_LEVELS: AreaLevel[] = ['province', 'kabupaten', 'kecamatan']

function listAreas(input: Record<string, unknown>, ctx: ToolContext): ToolOutcome {
  const levelInput = input.level
  if (typeof levelInput !== 'string' || !VALID_LEVELS.includes(levelInput as AreaLevel)) {
    return badRequest(
      `Level "${String(levelInput)}" tidak dikenal. Gunakan "province", "kabupaten", atau "kecamatan".`,
      `level tidak dikenal: ${String(levelInput)}`,
    )
  }
  const level = levelInput as AreaLevel
  const parentCode = typeof input.parentCode === 'string' ? input.parentCode : null

  // summarize() enumerates childrenOf(parentCode) — whose level the parent
  // fixes — but buckets counts under `level`. Province codes are name slugs
  // and kab/kec codes are numeric, so a mismatch doesn't partially collide:
  // every lookup misses and the result is a confident all-zero, not a
  // visible error. Reject the mismatch instead of summarizing it.
  if (parentCode === null) {
    if (level !== 'province') {
      return badRequest(
        `Tanpa parentCode, level harus "province" (wilayah nasional).`,
        `level tidak cocok: ${level}`,
      )
    }
  } else {
    const parent = areaByCode(parentCode)
    if (!parent) return notFound(parentCode)
    const expected = childLevel(parent.level)
    if (!expected) {
      return badRequest(
        `Wilayah "${parentCode}" sudah level terdalam (kecamatan) dan tidak punya anak wilayah.`,
        `parentCode tanpa anak: ${parentCode}`,
      )
    }
    if (level !== expected) {
      return badRequest(
        `Level "${level}" tidak cocok dengan anak dari "${parentCode}"; gunakan level "${expected}".`,
        `level tidak cocok: ${level}`,
      )
    }
  }

  const areas = summarize(ctx.payload.markers, level, parentCode)
  return ok(
    { level, parentCode, areas },
    `meringkas ${areas.length} wilayah`,
  )
}

function listCompanies(input: Record<string, unknown>, ctx: ToolContext): ToolOutcome {
  const code = String(input.areaCode ?? '')
  const area = areaByCode(code)
  if (!area) return notFound(code)

  const kind = input.kind === 'customer' || input.kind === 'prospect' ? input.kind : 'all'
  const placeKind = input.placeKind === 'distributor' || input.placeKind === 'processor'
    || input.placeKind === 'retail'
    ? input.placeKind
    : null
  const limit = clamp(input.limit, DEFAULT_COMPANY_LIMIT, MAX_COMPANY_LIMIT)

  let rows = locatedIn(ctx.payload.markers, area.level, area.code)
  if (kind !== 'all') rows = rows.filter((m) => m.kind === kind)
  if (placeKind) rows = rows.filter((m) => m.placeKind === placeKind)

  const sorted = [...rows].sort(byOpportunity)

  return ok(
    {
      area: { code: area.code, name: area.name, level: area.level },
      total: sorted.length,
      limit,
      companies: sorted.slice(0, limit).map(company),
    },
    `membaca perusahaan di ${area.name}`,
  )
}

function searchCompanies(input: Record<string, unknown>, ctx: ToolContext): ToolOutcome {
  const query = String(input.query ?? '').toLowerCase().trim()
  const limit = clamp(input.limit, DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT)

  const hits = query.length === 0
    ? []
    : ctx.payload.markers.filter((m) => m.name.toLowerCase().includes(query))

  return ok(
    { query, total: hits.length, companies: hits.slice(0, limit).map(company) },
    `mencari "${query}"`,
  )
}

function getArea(input: Record<string, unknown>, ctx: ToolContext): ToolOutcome {
  const code = String(input.code ?? '')
  const area = areaByCode(code)
  if (!area) return notFound(code)

  const own = locatedIn(ctx.payload.markers, area.level, area.code)
  const customers = own.filter((m) => m.kind === 'customer').length
  // Not `own.length - customers`: a processor is on the map but is not a
  // distributor opening, and the analyst must report the map's own number.
  const prospects = own.filter(isProspectMarker).length

  const next = childLevel(area.level)

  return ok(
    {
      area: {
        code: area.code,
        name: area.name,
        level: area.level,
        customers,
        prospects,
        whitespace: prospects > 0 && customers === 0,
      },
      ancestors: ancestorsOf(area.code).map((a) => ({
        code: a.code, name: a.name, level: a.level,
      })),
      children: next ? summarize(ctx.payload.markers, next, area.code) : [],
    },
    `membuka ${area.name}`,
  )
}

function dataOverview(_input: Record<string, unknown>, ctx: ToolContext): ToolOutcome {
  const { markers, lastRun, reviewCount, unplacedCustomers } = ctx.payload
  const located = markers.filter((m) => m.located !== 'none')

  const byPlaceKind = { distributor: 0, processor: 0, retail: 0, unknown: 0 }
  for (const m of located) {
    if (m.placeKind === 'distributor') byPlaceKind.distributor++
    else if (m.placeKind === 'processor') byPlaceKind.processor++
    else if (m.placeKind === 'retail') byPlaceKind.retail++
    else if (m.placeKind === 'unknown') byPlaceKind.unknown++
  }

  const customers = located.filter((m) => m.kind === 'customer').length

  return ok(
    {
      customers,
      prospects: located.filter(isProspectMarker).length,
      totalMapped: located.length,
      unmapped: markers.length - located.length,
      byPlaceKind,
      reviewQueue: reviewCount,
      customersWithoutCoordinates: unplacedCustomers.length,
      lastScrapedAt: lastRun?.finishedAt ?? null,
      lastScrapeStatus: lastRun?.status ?? null,
    },
    'membaca ringkasan data',
  )
}

const HANDLERS: Record<
  string,
  (input: Record<string, unknown>, ctx: ToolContext) => ToolOutcome
> = {
  list_areas: listAreas,
  list_companies: listCompanies,
  search_companies: searchCompanies,
  get_area: getArea,
  data_overview: dataOverview,
}

/**
 * Never throws. A thrown error inside the agent loop would abandon a
 * half-streamed answer; an error *result* lets the model recover and say what
 * went wrong in Indonesian.
 */
export function runTool(name: string, input: unknown, ctx: ToolContext): ToolOutcome {
  const handler = HANDLERS[name]
  if (!handler) {
    return ok({ error: `Tool "${name}" tidak dikenal.` }, `tool tak dikenal: ${name}`)
  }
  try {
    return handler((input ?? {}) as Record<string, unknown>, ctx)
  } catch (err) {
    return ok(
      { error: err instanceof Error ? err.message : String(err) },
      `gagal menjalankan ${name}`,
    )
  }
}
