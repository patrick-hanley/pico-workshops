// Records traffic for replay (and serves as the live feed for the browser pages, see /live in
// history.ts): polls adsb.lol every 10 s and appends one NDJSON line per poll to
// recordings/YYYY-MM-DD.ndjson (UTC) for SFO, and recordings/YYYY-MM-DD.<ICAO>.ndjson for every other
// airport a page has asked about in the last KEEP_DAYS (listed in recordings/airports.json; see
// watchAirports). Runs inside the Vite dev server (see vite.config.ts), or on its own with
// `npm run record` so history keeps accumulating without a browser open.
import { appendFile, mkdir, open, readdir, readFile, unlink } from 'node:fs/promises'
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { normalizeAdsb } from './src/flights.ts'
import { REGION_RADIUS_NM, type LatLon } from './src/geo.ts'
import { airportByCode } from './src/airports.ts'
import { decodeFrame, encodeFrame } from './src/replay.ts'
import { type ReplayFrame } from './src/types.ts'

export const RECORD_DIR = fileURLToPath(new URL('./recordings/', import.meta.url))
const upstream = (c: LatLon) => `https://api.adsb.lol/v2/point/${c.lat}/${c.lon}/${REGION_RADIUS_NM}`
const SFO_ICAO = 'KSFO'
const MAX_WATCHED = 8 // airports recorded besides SFO
const MIN_GAP_MS = 2_500 // at most one adsb.lol request per 2.5 s from this machine
const RATE_LIMIT_PAUSE_MS = 90_000
// adsb.lol rejects generic clients ("User-Agent too generic; include valid contact info").
export const USER_AGENT = 'sfo-airspace-diorama/0.1 (+https://github.com/RayyanZahid/pico-workshops)'
const POLL_MS = 10_000
const KEEP_DAYS = 3

const dayFile = (t: number, icao = SFO_ICAO) =>
  join(RECORD_DIR, `${new Date(t).toISOString().slice(0, 10)}${icao === SFO_ICAO ? '' : `.${icao}`}.ndjson`)

