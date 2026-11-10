import { describe, it, expect } from 'vitest'
import { readCustomerInput } from './customerForm'

function form(over: Record<string, string> = {}): FormData {
  const fd = new FormData()
  const base: Record<string, string> = {
    name: 'PT KACA JAYA', city: 'JAKARTA', provinceCode: 'dki-jakarta',
  }
  for (const [k, v] of Object.entries({ ...base, ...over })) fd.set(k, v)
  return fd
}

describe('readCustomerInput', () => {
  it('reads a complete form', () => {
    const res = readCustomerInput(form({
      title: 'PT', addr1: 'JL MERDEKA 10', postal: '10110',
      phone: '0215550001', lat: '-6.2088', lng: '106.8456',
    }))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.input).toEqual({
      title: 'PT', name: 'PT KACA JAYA',
      addr1: 'JL MERDEKA 10', addr2: null, addr3: null,
      city: 'JAKARTA', provinceCode: 'dki-jakarta', postal: '10110',
      phone: '0215550001', lat: -6.2088, lng: 106.8456,
    })
  })

  it('treats blank optional fields as absent rather than empty strings', () => {
    const res = readCustomerInput(form({ title: '   ', phone: '' }))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.input.title).toBeNull()
    expect(res.input.phone).toBeNull()
    expect(res.input.lat).toBeNull()
    expect(res.input.lng).toBeNull()
  })

  it('refuses a missing name', () => {
    const res = readCustomerInput(form({ name: '  ' }))
    expect(res).toEqual({ ok: false, error: 'Nama wajib diisi.' })
  })

  // customers.city is NOT NULL, and this is the field a prospect with no
  // Google city arrives with blank.
  it('refuses a missing city', () => {
    const res = readCustomerInput(form({ city: '' }))
    expect(res).toEqual({ ok: false, error: 'Kota wajib diisi.' })
  })

  it('falls back to the city when no province is given', () => {
    const res = readCustomerInput(form({ provinceCode: '', city: 'JAKARTA' }))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.input.provinceCode).toBe('dki-jakarta')
  })

  it('refuses a province it cannot resolve', () => {
    const res = readCustomerInput(form({ provinceCode: 'atlantis', city: 'ATLANTIS' }))
    expect(res).toEqual({ ok: false, error: 'Provinsi wajib diisi.' })
  })

  // Half a coordinate puts a marker nowhere, so it is refused rather than
  // quietly dropped.
  it('refuses one coordinate without the other', () => {
    expect(readCustomerInput(form({ lat: '-6.2' }))).toEqual({
      ok: false, error: 'Isi latitude dan longitude, atau kosongkan keduanya.',
    })
    expect(readCustomerInput(form({ lng: '106.8' }))).toEqual({
      ok: false, error: 'Isi latitude dan longitude, atau kosongkan keduanya.',
    })
  })

  it('refuses coordinates outside Indonesia', () => {
    const res = readCustomerInput(form({ lat: '51.5', lng: '-0.12' }))
    expect(res).toEqual({ ok: false, error: 'Koordinat di luar wilayah Indonesia.' })
  })

  it('refuses a coordinate that is not a number', () => {
    const res = readCustomerInput(form({ lat: 'utara', lng: '106.8' }))
    expect(res).toEqual({ ok: false, error: 'Isi latitude dan longitude, atau kosongkan keduanya.' })
  })
})
