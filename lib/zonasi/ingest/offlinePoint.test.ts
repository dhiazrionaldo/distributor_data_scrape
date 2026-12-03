import { describe, it, expect } from 'vitest'
import {
  pickTwinPoint, centroidFor, planOfflinePlacement,
  type TwinSource, type PlacementInput,
} from './offlinePoint'
import { buildKabIndex, resolveKabupaten } from './kota'
import { allAreas } from '@/lib/zonasi/geo/areas'
import { locate } from '@/lib/zonasi/geo/locate'

const twin = (o: Partial<TwinSource> = {}): TwinSource => ({
  code: '0001206347', lat: -6.2, lng: 106.8, geocodeStatus: 'exact', kabCode: '31.73', ...o,
})

describe('pickTwinPoint', () => {
  /**
   * 133 of the new ERP rows share a canonical name with a customer that is
   * already geocoded, 41 of them inside the same regency. Copying that point
   * is the cheapest real coordinate available: it was already paid for.
   */
  it('copies the point of a twin in the same regency', () => {
    expect(pickTwinPoint([twin()], '31.73')).toEqual({
      lat: -6.2, lng: 106.8, fromCode: '0001206347', status: 'exact',
    })
  })

  // A generic trade name repeats across the country; same name in another
  // regency is a different business, which is why the gate exists at all.
  it('ignores a twin in another regency', () => {
    expect(pickTwinPoint([twin({ kabCode: '32.16' })], '31.73')).toBeNull()
  })

  /**
   * A `city_centroid` twin is the geocoder admitting it only knew the city.
   * Copying it onto a second row would turn one honest guess into two rows
   * that look independently sourced.
   */
  it('never copies a city_centroid twin', () => {
    expect(pickTwinPoint([twin({ geocodeStatus: 'city_centroid' })], '31.73')).toBeNull()
  })

  it('prefers an exact twin over an approximate one', () => {
    const chosen = pickTwinPoint([
      twin({ code: 'APPROX', geocodeStatus: 'approximate', lat: -6.9, lng: 107.6 }),
      twin({ code: 'EXACT', geocodeStatus: 'exact' }),
    ], '31.73')
    expect(chosen?.fromCode).toBe('EXACT')
  })

  /**
   * Two twins of equal standing that sit far apart disagree about where the
   * business is, and this runs with nobody watching. The review queue is
   * where a disagreement gets decided, so the honest answer here is none.
   */
  it('returns nothing when two equal twins disagree about the location', () => {
    const far = pickTwinPoint([
      twin({ code: 'A' }),
      twin({ code: 'B', lat: -6.9, lng: 107.6 }),
    ], '31.73')
    expect(far).toBeNull()
  })

  it('accepts two equal twins that sit on the same site', () => {
    const near = pickTwinPoint([
      twin({ code: 'A' }),
      twin({ code: 'B', lat: -6.2004, lng: 106.8004 }),
    ], '31.73')
    expect(near?.fromCode).toBe('A')
  })

  it('returns nothing for a twin with no point', () => {
    expect(pickTwinPoint([twin({ lat: null, lng: null })], '31.73')).toBeNull()
    expect(pickTwinPoint([], '31.73')).toBeNull()
  })
})

describe('centroidFor', () => {
  const index = buildKabIndex(allAreas())
  const area = (kota: string) => {
    const hit = resolveKabupaten(index, kota)
    if (!hit) throw new Error(`fixture regency not found: ${kota}`)
    return hit
  }

  /**
   * A regency centre is a `city_centroid`-grade point: good enough to draw a
   * pin and to be distrusted by everything that reads `geocode_status`.
   */
  it('puts the centre of a compact regency inside that regency', () => {
    const solo = area('SOLO')
    const point = centroidFor(solo)
    expect(point).not.toBeNull()
    expect(locate(point!.lng, point!.lat).kabCode).toBe(solo.code)
  })

  /**
   * `seed` runs `relocateAll`, which re-derives the regency from the point
   * and would overwrite a name-derived answer with wherever the centre
   * happened to land. An island regency's bounding box centres on open sea,
   * so the only safe answer is no point at all — the row keeps the regency
   * the name gave it and simply draws no pin.
   */
  it('refuses a centre that falls outside its own regency', () => {
    expect(centroidFor(area('PANGKAJENE'))).toBeNull()
  })
})

describe('planOfflinePlacement', () => {
  const index = buildKabIndex(allAreas())
  const customer = (o: Partial<PlacementInput> = {}): PlacementInput => ({
    code: '0001229156', nameNorm: 'PUTRA ALUMINIUM', city: 'SOLO',
    provinceCode: 'jawa-tengah', lat: null, lng: null, ...o,
  })

  // 528 of the 729 rows already hold an `exact` geocode. Spending a guess on
  // a row that is already placed would be a downgrade, not a fill.
  it('leaves a customer that already has a point alone', () => {
    const plan = planOfflinePlacement(customer({ lat: -7.5, lng: 110.8 }), index, [])
    expect(plan.kind).toBe('skip')
  })

  it('copies a twin point ahead of any centre', () => {
    const twin: TwinSource = {
      code: 'MT250001', lat: -7.5661, lng: 110.8167,
      geocodeStatus: 'exact', kabCode: '33.72',
    }
    const plan = planOfflinePlacement(customer(), index, [twin])
    expect(plan).toMatchObject({ kind: 'twin', kabCode: '33.72', fromCode: 'MT250001' })
  })

  it('falls back to the regency centre when no twin fits', () => {
    const plan = planOfflinePlacement(customer(), index, [])
    expect(plan).toMatchObject({ kind: 'centroid', kabCode: '33.72' })
  })

  /**
   * Pangkajene Kepulauan is an archipelago: its bounding box centres on open
   * sea. The regency the name gave is still right, so it is kept — only the
   * pin is given up.
   */
  it('keeps the regency without a point when the centre falls outside it', () => {
    const plan = planOfflinePlacement(
      customer({ city: 'PANGKAJENE', provinceCode: 'sulawesi-selatan' }), index, [])
    expect(plan).toEqual({ kind: 'kabupaten', kabCode: '73.10' })
  })

  // 52 rows say only "JAKARTA", which names five regencies and no one of them.
  it('reports province-only when the city names no regency', () => {
    const plan = planOfflinePlacement(
      customer({ city: 'JAKARTA', provinceCode: 'dki-jakarta' }), index, [])
    expect(plan).toEqual({ kind: 'province' })
  })
})