async function recordOnce(icao: string): Promise<number> {
  const ap = airportByCode(icao)
  if (!ap) return 0
  const res = await fetch(upstream(ap), { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json', 'user-agent': USER_AGENT } })
  if (!res.ok) throw new Error(`adsb.lol HTTP ${res.status}`)
  const json = await res.json()
  if (!Array.isArray((json as { ac?: unknown })?.ac)) throw new Error('adsb.lol sent no aircraft list')
  const flights = normalizeAdsb(json, ap) // may be empty: a quiet airport at night is real data too
  if (!flights.length && icao === SFO_ICAO) throw new Error('adsb.lol returned no aircraft')
  const t = Date.now()
  await mkdir(RECORD_DIR, { recursive: true })
  await appendFile(dayFile(t, icao), encodeFrame({ t, flights }) + '\n')
  return flights.length
}

// Airports to record besides SFO: recordings/airports.json maps ICAO code -> last time a page asked for it.
const WATCH_FILE = join(RECORD_DIR, 'airports.json')
function readWatched(): Record<string, number> {
  try {
    const raw = JSON.parse(readFileSync(WATCH_FILE, 'utf8')) as Record<string, unknown>
    return Object.fromEntries(Object.entries(raw).filter((e): e is [string, number] => typeof e[1] === 'number'))
  } catch {
    return {}
  }
}

// Called when a page asks for these airports: they get recorded from now on (for KEEP_DAYS after the last ask).
export function watchAirports(icaos: string[]): void {
  const w = readWatched()
  const now = Date.now()
  for (const c of icaos) if (c !== SFO_ICAO) w[c] = now
  const kept = Object.entries(w).sort((a, b) => b[1] - a[1]).slice(0, MAX_WATCHED)
  try {
    mkdirSync(RECORD_DIR, { recursive: true })
    writeFileSync(WATCH_FILE, JSON.stringify(Object.fromEntries(kept), null, 1))
  } catch {}
}

export function recordedAirports(now = Date.now()): string[] {
  const cutoff = now - KEEP_DAYS * 86_400_000
  return [SFO_ICAO, ...Object.entries(readWatched()).filter(([c, t]) => t >= cutoff && c !== SFO_ICAO && airportByCode(c)).map(([c]) => c)]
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

// Deletes recordings older than KEEP_DAYS and cached history (per-airport decoded slices, archive indexes)
// older than KEEP_HISTORY_DAYS. All are named YYYY-MM-DD...
const KEEP_HISTORY_DAYS = 30
async function prune() {
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)
  for (const [dir, cutoff] of [[RECORD_DIR, day(KEEP_DAYS)], [join(RECORD_DIR, 'heatmap'), day(KEEP_HISTORY_DAYS)], [join(RECORD_DIR, 'heatmap', 'archive'), day(KEEP_HISTORY_DAYS)]] as const) {
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      if (/^\d{4}-\d{2}-\d{2}.*\.(ndjson|json)$/.test(name) && name.slice(0, 10) < cutoff) await unlink(join(dir, name))
    }
  }
}

// Starts polling; returns a stop function. One recorder per process, even across Vite restarts.
// One request at a time, round-robin over the recorded airports: SFO alone every POLL_MS, several
// airports spread so the whole machine never asks adsb.lol more than once per MIN_GAP_MS. A newly
// watched airport goes to the front of the queue. HTTP 429 (rate limited) pauses everything, longer each time.
export function startRecorder(log: (msg: string) => void = () => {}): () => void {
  // Vite restarts (config edits) start the new server before closing the old one: hand over by
  // stopping the old recorder, so the code that runs is always the newest and closing the old server
  // can't stop the new one (see `stop`, which only acts while it is the current recorder).
  const g = globalThis as { __airspaceRecorder?: () => void }
  g.__airspaceRecorder?.()
  let stopped = false
  let failures = 0
  let saved = 0
  let idleLogged = false
  let turn = 0
  let limited = 0 // consecutive HTTP 429s: each one doubles the pause, up to 15 min
  const polled = new Set<string>()
  const tick = async () => {
    if (stopped) return
    let delay = POLL_MS
    try {
      await mkdir(RECORD_DIR, { recursive: true })
      if (!holdsLock()) {
        if (!idleLogged) log('recorder: another process is already recording; this one stays idle')
        idleLogged = true
      } else {
        const airports = recordedAirports()
        delay = Math.max(MIN_GAP_MS, POLL_MS / airports.length)
        const icao = airports.find((c) => !polled.has(c)) ?? airports[turn++ % airports.length]
        polled.add(icao)
        try {
          const n = await recordOnce(icao)
          failures = 0
          limited = 0
          if (saved++ % 360 === 0) {
            log(`recorder: saved ${n} aircraft at ${icao} (logs about once an hour) -> ${RECORD_DIR}`)
            prune().catch(() => {}) // also hourly, so a long-running recorder cleans up
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          if (/HTTP 429/.test(msg)) {
            delay = Math.min(15 * 60_000, RATE_LIMIT_PAUSE_MS * 2 ** limited++)
            log(`recorder: adsb.lol says we are asking too often (HTTP 429); pausing ${Math.round(delay / 1000)} s`)
          } else if (failures++ % 30 === 0) log(`recorder: ${icao}: ${msg}`)
        }
      }
    } catch (err) {
      if (failures++ % 30 === 0) log(`recorder: ${err instanceof Error ? err.message : err}`)
    }
    if (!stopped) timer = setTimeout(tick, delay)
  }
  let timer = setTimeout(tick, 0)
  prune().catch(() => {})
  const stop = () => {
    stopped = true
    clearTimeout(timer)
    if (g.__airspaceRecorder !== stop) return
    try {
      if (readFileSync(LOCK, 'utf8') === String(process.pid)) unlinkSync(LOCK)
    } catch {}
    delete g.__airspaceRecorder
  }
  g.__airspaceRecorder = stop
  return stop
}

// The newest frame recorded for an airport (read from the end of its file), for the live view. Looks in
// yesterday's file too, for the first minutes after UTC midnight, and skips a half-written last line.
export async function readLatest(icao = SFO_ICAO, maxAgeMs = 60_000): Promise<ReplayFrame | null> {
  const now = Date.now()
  for (const file of new Set([dayFile(now, icao), dayFile(now - maxAgeMs, icao)])) {
    let fh
    try {
      fh = await open(file, 'r')
      const { size } = await fh.stat()
      const len = Math.min(size, 256 * 1024)
      const buf = Buffer.alloc(len)
      await fh.read(buf, 0, len, size - len)
      const lines = buf.toString('utf8').trimEnd().split('\n')
      for (let i = lines.length - 1; i >= Math.max(0, lines.length - 3); i--) {
        const frame = decodeFrame(lines[i])
        if (frame) return now - frame.t <= maxAgeMs ? frame : null
      }
    } catch {
      /* no file yet */
    } finally {
      await fh?.close()
    }
  }
  return null
}

// Frames the recorder saved for an airport between `from` and `to` (epoch ms), unsorted.
export async function readRecorded(from: number, to: number, icao = SFO_ICAO): Promise<ReplayFrame[]> {
  const frames: ReplayFrame[] = []
  const days = new Set<string>()
  for (let t = from; t < to + 86_400_000; t += 86_400_000) days.add(dayFile(Math.min(t, to), icao))
  for (const file of days) {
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
  console.log(`Recording SFO (and any airport a page asked for) every ${POLL_MS / 1000}s into ${RECORD_DIR} (Ctrl+C to stop)`)
  const stop = startRecorder((m) => console.log(new Date().toISOString(), m))
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => (stop(), process.exit(0)))
}
