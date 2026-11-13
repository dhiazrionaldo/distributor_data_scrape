import { describe, it, expect } from 'vitest'
import { runTool, TOOL_DEFS } from './tools'
import { makeMarker, makePayload } from './fixtures'

// 'jawa-barat' is a real province slug; '32.16' is Kab. Bekasi. Both exist in
// the shipped area index, so areaByCode resolves them.
const ctx = {
  payload: makePayload({
    markers: [
      makeMarker({
        id: 'p:1', name: 'Toko Kaca Bekasi', provinceCode: 'jawa-barat',
        kabCode: '32.16', kind: 'prospect', placeKind: 'retail',
        ratingCount: 40,
      }),
      makeMarker({
        id: 'p:2', name: 'CV Sinar Kaca', provinceCode: 'jawa-barat',
        kabCode: '32.16', kind: 'prospect', placeKind: 'distributor',
        ratingCount: 90,
      }),
      makeMarker({
        id: 'c:1', name: 'PT Pelanggan Lama', provinceCode: 'jawa-barat',
        kabCode: '32.16', kind: 'customer', placeKind: null,
      }),
      makeMarker({
        id: 'p:3', name: 'PT Luar Zona', provinceCode: 'bali', kind: 'prospect',
      }),
      makeMarker({
        id: 'p:4', name: 'PT Tak Terpetakan', provinceCode: 'jawa-barat',
        kabCode: '32.16', located: 'none',
      }),
    ],
  }),
}

const parse = (name: string, input: unknown) =>
  JSON.parse(runTool(name, input, ctx).content)

describe('TOOL_DEFS', () => {
  it('exposes exactly the five local tools', () => {
    expect(TOOL_DEFS.map((t) => t.name).sort()).toEqual([
      'data_overview', 'get_area', 'list_areas', 'list_companies',
      'search_companies',
    ])
  })

  it('describes the glass business, not ceramics', () => {
    // The model reads these descriptions as instructions, same as the prompt.
    const text = JSON.stringify(TOOL_DEFS)
    expect(text).not.toMatch(/MKR|keramik|ceramic|toko bangunan/i)
    expect(text).toContain('MGF')
  })
})

describe('list_areas', () => {
  // One of the two prospects in this fixture is `retail`, and `prospects` now
  // means distributor openings only — MG sells to distributors, so a retail
  // shop is not one. The analyst has to report the same number the map shows.
  it('rolls up the nation when no parent is given', () => {
    const out = parse('list_areas', { level: 'province' })
    const jabar = out.areas.find((a: { code: string }) => a.code === 'jawa-barat')
    expect(jabar).toMatchObject({ customers: 1, prospects: 1 })
  })

  it('rolls up children of a parent', () => {
    const out = parse('list_areas', { level: 'kabupaten', parentCode: 'jawa-barat' })
    const bekasi = out.areas.find((a: { code: string }) => a.code === '32.16')
    expect(bekasi).toMatchObject({ prospects: 1, whitespace: false })
  })

  // A level/parentCode mismatch must error, not return well-formed zeros:
  // summarize() enumerates children at the parent's fixed level but buckets
  // counts under the requested level, so a mismatch silently misses every
  // lookup. Assert an error result, not `out.areas` with all-zero rows.
  it('rejects a bare kecamatan level with no parentCode', () => {
    const out = parse('list_areas', { level: 'kecamatan' })
    expect(out.error).toBeTruthy()
    expect(out.areas).toBeUndefined()
  })

  it('rejects a bare kabupaten level with no parentCode', () => {
    const out = parse('list_areas', { level: 'kabupaten' })
    expect(out.error).toBeTruthy()
    expect(out.areas).toBeUndefined()
  })

  it('rejects a level that does not match the parent\'s child level', () => {
    const out = parse('list_areas', { level: 'province', parentCode: 'jawa-barat' })
    expect(out.error).toBeTruthy()
    expect(out.areas).toBeUndefined()
  })

  it('reports not found for an unknown parentCode rather than zero rows', () => {
    const out = parse('list_areas', { level: 'kabupaten', parentCode: 'tidak-ada' })
    expect(out.error).toContain('tidak ditemukan')
    expect(out.areas).toBeUndefined()
  })
})

