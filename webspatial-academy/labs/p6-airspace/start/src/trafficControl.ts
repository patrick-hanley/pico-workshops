// Where both coffee-cup pages get their traffic, and the panel that controls it: Live, or Replay of the
// last 24 hours or of any of the previous 14 days, at 1x to 1200x. Replay data comes from the dev server's
// /history (finished days: adsb.lol's daily archive on GitHub; the last hours: our own recordings) and
// loads in 2-hour chunks, so playback starts after the first chunk while the rest of the day streams in.
// Live comes from /live (the newest frame the dev server recorded per airport).
// Replay can line the airports up two ways: "Same moment" plays every cup at the same instant (3 AM in
// London is 7 PM in San Francisco), "Local time" plays each cup at the same time on its own clock, so
// every airport shows its own 5 PM rush together. Each airport then reads its own window of the day,
// shifted by the difference between its time zone and yours.
import { flightsAt, frameIndexAt, decodeTaggedFrame } from './replay.ts'
import { extrapolate } from './flights.ts'
import { utcOffsetMs, type Airport } from './airports.ts'
import { footprintOf, groundPoints, type Footprint } from './footprint.ts'
import type { Flight, ReplayFrame } from './types.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const CHUNK = 2 * HOUR
const STEP_S = 30 // one frame per 30 s per airport; positions are blended in between
const MAX_GAP_MS = 90_000
const LIVE_POLL_MS = 3_000
const LIVE_MAX_AGE = 120_000
const DAYS_BACK = 14
const SPEEDS = [1, 10, 30, 60, 120, 300, 600, 1200]

type Mode = 'live' | 'replay'
type Align = 'moment' | 'local'
// shift: this airport's frames are read at simTime + shift (0 unless lined up by local time).
// loadedTo is on the airport's own timeline (simTime + shift).
interface AirportData { frames: ReplayFrame[]; loadedTo: number; failed: string; shift: number; live: { flights: Flight[]; at: number } | null }

const pad = (n: number) => String(n).padStart(2, '0')
const localDay = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
const dayStart = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d).getTime() }
const fmtClock = (t: number) => new Date(t).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const fmtDuration = (ms: number) => {
  const s = Math.round(ms / 1000)
  if (s < 90) return `${s} s`
  if (s < 5400) return `${Math.round(s / 60)} min`
  return `${(s / 3600).toFixed(s < 36_000 ? 1 : 0)} h`
}

export interface TrafficOptions {
  panel: HTMLElement                 // where the controls go
  airports: () => Airport[]          // the airports in use right now
  store: string                      // localStorage key for mode / day / speed
  defaults?: { mode?: Mode; day?: string; speed?: number; align?: Align }
  onSeek?: () => void                // time jumped (scrub, loop, new day): clear trails
}

export class TrafficControl {
  mode: Mode = 'replay'
  day = 'recent'                     // 'recent' = the last 24 hours, else a local date YYYY-MM-DD
  speed = 120
  align: Align = 'moment'
  playing = true
  simTime = 0
  private window = { from: 0, to: 0 }
  private data = new Map<string, AirportData>()
  private gen = 0                    // bumps on every new window: stale loads are dropped
  private loading = false
  private livePollAt = 0
  private liveInFlight = false
  private scrubbing = false
  private el: Record<string, HTMLElement> = {}
  private lastPaint = 0

  constructor(private o: TrafficOptions) {
    const saved = this.read()
    this.mode = saved.mode ?? o.defaults?.mode ?? 'replay'
    this.day = saved.day ?? o.defaults?.day ?? this.days()[1].value
    this.speed = saved.speed ?? o.defaults?.speed ?? 120
    this.align = saved.align ?? o.defaults?.align ?? 'moment'
    if (!this.days().some((d) => d.value === this.day)) this.day = this.days()[1].value
    this.render()
    this.setWindow()
  }

  // ---------------------------------------------------------------- public, called by the page
  now(): number { return this.mode === 'live' ? Date.now() : this.simTime }

