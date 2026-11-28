// Records SFO traffic for replay: polls adsb.lol every 10 s and appends one NDJSON line per poll to
// recordings/YYYY-MM-DD.ndjson (UTC). Runs inside the Vite dev server (see vite.config.ts), or on its
// own with `npm run record` so history keeps accumulating without a browser open.
import { appendFile, mkdir, readdir, readFile, unlink } from 'node:fs/promises'
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { normalizeAdsb } from './src/flights.ts'
import { SFO, REGION_RADIUS_NM } from './src/geo.ts'
import { decodeFrame, encodeFrame } from './src/replay.ts'
import { type ReplayFrame } from './src/types.ts'

export const RECORD_DIR = fileURLToPath(new URL('./recordings/', import.meta.url))
const UPSTREAM = `https://api.adsb.lol/v2/point/${SFO.lat}/${SFO.lon}/${REGION_RADIUS_NM}`
// adsb.lol rejects generic clients ("User-Agent too generic; include valid contact info").
export const USER_AGENT = 'sfo-airspace-diorama/0.1 (+https://github.com/RayyanZahid/pico-workshops)'
const POLL_MS = 10_000
const KEEP_DAYS = 3

const dayFile = (t: number) => join(RECORD_DIR, `${new Date(t).toISOString().slice(0, 10)}.ndjson`)

async function recordOnce(): Promise<number> {
  const res = await fetch(UPSTREAM, { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json', 'user-agent': USER_AGENT } })
  if (!res.ok) throw new Error(`adsb.lol HTTP ${res.status}`)
  const flights = normalizeAdsb(await res.json())
  if (!flights.length) throw new Error('adsb.lol returned no aircraft')
  const t = Date.now()
  await mkdir(RECORD_DIR, { recursive: true })
  await appendFile(dayFile(t), encodeFrame({ t, flights }) + '\n')
  return flights.length
}

// One recorder per machine: a second process (dev server + `npm run record`) stays idle.
// The lock file holds the owner's pid; it is created atomically ('wx'), and taken over only when
// its owner has exited.
const LOCK = join(RECORD_DIR, '.lock')
function holdsLock(): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(LOCK, String(process.pid), { flag: 'wx' })
      return true
    } catch {
      let pid = NaN
      try {
        pid = Number(readFileSync(LOCK, 'utf8'))
      } catch {}
      if (pid === process.pid) return true
      try {
        process.kill(pid, 0) // throws if that process is gone
        return false
      } catch {
        try {
          unlinkSync(LOCK) // stale lock from a process that exited: take it over
        } catch {}
      }
    }
  }
  return false
}

// Deletes recordings and cached history slices older than KEEP_DAYS (both are named YYYY-MM-DD...).
async function prune() {
  const cutoff = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10)
  for (const dir of [RECORD_DIR, join(RECORD_DIR, 'heatmap')]) {
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      if (/^\d{4}-\d{2}-\d{2}.*\.ndjson$/.test(name) && name.slice(0, 10) < cutoff) await unlink(join(dir, name))
    }
  }
}

// Starts polling; returns a stop function. Only one recorder per process, even across Vite restarts.
export function startRecorder(log: (msg: string) => void = () => {}): () => void {
  const g = globalThis as { __airspaceRecorder?: () => void }
  if (g.__airspaceRecorder) return g.__airspaceRecorder
  let stopped = false
  let failures = 0
  let saved = 0
  let idleLogged = false
  const tick = async () => {
    if (stopped) return
    try {
      await mkdir(RECORD_DIR, { recursive: true })
      if (!holdsLock()) {
        if (!idleLogged) log('recorder: another process is already recording; this one stays idle')
        idleLogged = true
      } else {
        const n = await recordOnce()
        if (saved++ % 360 === 0) {
          log(`recorder: saved ${n} aircraft (logs about once an hour) -> ${RECORD_DIR}`)
          prune().catch(() => {}) // also hourly, so a long-running recorder cleans up
        }
      }
      failures = 0
    } catch (err) {
      if (failures++ % 30 === 0) log(`recorder: ${err instanceof Error ? err.message : err}`)
    }
    if (!stopped) timer = setTimeout(tick, POLL_MS)
  }
  let timer = setTimeout(tick, 0)
  prune().catch(() => {})
  const stop = () => {
    stopped = true
    clearTimeout(timer)
    try {
      if (readFileSync(LOCK, 'utf8') === String(process.pid)) unlinkSync(LOCK)
    } catch {}
    delete g.__airspaceRecorder
  }
  g.__airspaceRecorder = stop
  return stop
}

// Frames the recorder saved between `from` and `to` (epoch ms), unsorted.
export async function readRecorded(from: number, to: number): Promise<ReplayFrame[]> {
  const frames: ReplayFrame[] = []
  for (const file of new Set([dayFile(from), dayFile(to)])) {
    const text = await readFile(file, 'utf8').catch(() => '')
    for (const line of text.split('\n')) {
      const frame = line ? decodeFrame(line) : null
      if (frame && frame.t >= from && frame.t <= to) frames.push(frame)
    }
  }
  return frames
}

// Standalone: `npm run record`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(`Recording SFO traffic every ${POLL_MS / 1000}s into ${RECORD_DIR} (Ctrl+C to stop)`)
  const stop = startRecorder((m) => console.log(new Date().toISOString(), m))
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => (stop(), process.exit(0)))
}
