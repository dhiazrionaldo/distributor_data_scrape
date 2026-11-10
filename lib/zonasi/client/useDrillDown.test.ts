import { describe, it, expect } from 'vitest'
import { readDrill, geometryUrl, crumbName } from './useDrillDown'

const sp = (q: string) => new URLSearchParams(q)

describe('readDrill', () => {
  it('defaults to the national province view', () => {
    const d = readDrill(sp(''))
    expect(d.level).toBe('province')
    expect(d.areaCode).toBeNull()
    expect(d.trail).toEqual([])
  })

  it('reads a kabupaten view (grup=pulau)', () => {
    const d = readDrill(sp('level=kabupaten&area=jawa-barat&grup=pulau'))
    expect(d.level).toBe('kabupaten')
    expect(d.areaCode).toBe('jawa-barat')
    expect(d.trail.map(crumbName)).toEqual(['Jawa', 'Jawa Barat'])
  })

  it('builds a root-first trail for a kecamatan view (grup=pulau)', () => {
    const d = readDrill(sp('level=kecamatan&area=32.16&grup=pulau'))
    expect(d.trail.map(crumbName)).toEqual(['Jawa', 'Jawa Barat', 'Bekasi'])
  })

  it('falls back to national when the area does not exist', () => {
    const d = readDrill(sp('level=kabupaten&area=atlantis'))
    expect(d.level).toBe('province')
    expect(d.areaCode).toBeNull()
  })

  it('falls back to national when the level is not a level', () => {
    expect(readDrill(sp('level=kelurahan&area=32.16')).level).toBe('province')
  })

  it('falls back to national when level and area disagree', () => {
    // A province parent can only produce a kabupaten view.
    expect(readDrill(sp('level=kecamatan&area=jawa-barat')).level).toBe('province')
    expect(readDrill(sp('level=kabupaten&area=32.16')).level).toBe('province')
  })

  it('ignores a level with no area', () => {
    expect(readDrill(sp('level=kabupaten')).areaCode).toBeNull()
  })

  it('leaves other query parameters alone', () => {
    const d = readDrill(sp('level=kabupaten&area=jawa-barat&q=keramik&cust=0'))
    expect(d.areaCode).toBe('jawa-barat')
  })
})

describe('geometryUrl', () => {
  it('points at the shipped province file nationally', () => {
    expect(geometryUrl('province', null)).toBe('/geo/indonesia-provinces.json')
  })

  it('points at the per-province kabupaten slice', () => {
    expect(geometryUrl('kabupaten', 'jawa-barat')).toBe('/geo/kab/jawa-barat.json')
  })

  it('points at the per-kabupaten kecamatan slice', () => {
    expect(geometryUrl('kecamatan', '32.16')).toBe('/geo/kec/32.16.json')
  })
})

describe('readDrill — islands', () => {
  it('has no island at the national view', () => {
    const d = readDrill(sp(''))
    expect(d.islandCode).toBeNull()
    expect(d.trail).toEqual([])
  })

  it('opens an island view from ?island=', () => {
    const d = readDrill(sp('island=jawa'))
    expect(d.level).toBe('province')
    expect(d.areaCode).toBeNull()
    expect(d.islandCode).toBe('jawa')
    expect(d.trail.map(crumbName)).toEqual(['Jawa'])
  })

  it('degrades an unknown island to the national view', () => {
    const d = readDrill(sp('island=atlantis'))
    expect(d.islandCode).toBeNull()
    expect(d.trail).toEqual([])
  })

  it('derives the island from a drilled area, ignoring the param', () => {
    const d = readDrill(sp('island=papua&level=kabupaten&area=jawa-barat&grup=pulau'))
    expect(d.islandCode).toBe('jawa')
    expect(d.trail.map(crumbName)).toEqual(['Jawa', 'Jawa Barat'])
  })

  it('marks the first crumb of a drilled trail as an island (grup=pulau)', () => {
    const [first] = readDrill(sp('level=kabupaten&area=jawa-barat&grup=pulau')).trail
    expect(first.kind).toBe('island')
  })
})

const read = (q: string) => readDrill(new URLSearchParams(q))