  flights(icao: string): Flight[] {
    const d = this.data.get(icao)
    if (!d) return []
    if (this.mode === 'live') {
      if (!d.live || Date.now() - d.live.at > LIVE_MAX_AGE) return []
      const dt = (Date.now() - d.live.at) / 1000
      return d.live.flights.map((f) => extrapolate(f, dt))
    }
    const f = d.frames
    const t = this.simTime + d.shift
    if (!f.length || t < f[0].t || t > f.at(-1)!.t + MAX_GAP_MS) return []
    return flightsAt(f, t, MAX_GAP_MS)
  }

  // The time on this airport's own clock right now ("3:05 AM"), for the cup's label.
  private clockCache = new Map<string, { minute: number; text: string }>()
  localClock(a: Airport): string {
    const d = this.data.get(a.icao)
    const t = this.mode === 'live' ? Date.now() : this.simTime + (d?.shift ?? 0)
    const minute = Math.floor(t / 60_000)
    const hit = this.clockCache.get(a.icao)
    if (hit && hit.minute === minute) return hit.text
    const text = new Date(t).toLocaleTimeString([], { timeZone: a.tz, hour: 'numeric', minute: '2-digit' })
    this.clockCache.set(a.icao, { minute, text })
    return text
  }

  // Where this airport's ground traffic is (centre and size), measured from the traffic loaded so far and
  // remembered per airport, so the next visit starts calibrated. Re-measured as more of the day loads.
  private footprints = new Map<string, { fp: Footprint; frames: number }>()
  private liveGround = new Map<string, ReplayFrame[]>()
  footprint(a: Airport): Footprint {
    const d = this.data.get(a.icao)
    const frames = this.mode === 'live' ? (this.liveGround.get(a.icao) ?? []) : (d?.frames ?? [])
    const hit = this.footprints.get(a.icao)
    if (hit && (frames.length < hit.frames * 1.25 + 20)) return hit.fp
    const measured = footprintOf(groundPoints(frames, a))
    const key = `p6-footprint:${a.icao}`
    let fp = measured
    if (measured.samples < 400) { // too little to trust yet: use what an earlier visit measured, if more
      try {
        const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as Footprint | null
        if (saved && saved.samples > measured.samples) fp = saved
      } catch { /* private mode */ }
    } else {
      try { localStorage.setItem(key, JSON.stringify(measured)) } catch { /* private mode */ }
    }
    this.footprints.set(a.icao, { fp, frames: frames.length })
    return fp
  }

  // How far ahead of simTime this airport is read: your UTC offset minus its own, so its wall clock
  // matches yours. Taken at the middle of the window (a daylight-saving change that day moves it by an hour).
  private shiftFor(a: Airport): number {
    if (this.align !== 'local') return 0
    const mid = (this.window.from + this.window.to) / 2
    return -new Date(mid).getTimezoneOffset() * 60_000 - utcOffsetMs(a.tz, mid)
  }

  // Call when cups are added, removed or change airport.
  airportsChanged() {
    for (const a of this.o.airports()) {
      if (this.data.has(a.icao)) continue
      const shift = this.shiftFor(a)
      this.data.set(a.icao, { frames: [], loadedTo: this.window.from + shift, failed: '', shift, live: null })
    }
    this.livePollAt = 0
    void this.load()
    this.paint(true)
  }

  // Call every animation frame with the real time elapsed.
  tick(dtMs: number) {
    if (this.mode === 'live') void this.pollLive()
    else if (this.playing && !this.scrubbing) this.advance(dtMs * this.speed)
    this.paint(false)
  }

  togglePlay() { this.setPlaying(!this.playing) }

  // The page's one-line summary under the clock ("42 aircraft over 3 cups").
  setCount(text: string) { if (this.el.count.textContent !== text) this.el.count.textContent = text }

  // ---------------------------------------------------------------- windows and loading
  private days() {
    const today = dayStart(localDay(Date.now()))
    const out = [{ value: 'recent', label: 'Last 24 hours' }]
    for (let i = 1; i <= DAYS_BACK; i++) {
      const t = today - i * DAY + 2 * HOUR // +2 h: safe across a daylight-saving change
      const label = new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
      out.push({ value: localDay(t), label: i === 1 ? `Yesterday, ${label}` : label })
    }
    return out
  }

