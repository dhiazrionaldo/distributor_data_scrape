import { describe, it, expect } from 'vitest'
import { SYSTEM_PROMPT, viewContext } from './prompt'

describe('SYSTEM_PROMPT', () => {
  it('is a frozen constant with nothing interpolated', () => {
    // Anything volatile in here invalidates the prompt cache on every message.
    expect(SYSTEM_PROMPT).not.toMatch(/\$\{/)
    expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}T/)
  })

  it('defines the glossary the whole product depends on', () => {
    expect(SYSTEM_PROMPT).toContain('prospek')
    expect(SYSTEM_PROMPT).toContain('pelanggan')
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

describe('viewContext', () => {
  it('names the open zone', () => {
    const out = viewContext(
      { level: 'kabupaten', areaCode: 'jawa-barat', islandCode: null, selectedMarkerId: null },
      'Jawa Barat',
    )
    expect(out).toContain('Jawa Barat')
  })

  it('says so when the user is looking at the whole country', () => {
    const out = viewContext(
      { level: 'province', areaCode: null, islandCode: null, selectedMarkerId: null },
      null,
    )
    expect(out).toContain('seluruh Indonesia')
  })
})
