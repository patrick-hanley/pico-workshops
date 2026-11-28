// Replay player: loads the last N hours from the dev server's /history endpoint and plays them back
// at 1x-300x, producing the same FlightSnapshot the live feed does so every view works unchanged.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type FlightSnapshot, type ReplayFrame } from './types.ts'
import { decodeFrame, flightsAt, frameIndexAt } from './replay.ts'

export const REPLAY_SPEEDS = [1, 10, 60, 300] as const
const TICK_MS = 200
const MAX_GAP_MS = 60_000 // longer gaps in the recording are skipped, not played through

export interface Replay {
  frames: ReplayFrame[]
  loading: boolean
  error: string | null
  playing: boolean
  speed: number
  time: number | null       // current replay moment, epoch ms
  start: number | null
  end: number | null
  gaps: { from: number; to: number }[]
  snapshot: FlightSnapshot | null
  load: (hours: number) => Promise<void>
  setPlaying: (p: boolean) => void
  setSpeed: (s: number) => void
  seek: (t: number) => void
}

// Where playback should be after advancing from `time` by `dtMs`: inside the recording, jumping
// over gaps. Returns null at the end. Pure, exported for tests.
export function advanceReplay(frames: ReplayFrame[], time: number, dtMs: number): number | null {
  if (!frames.length) return null
  const end = frames[frames.length - 1].t
  let t = time + dtMs
  if (t >= end) return time >= end ? null : end
  const i = frameIndexAt(frames, t)
  const next = frames[i + 1]
  if (i >= 0 && next && next.t - frames[i].t > MAX_GAP_MS) t = Math.max(t, next.t)
  return t
}

export function useReplay(): Replay {
  const [frames, setFrames] = useState<ReplayFrame[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<number>(60)
  const [time, setTime] = useState<number | null>(null)
  const [stamp, setStamp] = useState(() => Date.now())
  const loadId = useRef(0)

  const load = useCallback(async (hours: number) => {
    const id = ++loadId.current
    setLoading(true)
    setError(null)
    setPlaying(false)
    try {
      const res = await fetch(`/history?hours=${hours}&step=10&ground=1`)
      if (!res.ok) throw new Error(`history HTTP ${res.status}: ${await res.text()}`)
      const text = await res.text()
      const got = text.split('\n').flatMap((l) => {
        const f = l ? decodeFrame(l) : null
        return f ? [f] : []
      })
      if (id !== loadId.current) return
      if (!got.length) throw new Error('No history yet. Keep the dev server (or npm run record) running to record some.')
      const partial = res.headers.get('x-history-errors')
      setFrames(got)
      setTime(got[0].t)
      setStamp(Date.now())
      setError(partial ? `Some history could not be loaded: ${partial}` : null)
      setPlaying(true)
    } catch (err) {
      if (id === loadId.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (id === loadId.current) setLoading(false)
    }
  }, [])

  // The clock: advance the replay moment while playing.
  useEffect(() => {
    if (!playing || !frames.length) return
    const id = window.setInterval(() => {
      setTime((t) => {
        if (t === null) return t
        const next = advanceReplay(frames, t, TICK_MS * speed)
        if (next === null) {
          setPlaying(false)
          return t
        }
        return next
      })
      setStamp(Date.now())
    }, TICK_MS)
    return () => window.clearInterval(id)
  }, [playing, speed, frames])

  const gaps = useMemo(() => {
    const out: { from: number; to: number }[] = []
    for (let i = 1; i < frames.length; i++) {
      if (frames[i].t - frames[i - 1].t > MAX_GAP_MS) out.push({ from: frames[i - 1].t, to: frames[i].t })
    }
    return out
  }, [frames])

  const snapshot = useMemo<FlightSnapshot | null>(() => {
    if (time === null || !frames.length) return null
    return {
      flights: flightsAt(frames, time, MAX_GAP_MS),
      fetchedAt: stamp,
      source: 'replay',
      simTime: time,
      timeScale: playing ? speed : 0,
    }
  }, [frames, time, stamp, playing, speed])

  const seek = useCallback((t: number) => {
    setTime(t)
    setStamp(Date.now())
  }, [])

  return {
    frames, loading, error, playing, speed, time, gaps, snapshot, load, setPlaying, setSpeed, seek,
    start: frames[0]?.t ?? null,
    end: frames.at(-1)?.t ?? null,
  }
}