  private setWindow() {
    this.gen++
    if (this.day === 'recent') this.window = { from: Date.now() - DAY, to: Date.now() }
    else {
      const from = dayStart(this.day)
      const [y, m, d] = this.day.split('-').map(Number)
      this.window = { from, to: new Date(y, m - 1, d + 1).getTime() } // 23-25 h across daylight-saving changes
    }
    this.data.clear() // shifts depend on the window; airportsChanged() below starts every airport afresh
    this.simTime = this.window.from
    this.loading = false
    this.o.onSeek?.()
    this.airportsChanged()
  }

  // Loads 2-hour chunks, oldest first, for every airport in use, until the window is covered.
  private async load() {
    if (this.loading || this.mode !== 'replay') return
    this.loading = true
    const gen = this.gen
    try {
      for (;;) {
        const inUse = [...new Map(this.o.airports().map((a) => [a.icao, a])).values()]
        const behind = inUse.map((a) => ({ a, d: this.data.get(a.icao)! })).filter((x) => x.d && x.d.loadedTo - x.d.shift < this.window.to && !x.d.failed)
        if (!behind.length) break
        // The airport furthest behind on the shared timeline goes first, with every airport on the same
        // shift and loaded as far (one request; airports in other time zones need another window).
        const lead = behind.reduce((m, x) => (x.d.loadedTo - x.d.shift < m.d.loadedTo - m.d.shift ? x : m))
        const group = behind.filter((x) => x.d.shift === lead.d.shift && x.d.loadedTo === lead.d.loadedTo)
        const from = lead.d.loadedTo
        const to = Math.min(this.window.to + lead.d.shift, from + CHUNK)
        this.paint(true)
        try {
          const res = await fetch(`/history?from=${Math.round(from)}&to=${Math.round(to)}&step=${STEP_S}&ground=1&airports=${group.map((x) => x.a.icao).join(',')}`)
          if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`)
          const text = await res.text()
          if (gen !== this.gen) return
          const got = new Map<string, ReplayFrame[]>(group.map((x) => [x.a.icao, []]))
          for (const line of text.split('\n')) {
            const d = line ? decodeTaggedFrame(line) : null
            if (d && d.frame.t >= from && d.frame.t < to) got.get(d.airport)?.push(d.frame)
          }
          for (const x of group) {
            const frames = got.get(x.a.icao)!
            x.d.frames.push(...frames.filter((f) => !x.d.frames.length || f.t > x.d.frames.at(-1)!.t))
            x.d.loadedTo = to
          }
        } catch (err) {
          if (gen !== this.gen) return
          for (const x of group) x.d.failed = err instanceof Error ? err.message : String(err)
        }
      }
    } finally {
      if (gen === this.gen) this.loading = false
      this.paint(true)
    }
  }

  // How far every airport in use has loaded: playback waits here.
  private frontier(): number {
    const ds = this.o.airports().map((a) => this.data.get(a.icao)).filter((d): d is AirportData => !!d && !d.failed)
    return ds.length ? Math.min(...ds.map((d) => d.loadedTo - d.shift)) : this.window.from
  }

  private advance(dtMs: number) {
    const end = this.window.to
    const front = this.frontier()
    let t = this.simTime + dtMs
    if (t >= end || (front >= end && t >= this.lastDataTime())) { // loop at the end of the window (or the data)
      this.simTime = this.firstDataTime()
      this.o.onSeek?.()
      return
    }
    if (t > front) t = front // wait for the next chunk
    // Skip stretches where no cup has data (recording gaps, quiet nights at small airports).
    let inData = false
    let next = Infinity
    for (const a of this.o.airports()) {
      const d = this.data.get(a.icao)
      if (!d) continue
      const f = d.frames
      const i = frameIndexAt(f, t + d.shift)
      if (i >= 0 && f[i + 1] && f[i + 1].t - f[i].t <= MAX_GAP_MS) inData = true
      else if (f[i + 1]) next = Math.min(next, f[i + 1].t - d.shift)
    }
    if (!inData && Number.isFinite(next) && next - t > MAX_GAP_MS) t = next
    this.simTime = t
  }

  private firstDataTime() {
    const ts = this.o.airports().map((a) => { const d = this.data.get(a.icao); return d?.frames[0] ? d.frames[0].t - d.shift : Infinity })
    const t = Math.min(...ts)
    return Number.isFinite(t) ? t : this.window.from
  }
  private lastDataTime() {
    return Math.max(this.window.from, ...this.o.airports().map((a) => { const d = this.data.get(a.icao); return d?.frames.length ? d.frames.at(-1)!.t - d.shift : -Infinity }))
  }

  private async pollLive() {
    if (Date.now() < this.livePollAt || this.liveInFlight) return
    const icaos = [...new Set(this.o.airports().map((a) => a.icao))]
    if (!icaos.length) return
    this.livePollAt = Date.now() + LIVE_POLL_MS
    this.liveInFlight = true
    try {
      const res = await fetch(`/live?airports=${icaos.join(',')}`)
      if (!res.ok) return
      for (const line of (await res.text()).split('\n')) {
        const d = line ? decodeTaggedFrame(line) : null
        const a = d && this.data.get(d.airport)
        if (a) {
          a.live = { flights: d.frame.flights, at: d.frame.t }
          const g = this.liveGround.get(d.airport) ?? []
          g.push({ t: d.frame.t, flights: d.frame.flights.filter((f) => f.onGround) })
          if (g.length > 600) g.splice(0, g.length - 600)
          this.liveGround.set(d.airport, g)
        }
      }
    } catch { /* keep the last frames */ } finally {
      this.liveInFlight = false
    }
  }

  // ---------------------------------------------------------------- panel
  private render() {
    const p = this.o.panel
    p.innerHTML = `
      <div class="seg" role="group" aria-label="Traffic">
        <button type="button" data-mode="live">Live</button>
        <button type="button" data-mode="replay">Replay</button>
      </div>
      <p class="clock" data-el="clock"></p>
      <p class="count" data-el="count"></p>
      <div class="traffic-replay" data-el="replay">
        <label class="field"><span class="field-head">Day</span>
          <select data-el="day">${this.days().map((d) => `<option value="${d.value}">${d.label}</option>`).join('')}</select>
        </label>
        <div class="field"><span class="field-head" id="align-head">Line up the cups by</span>
          <div class="seg" role="group" aria-labelledby="align-head">
            <button type="button" data-align="moment" title="Every cup at the same instant">Same moment</button>
            <button type="button" data-align="local" title="Every cup at the same time on its own clock">Local time</button>
          </div>
        </div>
        <div class="row" style="margin-top:10px">
          <button class="btn icon" type="button" data-el="play" aria-label="Pause">
            <svg data-el="pause" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="2.5" width="3" height="11" rx="1"/><rect x="9.5" y="2.5" width="3" height="11" rx="1"/></svg>
            <svg data-el="resume" class="hidden" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 2.8v10.4a.8.8 0 0 0 1.2.7l8.3-5.2a.8.8 0 0 0 0-1.4L5.7 2.1a.8.8 0 0 0-1.2.7z"/></svg>
          </button>
          <select class="grow" data-el="speed" aria-label="Playback speed">${SPEEDS.map((s) => `<option value="${s}">${s === 1 ? 'Real time' : `${s}×`} · a day in ${fmtDuration(DAY / s)}</option>`).join('')}</select>
        </div>
        <div class="scrub">
          <div class="scrub-loaded" data-el="loaded"></div>
          <input type="range" min="0" max="1000" value="0" data-el="scrub" aria-label="Time of day" />
        </div>
        <p class="note range" data-el="range"></p>
      </div>
      <p class="note" data-el="note"></p>`
    for (const el of p.querySelectorAll<HTMLElement>('[data-el]')) this.el[el.dataset.el!] = el
    p.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.addEventListener('click', () => this.setMode(b.dataset.mode as Mode)))
    const day = this.el.day as HTMLSelectElement
    day.value = this.day
    day.addEventListener('change', () => { this.day = day.value; this.save(); this.setWindow() })
    p.querySelectorAll<HTMLButtonElement>('[data-align]').forEach((b) => b.addEventListener('click', () => this.setAlign(b.dataset.align as Align)))
    this.setAlign(this.align, false)
    const speed = this.el.speed as HTMLSelectElement
    speed.value = String(this.speed)
    if (speed.value !== String(this.speed)) { this.speed = 120; speed.value = '120' }
    speed.addEventListener('change', () => { this.speed = Number(speed.value); this.save() })
    this.el.play.addEventListener('click', () => this.togglePlay())
    const scrub = this.el.scrub as HTMLInputElement
    scrub.addEventListener('pointerdown', () => { this.scrubbing = true })
    addEventListener('pointerup', () => { this.scrubbing = false })
    scrub.addEventListener('input', () => {
      const t = this.window.from + (Number(scrub.value) / 1000) * (this.window.to - this.window.from)
      this.simTime = Math.min(t, this.frontier())
      this.o.onSeek?.()
    })
    this.setMode(this.mode, false)
  }

  private setMode(m: Mode, byUser = true) {
    if (m !== this.mode) this.o.onSeek?.()
    this.mode = m
    this.o.panel.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.mode === m)))
    this.el.replay.classList.toggle('hidden', m !== 'replay')
    if (byUser) this.save()
    if (m === 'replay') void this.load()
    else this.livePollAt = 0
    this.paint(true)
  }

  private setAlign(a: Align, byUser = true) {
    const changed = a !== this.align
    this.align = a
    this.o.panel.querySelectorAll('[data-align]').forEach((b) => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.align === a)))
    if (!byUser) return
    this.save()
    if (changed) {
      // Keep the same time of day on screen while every airport reloads from its new window.
      const at = this.simTime - this.window.from
      this.setWindow()
      this.simTime = this.window.from + Math.max(0, at)
    }
  }

  private setPlaying(p: boolean) {
    this.playing = p
    this.el.play.setAttribute('aria-label', p ? 'Pause' : 'Play')
    this.el.pause.classList.toggle('hidden', !p)
    this.el.resume.classList.toggle('hidden', p)
  }

  private paint(force: boolean) {
    const now = performance.now()
    if (!force && now - this.lastPaint < 250) return
    this.lastPaint = now
    const { from, to } = this.window
    if (this.mode === 'live') {
      this.el.clock.textContent = `Live · ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
      const any = this.o.airports().some((a) => this.data.get(a.icao)?.live)
      this.el.note.textContent = any ? 'Within 30 nm of each airport, from adsb.lol through the dev server.' : 'Waiting for live traffic from the dev server. A newly picked airport takes up to a minute.'
      return
    }
    this.el.clock.textContent = fmtClock(this.simTime) // in local-time mode, every cup's own clock reads this
    const front = this.frontier()
    const k = (t: number) => Math.max(0, Math.min(1, (t - from) / (to - from)))
    if (!this.scrubbing) (this.el.scrub as HTMLInputElement).value = String(Math.round(k(this.simTime) * 1000))
    this.el.loaded.style.width = `${k(front) * 100}%`
    this.el.range.textContent = this.day === 'recent' ? `${fmtClock(from)} to ${fmtClock(to)}` : ''
    const failed = this.o.airports().map((a) => this.data.get(a.icao)?.failed).find(Boolean)
    const waiting = front < to && this.simTime >= front - 1000
    this.el.note.textContent = failed
      ? `Some traffic did not load: ${failed}`
      : front < to
        ? `${waiting ? 'Loading the next hours…' : 'Loading'} ${fmtDuration(front - from)} of ${fmtDuration(to - from)} ready. The first load of a day downloads about 800 MB; after that it's cached.`
        : this.align === 'local'
          ? 'Each cup plays the same time on its own clock, so airports in other time zones show a different stretch of the day.'
          : this.day === 'recent'
            ? 'The last 24 hours: adsb.lol\'s daily archive up to midnight UTC, then what the dev server recorded.'
            : 'From adsb.lol\'s daily archive, within 30 nm of each airport.'
  }

  // ---------------------------------------------------------------- persistence
  private read(): { mode?: Mode; day?: string; speed?: number; align?: Align } {
    try { return JSON.parse(localStorage.getItem(this.o.store) ?? '{}') } catch { return {} }
  }
  private save() {
    try { localStorage.setItem(this.o.store, JSON.stringify({ mode: this.mode, day: this.day, speed: this.speed, align: this.align })) } catch { /* private mode */ }
  }
}