describe('list_companies', () => {
  it('returns companies in the area, prospects first then by rating count', () => {
    const out = parse('list_companies', { areaCode: '32.16' })
    expect(out.companies.map((c: { name: string }) => c.name)).toEqual([
      'CV Sinar Kaca', 'Toko Kaca Bekasi', 'PT Pelanggan Lama',
    ])
  })

  it('excludes markers no polygon claimed', () => {
    const out = parse('list_companies', { areaCode: '32.16' })
    expect(JSON.stringify(out)).not.toContain('PT Tak Terpetakan')
  })

  it('filters by kind', () => {
    const out = parse('list_companies', { areaCode: '32.16', kind: 'customer' })
    expect(out.companies).toHaveLength(1)
    expect(out.companies[0].name).toBe('PT Pelanggan Lama')
  })

  it('filters by placeKind', () => {
    const out = parse('list_companies', { areaCode: '32.16', placeKind: 'retail' })
    expect(out.companies).toHaveLength(1)
    expect(out.companies[0].name).toBe('Toko Kaca Bekasi')
  })

  it('caps the limit at 100', () => {
    const out = parse('list_companies', { areaCode: '32.16', limit: 5000 })
    expect(out.limit).toBe(100)
  })

  it('reports not found for an unknown code rather than throwing', () => {
    const out = parse('list_companies', { areaCode: 'tidak-ada' })
    expect(out.error).toContain('tidak ditemukan')
  })

  it('matches at province level too', () => {
    const out = parse('list_companies', { areaCode: 'bali' })
    expect(out.companies).toHaveLength(1)
  })
})

describe('search_companies', () => {
  it('matches on name, case-insensitively, across every area', () => {
    const out = parse('search_companies', { query: 'kaca' })
    expect(out.companies.map((c: { name: string }) => c.name).sort()).toEqual([
      'CV Sinar Kaca', 'Toko Kaca Bekasi',
    ])
  })

  it('returns an empty list rather than an error when nothing matches', () => {
    const out = parse('search_companies', { query: 'zzzz' })
    expect(out.companies).toEqual([])
  })

  // Unlike list_companies/get_area/data_overview, search must not drop
  // markers no polygon claimed — but it must flag them, so the model doesn't
  // attribute an unmapped company to a territory whose counts exclude it.
  it('includes unmapped companies, flagged with located: "none"', () => {
    const out = parse('search_companies', { query: 'Terpetakan' })
    expect(out.companies).toHaveLength(1)
    expect(out.companies[0]).toMatchObject({ name: 'PT Tak Terpetakan', located: 'none' })
  })
})

describe('get_area', () => {
  it('returns the area, its ancestors, and its children', () => {
    const out = parse('get_area', { code: '32.16' })
    expect(out.area).toMatchObject({ code: '32.16', prospects: 1, customers: 1 })
    expect(out.ancestors.map((a: { code: string }) => a.code)).toContain('jawa-barat')
    // Exact, not `Array.isArray`: Kab. Bekasi has 23 kecamatan in the shipped
    // geo index, and every one must survive to the model — an empty array
    // would satisfy a shape-only check while telling the model nothing.
    expect(out.children).toHaveLength(23)
    expect(out.children.every((c: { level: string }) => c.level === 'kecamatan')).toBe(true)
  })

  // '32.16.19' is Kec. Cikarang Selatan, the deepest level — childLevel()
  // returns null there, and the tool must yield [] rather than throwing.
  it('returns no children for a kecamatan, the deepest level', () => {
    const kec = parse('get_area', { code: '32.16.19' })
    expect(kec.area).toMatchObject({ code: '32.16.19', level: 'kecamatan' })
    expect(kec.children).toEqual([])
  })

  it('reports not found rather than throwing', () => {
    expect(parse('get_area', { code: 'tidak-ada' }).error).toContain('tidak ditemukan')
  })
})

describe('data_overview', () => {
  // Two of the three non-customer markers here are distributors; the third is
  // retail, which `prospects` no longer counts. `byPlaceKind` still reports it,
  // because that field is the trade breakdown rather than the opening count.
  it('summarises the dataset and its freshness', () => {
    const out = parse('data_overview', {})
    expect(out).toMatchObject({ customers: 1, prospects: 2, lastScrapedAt: null })
    expect(out.byPlaceKind).toMatchObject({ retail: 1, distributor: 2 })
  })
})

describe('runTool', () => {
  it('returns an error outcome for an unknown tool instead of throwing', () => {
    expect(parse('tidak_ada_tool', {}).error).toBeTruthy()
  })

  // The summary is what the panel shows while the loop runs, so every tool
  // must produce a real one. `toMatch(/[a-z]/)` would pass on the
  // unknown-tool fallback and on any stray English string.
  it('gives every tool a non-empty Indonesian activity summary', () => {
    const inputs: Record<string, unknown> = {
      list_areas: { level: 'province' },
      list_companies: { areaCode: '32.16' },
      search_companies: { query: 'kaca' },
      get_area: { code: '32.16' },
      data_overview: {},
    }
    for (const def of TOOL_DEFS) {
      const { summary } = runTool(def.name, inputs[def.name], ctx)
      expect(summary.length).toBeGreaterThan(0)
      expect(summary).not.toContain('tak dikenal')
    }
  })

  it('names the area in the summary, so the panel can say where it is looking', () => {
    expect(runTool('list_companies', { areaCode: '32.16' }, ctx).summary)
      .toContain('Bekasi')
  })
})
