/**
 * Turns the official BIG/Kemendagri shapefiles into per-parent GeoJSON slices.
 *
 *   npm run build:geo
 *
 * One-time. Outputs are committed, so a normal checkout needs neither the
 * 283MB download nor 7-Zip.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import type { Feature, FeatureCollection, Geometry } from 'geojson'
import { slugifyName, bboxOf, findSevenZip, rewind } from './lib/geoBuild'

const ROOT = process.cwd()
const WORK = path.join(ROOT, '.geo-build')
const OUT = path.join(ROOT, 'public', 'geo')

const REPO = 'Alf-Anas/batas-administrasi-indonesia'
const RAW = `https://raw.githubusercontent.com/${REPO}/master`
const API = `https://api.github.com/repos/${REPO}/contents`

const LAYERS = [
  { name: 'Kab_Kota', parts: ['001', '002', '003'], expect: 514 },
  { name: 'Kecamatan', parts: ['001', '002', '003', '004'], expect: 7275 },
] as const

/** Authoritative part sizes, so a truncated download is caught before 7-Zip is. */
async function partSizes(dir: string): Promise<Map<string, number>> {
  const res = await fetch(`${API}/${dir}`)
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${dir}`)
  const files = (await res.json()) as { name: string; size: number }[]
  return new Map(files.map((f) => [f.name, f.size]))
}

async function download(url: string, dest: string, expectedSize: number): Promise<void> {
  if (fs.existsSync(dest) && fs.statSync(dest).size === expectedSize) {
    console.log(`  cached ${path.basename(dest)}`)
    return
  }
  console.log(`  fetching ${path.basename(dest)} (${(expectedSize / 1e6).toFixed(0)}MB) …`)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`download failed ${res.status}: ${url}`)
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()))

  const got = fs.statSync(dest).size
  if (got !== expectedSize) {
    fs.rmSync(dest)
    throw new Error(
      `${path.basename(dest)}: expected ${expectedSize} bytes, got ${got}. ` +
      'Partial download deleted; re-run to retry.',
    )
  }
}

/**
 * Runs mapshaper's binary through node directly.
 *
 * NOT `npx mapshaper` with shell:true — on Windows that leaves arguments
 * unquoted, and this repo's path contains spaces, so every path argument is
 * split at the space and mapshaper rejects the command.
 */
function mapshaper(args: string[]): void {
  const bin = path.join(ROOT, 'node_modules', 'mapshaper', 'bin', 'mapshaper')
  execFileSync(process.execPath, [bin, ...args], {
    stdio: 'inherit',
    cwd: ROOT,
    env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=8192' },
  })
}

function readCollection(file: string): FeatureCollection<Geometry, Record<string, string>> {
  return JSON.parse(fs.readFileSync(file, 'utf-8'))
}

function findShapefile(dir: string): string {
  const hit = fs
    .readdirSync(dir, { recursive: true, encoding: 'utf-8' })
    .find((f) => f.toLowerCase().endsWith('.shp'))
  if (!hit) throw new Error(`no .shp found under ${dir}`)
  return path.join(dir, hit)
}

async function main(): Promise<void> {
  const sevenZip = findSevenZip()
  fs.mkdirSync(WORK, { recursive: true })
  fs.mkdirSync(path.join(OUT, 'kab'), { recursive: true })
  fs.mkdirSync(path.join(OUT, 'kec'), { recursive: true })

  const areas: Record<string, unknown>[] = []

  // Provinces come from the file already in the repo. It is shapefile-derived
  // like the other layers, so it needs the same rewind, and is written back in
  // place — the operation is idempotent.
  const provinceFile = path.join(OUT, 'indonesia-provinces.json')
  const provinces = readCollection(provinceFile)
  let rewound = 0
  for (const f of provinces.features) {
    const fixed = rewind(f.geometry)
    if (fixed !== f.geometry) rewound++
    f.geometry = fixed
  }
  fs.writeFileSync(provinceFile, JSON.stringify(provinces))
  if (rewound) console.log(`  rewound ${rewound} province polygons`)

  for (const f of provinces.features) {
    const name = f.properties.PROVINSI
    areas.push({
      code: slugifyName(name), level: 'province', name,
      parentCode: null, bbox: bboxOf(f.geometry),
    })
  }
  console.log(`provinces: ${provinces.features.length}`)

  for (const layer of LAYERS) {
    console.log(`\n=== ${layer.name} ===`)
    const layerDir = path.join(WORK, layer.name)
    fs.mkdirSync(layerDir, { recursive: true })

    const simplified = path.join(layerDir, 'simplified.json')

    if (!fs.existsSync(simplified)) {
      const sizes = await partSizes(layer.name)
      for (const part of layer.parts) {
        const file = `${layer.name} SHP.7z.${part}`
        const size = sizes.get(file)
        if (size === undefined) throw new Error(`archive part not in repo: ${file}`)
        await download(
          `${RAW}/${layer.name}/${encodeURIComponent(file)}`,
          path.join(layerDir, `a.7z.${part}`),
          size,
        )
      }

      const extracted = path.join(layerDir, 'shp')
      if (!fs.existsSync(extracted)) {
        execFileSync(
          sevenZip,
          ['x', path.join(layerDir, 'a.7z.001'), '-y', `-o${extracted}`],
          { stdio: 'inherit' },
        )
      }

      // keep-shapes is mandatory: without it, simplification silently drops
      // small islands, and Indonesia is mostly small islands.
      mapshaper([
        findShapefile(extracted),
        '-simplify', '1%', 'keep-shapes',
        '-o', 'format=geojson', 'precision=0.0001', simplified,
      ])
    }

    const fc = readCollection(simplified)
    if (fc.features.length !== layer.expect) {
      throw new Error(
        `${layer.name}: expected ${layer.expect} features, got ${fc.features.length}`,
      )
    }

    const groups = new Map<string, Feature<Geometry, Record<string, string>>[]>()
    let skipped = 0

    for (const f of fc.features) {
      const p = f.properties
      let code: string, name: string, parentCode: string, level: string

      if (layer.name === 'Kab_Kota') {
        code = p.KODE_KK
        name = p.KAB_KOTA
        // Parent from the NAME, never the code prefix: KODE_PROV assigns 91 to
        // four different Papua provinces.
        parentCode = slugifyName(p.PROVINSI)
        level = 'kabupaten'
      } else {
        code = p.KODE_KEC
        name = p.KECAMATAN
        parentCode = p.KODE_KK   // unique across all 514, safe to use
        level = 'kecamatan'
      }

      // The kecamatan layer carries 8 nameless placeholder slivers, each a few
      // hundred metres across; 6 of them hang off a "XX.--" parent that exists
      // in no layer. They cannot be labelled, drilled into, or resolved, so
      // they are dropped rather than shipped as unreachable orphans. Removing
      // them leaves exactly the 514 real kabupaten as kecamatan parents.
      if (!name.trim()) {
        skipped++
        continue
      }

      areas.push({ code, level, name, parentCode, bbox: bboxOf(f.geometry) })

      if (!groups.has(parentCode)) groups.set(parentCode, [])
      groups.get(parentCode)!.push({
        type: 'Feature',
        // Shapefile winding is inside-out for d3's spherical geometry. Without
        // this the projection collapses and the map renders as a grey box.
        geometry: rewind(f.geometry),
        properties: { code, name, parentCode },
      })
    }

    const outDir = path.join(OUT, layer.name === 'Kab_Kota' ? 'kab' : 'kec')
    for (const [group, feats] of groups) {
      fs.writeFileSync(
        path.join(outDir, `${group}.json`),
        JSON.stringify({ type: 'FeatureCollection', features: feats }),
      )
    }
    console.log(`  wrote ${groups.size} files to ${path.relative(ROOT, outDir)}`)
    if (skipped) console.log(`  skipped ${skipped} nameless placeholder features`)
  }

  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(areas))
  console.log(`\nindex.json: ${areas.length} areas`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
