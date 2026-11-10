import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { SYSTEM_PROMPT, viewContext, viewAreaName } from './prompt'
import type { AnalisView } from './contract'

describe('SYSTEM_PROMPT', () => {
  it('is a frozen constant with nothing interpolated', () => {
    // Read the SOURCE, not the evaluated export: `${...}` is consumed at
    // evaluation, so a prompt that DID interpolate would leave no trace in the
    // runtime string and pass a naive check.
    const src = readFileSync(new URL('./prompt.ts', import.meta.url), 'utf8')
    const literal = src.match(/export const SYSTEM_PROMPT = `([\s\S]*?)`\n/)?.[1] ?? ''
    expect(literal.length).toBeGreaterThan(0)   // the regex actually matched something
    expect(literal).not.toMatch(/\$\{/)
    // Anything volatile in here invalidates the prompt cache on every message.
    expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}T/)
  })

  it('defines the glossary the whole product depends on', () => {
    expect(SYSTEM_PROMPT).toContain('prospek')
    expect(SYSTEM_PROMPT).toContain('Customer')
    expect(SYSTEM_PROMPT).toContain('belum digarap')
  })

  it('forbids inventing data and requires tool-sourced numbers', () => {
    expect(SYSTEM_PROMPT).toMatch(/jangan.*mengarang/i)
  })

  it('confines web_search to market context', () => {
    expect(SYSTEM_PROMPT).toContain('web_search')
    expect(SYSTEM_PROMPT).toMatch(/data internal/i)
  })

  it('requires Indonesian output', () => {
    expect(SYSTEM_PROMPT).toMatch(/bahasa indonesia/i)
  })
})

describe('SYSTEM_PROMPT — the business it serves', () => {
  // The map was briefly retargeted to ceramics and the prompt was left behind
  // when it came back to glass. Nothing caught it, because nothing checked.
  it('speaks for MGF and flat glass', () => {
    expect(SYSTEM_PROMPT).toContain('Mulia Glass Float (MGF)')
    expect(SYSTEM_PROMPT).toMatch(/kaca lembaran/i)
  })

  it('carries no trace of the ceramics product', () => {
    expect(SYSTEM_PROMPT).not.toMatch(/keramik|granit|ceramic|tile|MKR/i)
  })

  it('defines all three kinds of buyer the map labels', () => {
    // placeKind in the tools is distributor | processor | retail; the model has
    // to know what each one means to use the filter sensibly.
    expect(SYSTEM_PROMPT).toMatch(/\*\*distributor\*\*/)
    expect(SYSTEM_PROMPT).toMatch(/\*\*prosesor\*\*/)
    expect(SYSTEM_PROMPT).toMatch(/\*\*toko kaca\*\*/)
  })

  it('names float producers as competitors, and brand stockists as prospects', () => {
    expect(SYSTEM_PROMPT).toMatch(/pabrik kaca float/i)
    expect(SYSTEM_PROMPT).toMatch(/asahimas/i)
  })
})

describe('viewContext', () => {
  it('names the open zone', () => {
    const out = viewContext(
      { level: 'kabupaten', areaCode: 'jawa-barat', islandCode: null, salesAreaCode: null, selectedMarkerId: null },
      'Jawa Barat',
    )
    expect(out).toContain('Jawa Barat')
  })

  it('says so when the user is looking at the whole country', () => {
    const out = viewContext(
      { level: 'province', areaCode: null, islandCode: null, salesAreaCode: null, selectedMarkerId: null },
      null,
    )
    expect(out).toContain('seluruh Indonesia')
  })
})

describe('viewAreaName', () => {
  const view = (over: Partial<AnalisView> = {}): AnalisView => ({
    level: 'province', areaCode: null, islandCode: null, salesAreaCode: null, selectedMarkerId: null, ...over,
  })

  it('names an open sales area rather than the whole country', () => {
    expect(viewAreaName(view({ salesAreaCode: 'area-2' }))).toBe('Area 2')
    expect(viewContext(view({ salesAreaCode: 'area-2' }), viewAreaName(view({ salesAreaCode: 'area-2' }))))
      .not.toContain('seluruh Indonesia')
  })

  it('lets an administrative area or island win over the sales area', () => {
    expect(viewAreaName(view({ areaCode: 'jawa-barat', salesAreaCode: 'area-1' }))).toBe('Jawa Barat')
    expect(viewAreaName(view({ islandCode: 'jawa', salesAreaCode: 'area-1' }))).toBe('Jawa')
  })

  it('is null for the whole country', () => {
    expect(viewAreaName(view())).toBeNull()
  })
})
