'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  scanState,
  type ScanPhase, type ScanEstimate, type RunSnapshot, type ScanView,
} from './scanState'

/** Slow enough to be free, fast enough that a minutes-long sweep feels alive. */
const POLL_MS = 2000

interface StatusBody {
  run: (RunSnapshot & { id: number }) | null
  estimate: ScanEstimate
}

/**
 * Drives the scan button: quote, start, poll, report.
 *
 * The sweep runs detached on the server, so this owns no progress of its own —
 * every number on screen comes from the run row, which means a reload mid-sweep
 * picks the progress back up instead of losing it.
 */
export function useScan(onFinished: () => void) {
  const [phase, setPhase] = useState<ScanPhase>('idle')
  const [estimate, setEstimate] = useState<ScanEstimate | null>(null)
  const [run, setRun] = useState<RunSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState(false)

  // Kept in a ref so changing the callback does not restart the poll. Synced
  // in an effect rather than during render, which React forbids.
  const finished = useRef(onFinished)
  useEffect(() => { finished.current = onFinished }, [onFinished])

  const readStatus = useCallback(async (): Promise<StatusBody | null> => {
    try {
      const res = await fetch('/api/scrape/status', { cache: 'no-store' })
      if (!res.ok) return null
      return (await res.json()) as StatusBody
    } catch {
      return null
    }
  }, [])

  // A sweep may already be in flight — started in another tab, or before a
  // reload. Adopt it rather than offering to start a second one.
  useEffect(() => {
    let live = true
    void readStatus().then((s) => {
      if (!live || !s) return
      setEstimate(s.estimate)
      if (s.run?.status === 'running') {
        setRun(s.run)
        setPhase('running')
      }
    })
    return () => { live = false }
  }, [readStatus])

  useEffect(() => {
    if (phase !== 'running') return
    let live = true

    const tick = async () => {
      const s = await readStatus()
      if (!live || !s) return
      setEstimate(s.estimate)
      setRun(s.run)
      if (s.run && s.run.status !== 'running') {
        setPhase('done')
        // New places only reach the map once the zone payload is re-read.
        finished.current()
      }
    }

    const id = setInterval(() => void tick(), POLL_MS)
    void tick()
    return () => { live = false; clearInterval(id) }
  }, [phase, readStatus])

  const ask = useCallback(async () => {
    setError(null)
    const s = await readStatus()
    if (s) setEstimate(s.estimate)
    if (s?.run?.status === 'running') {
      setRun(s.run)
      setPhase('running')
      return
    }
    setPhase('confirming')
  }, [readStatus])

  const start = useCallback(async () => {
    setError(null)
    setConflict(false)
    try {
      const res = await fetch('/api/scrape/start', { method: 'POST' })
      if (res.status === 409) {
        // Someone else is already doing the work we asked for.
        setConflict(true)
      } else if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setError(body.error ?? `gagal memulai pemindaian (${res.status})`)
        setPhase('idle')
        return
      }
      setPhase('running')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setPhase('idle')
    }
  }, [])

  const dismiss = useCallback(() => {
    setPhase('idle')
    setError(null)
  }, [])

  const view: ScanView = scanState({ phase, estimate, run, conflict })

  return { phase, view, error, ask, start, dismiss }
}
