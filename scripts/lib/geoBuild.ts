import fs from 'node:fs'
import type { Geometry, Position } from 'geojson'

/** Identical rule to lib/zonasi/provinces.ts slugify. */
export function slugifyName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export const SEVEN_ZIP_CANDIDATES = [
  'C:\\Program Files\\7-Zip\\7z.exe',
  'C:\\Program Files (x86)\\7-Zip\\7z.exe',
  '7z',
  '7za',
]

export function findSevenZip(): string {
  for (const c of SEVEN_ZIP_CANDIDATES) {
    if (c === '7z' || c === '7za') return c
    if (fs.existsSync(c)) return c
  }
  throw new Error(
    '7-Zip not found. Install it from https://www.7-zip.org/ or put 7z on PATH. ' +
    'Looked in: ' + SEVEN_ZIP_CANDIDATES.join(', '),
  )
}

function walk(coords: unknown, fn: (p: Position) => void): void {
  if (!Array.isArray(coords)) return
  if (typeof coords[0] === 'number') {
    fn(coords as Position)
    return
  }
  for (const c of coords) walk(c, fn)
}

export function bboxOf(geometry: Geometry): [number, number, number, number] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  walk((geometry as { coordinates?: unknown }).coordinates, ([x, y]) => {
    if (x < w) w = x
    if (x > e) e = x
    if (y < s) s = y
    if (y > n) n = y
  })
  return [w, s, e, n]
}