describe('readDrill and sales areas', () => {
  it('defaults the national view to the area grouping', () => {
    const d = read('')
    expect(d.grouping).toBe('area')
    expect(d.salesAreaCode).toBeNull()
    expect(d.trail).toEqual([])
  })

  it('reads the island grouping when asked for it', () => {
    expect(read('grup=pulau').grouping).toBe('pulau')
  })

  it('opens a sales area with a crumb of its own', () => {
    const d = read('sarea=area-2')
    expect(d.salesAreaCode).toBe('area-2')
    expect(d.islandCode).toBeNull()
    expect(d.trail.map(crumbName)).toEqual(['Area 2'])
  })

  it('opens Jabodetabek below Area 1', () => {
    const d = read('sarea=jabodetabek')
    expect(d.trail.map(crumbName)).toEqual(['Area 1', 'Jabodetabek'])
    expect(d.level).toBe('kabupaten')
  })

  it('reads the Jabodetabek grouping inside Area 1', () => {
    expect(read('sarea=area-1&grup=jabodetabek').grouping).toBe('jabodetabek')
  })

  // A shared link carrying a dead code must still open the map.
  it('degrades an unknown sales area to the national view', () => {
    expect(read('sarea=area-9').salesAreaCode).toBeNull()
  })

  it('lets the sales area win when a link carries an island too', () => {
    const d = read('sarea=area-4&island=jawa')
    expect(d.salesAreaCode).toBe('area-4')
    expect(d.islandCode).toBeNull()
  })

  it('still opens a legacy island link', () => {
    const d = read('island=sumatera')
    expect(d.islandCode).toBe('sumatera')
    expect(d.salesAreaCode).toBeNull()
    expect(d.trail.map(crumbName)).toEqual(['Sumatera'])
  })
})

describe('readDrill below a sales area', () => {
  it('heads the trail with the area a drilled province belongs to', () => {
    const d = read('level=kabupaten&area=jawa-timur')
    expect(d.trail.map(crumbName)).toEqual(['Area 2', 'Jawa Timur'])
  })

  it('heads it with the island instead when that grouping is chosen', () => {
    const d = read('level=kabupaten&area=jawa-timur&grup=pulau')
    expect(d.trail.map(crumbName)).toEqual(['Jawa', 'Jawa Timur'])
  })

  // Arrived via Jabodetabek, so the province is not a step the user took.
  it('replaces the province crumb when the route went through Jabodetabek', () => {
    const d = read('level=kecamatan&area=32.75&sarea=jabodetabek')
    expect(d.trail.map(crumbName)).toEqual(['Area 1', 'Jabodetabek', 'Kota Bekasi'])
  })

  it('replaces the province crumb for a kabupaten outside Jabodetabek', () => {
    const d = read('level=kecamatan&area=32.73&sarea=luar-jabodetabek')
    expect(d.trail.map(crumbName)).toEqual(['Area 1', 'Luar Jabodetabek', 'Kota Bandung'])
  })

  it('rejects a Luar Jabodetabek claim for a province outside Area 1', () => {
    const d = read('level=kabupaten&area=sumatera-utara&sarea=luar-jabodetabek')
    expect(d.trail.map(crumbName)).toEqual(['Area 4', 'Sumatera Utara'])
    expect(d.salesAreaCode).toBe('area-4')
  })

  it('rejects a Jabodetabek claim for a province outside Area 1', () => {
    const d = read('level=kabupaten&area=sumatera-utara&sarea=jabodetabek')
    expect(d.trail.map(crumbName)).toEqual(['Area 4', 'Sumatera Utara'])
  })

  it('ignores a Jabodetabek claim the drilled area contradicts', () => {
    // Kota Bandung is not in Jabodetabek.
    const d = read('level=kecamatan&area=32.73&sarea=jabodetabek')
    expect(d.trail.map(crumbName)).toEqual(['Area 1', 'Jawa Barat', 'Kota Bandung'])
  })
})

describe('geometryUrl', () => {
  it('is unchanged for administrative levels', () => {
    expect(geometryUrl('province', null)).toBe('/geo/indonesia-provinces.json')
    expect(geometryUrl('kabupaten', 'jawa-barat')).toBe('/geo/kab/jawa-barat.json')
    expect(geometryUrl('kecamatan', '32.75')).toBe('/geo/kec/32.75.json')
  })

  // Both halves read the same file and differ only in which is kept bright.
  it('sends both halves of Area 1 to the generated collection', () => {
    expect(geometryUrl('kabupaten', null, 'jabodetabek')).toBe('/geo/sarea/area-1.json')
    expect(geometryUrl('kabupaten', null, 'luar-jabodetabek')).toBe('/geo/sarea/area-1.json')
  })

  // Below the half the merged collection is wrong: drilling Kota Bekasi from
  // the Jabodetabek view must fetch its kecamatan, not Area 1's kabupaten.
  it('reads the drilled parent once something is drilled, even inside a half', () => {
    expect(geometryUrl('kecamatan', '32.75', 'jabodetabek')).toBe('/geo/kec/32.75.json')
    expect(geometryUrl('kecamatan', '32.73', 'luar-jabodetabek')).toBe('/geo/kec/32.73.json')
  })

  it('keeps a top-level area on the province map, which is what it frames', () => {
    expect(geometryUrl('province', null, 'area-3')).toBe('/geo/indonesia-provinces.json')
  })
})
