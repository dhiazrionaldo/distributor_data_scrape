/**
 * Merges the committed per-province kabupaten slices into one collection per
 * sales area that needs a kabupaten-level view.
 *
 *   npm run build:sarea-geo
 *
 * Only Area 1 needs one, because Jabodetabek is the only grouping that crosses
 * provincial lines — its 14 members live in three different files, while
 * `geometryUrl` is built on one file per view.
 *
 * It reads `public/geo/kab/*.json` rather than the shapefiles, so unlike
 * `build-geo.ts` it needs no 283MB download and no 7-Zip. Those files are
 * committed precisely so a normal checkout never runs that script.
 *
 * The whole of Area 1 is emitted, not just the Jabodetabek features: the
 * "Luar Jabodetabek" view needs the other 27, and a 14-feature file would have
 * left half the problem with the same multi-file fetch it was meant to avoid.
 *
 * Input is validated before anything is written, so a corrupt or partial
 * source fails the build instead of producing a quietly smaller collection.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Feature, FeatureCollection, Geometry } from 'geojson'
import { JABODETABEK_KAB, salesAreaByCode } from '../lib/zonasi/geo/salesAreas'

type Props = { code: string; name: string; parentCode: string }
type Collection = FeatureCollection<Geometry, Props>

/** What a source file may contain before validation. Typed loosely on purpose:
 *  the point is to check these fields, so they cannot be trusted as typed. */
interface RawFeature {
  properties?: Partial<Props> | null
  geometry?: { coordinates?: unknown } | null
}

const ROOT = process.cwd()
const KAB = path.join(ROOT, 'public', 'geo', 'kab')
const OUT = path.join(ROOT, 'public', 'geo', 'sarea')

function readSlice(province: string): Feature<Geometry, Props>[] {
  const file = path.join(KAB, `${province}.json`)
  const rel = path.relative(ROOT, file)
  if (!fs.existsSync(file)) {
    throw new Error(
      `missing ${rel} — it is committed, so restore it from git ` +
      `(git checkout -- ${rel}) rather than rebuilding it`,
    )
  }

  let parsed: { features?: unknown }
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf-8'))
  } catch (err) {
    throw new Error(`${rel} is not valid JSON: ${(err as Error).message}`)
  }

  if (!Array.isArray(parsed.features) || parsed.features.length === 0) {
    throw new Error(`${rel} has no features`)
  }

  return (parsed.features as RawFeature[]).map((raw, i) => {
    const where = `${rel} feature #${i}`
    const p = raw.properties
    for (const key of ['code', 'name', 'parentCode'] as const) {
      if (typeof p?.[key] !== 'string' || p[key] === '') {
        throw new Error(`${where} has no properties.${key}`)
      }
    }
    if (p!.parentCode !== province) {
      throw new Error(
        `${where} (${p!.code}) has parentCode "${p!.parentCode}", expected "${province}"`,
      )
    }
    const coords = raw.geometry?.coordinates
    if (!Array.isArray(coords) || coords.length === 0) {
      throw new Error(`${where} (${p!.code}) has empty geometry.coordinates`)
    }
    return raw as Feature<Geometry, Props>
  })
}

async function main(): Promise<void> {
  const area = salesAreaByCode('area-1')
  if (!area) throw new Error('area-1 is not in the sales area table')

  const features: Feature<Geometry, Props>[] = []
  for (const province of area.provinces) {
    features.push(...readSlice(province))
  }

  // Cross-file checks: a code seen twice, or a Jabodetabek kabupaten absent,
  // means the output would be wrong even though each file is well-formed.
  const seen = new Map<string, number>()
  for (const f of features) {
    seen.set(f.properties.code, (seen.get(f.properties.code) ?? 0) + 1)
  }
  const dupes = [...seen].filter(([, n]) => n > 1).map(([code]) => code)
  if (dupes.length > 0) {
    throw new Error(`duplicate kabupaten codes across Area 1 sources: ${dupes.join(', ')}`)
  }
  const missing = [...JABODETABEK_KAB].filter((code) => !seen.has(code))
  if (missing.length > 0) {
    throw new Error(`Jabodetabek kabupaten missing from Area 1 sources: ${missing.join(', ')}`)
  }

  fs.mkdirSync(OUT, { recursive: true })
  const dest = path.join(OUT, 'area-1.json')
  const out: Collection = { type: 'FeatureCollection', features }
  fs.writeFileSync(dest, JSON.stringify(out))
  console.log(
    `${path.relative(ROOT, dest)}: ${features.length} kabupaten ` +
    `from ${area.provinces.join(', ')}`,
  )
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
