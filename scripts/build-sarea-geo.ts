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
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Feature, FeatureCollection, Geometry } from 'geojson'
import { salesAreaByCode } from '../lib/zonasi/geo/salesAreas'

type Props = Record<string, string>
type Collection = FeatureCollection<Geometry, Props>

const ROOT = process.cwd()
const KAB = path.join(ROOT, 'public', 'geo', 'kab')
const OUT = path.join(ROOT, 'public', 'geo', 'sarea')

function main(): void {
  const area = salesAreaByCode('area-1')
  if (!area) throw new Error('area-1 is not in the sales area table')

  fs.mkdirSync(OUT, { recursive: true })

  const features: Feature<Geometry, Props>[] = []
  for (const province of area.provinces) {
    const file = path.join(KAB, `${province}.json`)
    if (!fs.existsSync(file)) {
      throw new Error(
        `missing ${path.relative(ROOT, file)} — it is committed, so restore it from git ` +
        `(git checkout -- ${path.relative(ROOT, file)}) rather than rebuilding it`,
      )
    }
    const fc = JSON.parse(fs.readFileSync(file, 'utf-8')) as Collection
    features.push(...fc.features)
  }

  const dest = path.join(OUT, 'area-1.json')
  fs.writeFileSync(dest, JSON.stringify({ type: 'FeatureCollection', features }))
  console.log(
    `${path.relative(ROOT, dest)}: ${features.length} kabupaten ` +
    `from ${area.provinces.join(', ')}`,
  )
}

main()
