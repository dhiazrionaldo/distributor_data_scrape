import type { DatabaseSync } from 'node:sqlite'
import { openDb, migrate } from './repository'

let cached: DatabaseSync | null = null

/** One connection per server process. node:sqlite is synchronous and safe here. */
export function getDb(): DatabaseSync {
  if (!cached) {
    cached = openDb()
    migrate(cached)
  }
  return cached
}
