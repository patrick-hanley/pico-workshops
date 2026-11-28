import { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_SETTINGS, type ViewSettings } from './types'
import { COFFEE_CUP_SCALE } from './geo'
import { openBus } from './bus'
import { openAirspace } from './scenes'
import { useFlightFeed } from './useFlightFeed'
import { REPLAY_SPEEDS, useReplay } from './useReplay'
import { FlatMap } from './FlatMap'
import { altBand, distanceNm, fmtAlt, fmtSpeed, sizeLabel, sortByDistance, visibleFlights } from './aircraft'

// The main window: authoritative, like the game in lab p4. It polls the feed, owns the view
// settings and the selection, and broadcasts all three to the diorama volume.
const REPLAY_HOURS = [1, 2, 3, 6] as const

const clock = (t: number) =>
  new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' })

function ago(t: number, now: number) {
  const m = Math.max(0, Math.round((now - t) / 60_000))
  return m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`
}

export function ControlPanel() {
  const [mode, setMode] = useState<'live' | 'replay'>('live')
  // Live polling pauses during replay so we don't spend adsb.lol's rate limit on hidden data.
  const liveSnapshot = useFlightFeed(5000, mode === 'live')
  const replay = useReplay()
  const [replayHours, setReplayHours] = useState<number>(1)
  const snapshot = mode === 'replay' ? replay.snapshot : liveSnapshot
  const [settings, setSettings] = useState<ViewSettings>(DEFAULT_SETTINGS)
  const [selectedHex, setSelectedHex] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const bus = useRef<ReturnType<typeof openBus> | null>(null)
  // Latest values for the 'hello' handler, which is registered once.
  const latest = useRef({ snapshot, settings, selectedHex })
  latest.current = { snapshot, settings, selectedHex }

  useEffect(() => {
    const b = openBus((m) => {
      if (m.type === 'hello') {
        // Late-join handshake: the volume missed every earlier broadcast.
        const { snapshot: s, settings: v, selectedHex: h } = latest.current
        if (s) b.post({ type: 'snapshot', snapshot: s })
        b.post({ type: 'settings', settings: v })
        b.post({ type: 'select', hex: h })
      } else if (m.type === 'select') {
        setSelectedHex(m.hex)
      }
    })
    bus.current = b
    return () => {
      b.close()
      bus.current = null
    }
  }, [])

  useEffect(() => {
    if (snapshot) bus.current?.post({ type: 'snapshot', snapshot })
  }, [snapshot])
  useEffect(() => {
    bus.current?.post({ type: 'settings', settings })
  }, [settings])

  // Ticks the "updated 3 s ago" readout.
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])

  const select = (hex: string | null) => {
    setSelectedHex(hex)
    bus.current?.post({ type: 'select', hex })
  }

  const set = <K extends keyof ViewSettings>(key: K, value: ViewSettings[K]) =>
    setSettings((s) => ({ ...s, [key]: value }))

  const openDiorama = () => {
    // Open on a later task (lab p4's gotcha): the volume then says 'hello' and gets the state.
    window.setTimeout(openAirspace, 100)
  }

  const shown = useMemo(
    () => (snapshot ? sortByDistance(visibleFlights(snapshot.flights, settings.showGround)) : []),
    [snapshot, settings.showGround],
  )

  const age = snapshot ? Math.max(0, Math.round((now - snapshot.fetchedAt) / 1000)) : null
  const live = snapshot?.source === 'live'
  const replaying = snapshot?.source === 'replay'

  return (
    <main className="panel">
      <header className="panel-head">
        <div>
          <p className="pico-eyebrow">WebSpatial · PICO OS 6</p>
          <h1 className="panel-title">SFO Airspace</h1>
        </div>
        <button className="pico-btn" type="button" onClick={openDiorama}>
          Open 3D diorama
        </button>
      </header>

      <section className="status" aria-live="polite">
        {snapshot ? (
          <>
            <span className={`pico-chip ${live || replaying ? 'pico-chip--ok' : 'pico-chip--warn'}`}>
              {replaying ? 'Replay' : live ? 'Live · adsb.lol' : 'Offline sample'}
            </span>
            <span className="status-item">{shown.length} aircraft</span>
            {replaying && snapshot.simTime !== undefined ? (
              <span className="status-item">
                {clock(snapshot.simTime)} · {ago(snapshot.simTime, now)}
              </span>
            ) : (
              <span className="status-item">updated {age} s ago</span>
            )}
            {snapshot.error && <span className="status-error">{snapshot.error}</span>}
          </>
        ) : (
          <span className="pico-chip">{mode === 'replay' ? 'Pick how many hours to replay' : 'Loading traffic…'}</span>
        )}
      </section>

      <section className="replay pico-panel" aria-label="Live or replay">
        <div className="mode-switch" role="group" aria-label="Mode">
          <button type="button" className={mode === 'live' ? 'seg seg--on' : 'seg'} aria-pressed={mode === 'live'}
            onClick={() => { setMode('live'); replay.setPlaying(false) }}>
            Live
          </button>
          <button type="button" className={mode === 'replay' ? 'seg seg--on' : 'seg'} aria-pressed={mode === 'replay'}
            onClick={() => setMode('replay')}>
            Replay
          </button>
        </div>
        {mode === 'replay' && (
          <div className="replay-body">
            <div className="replay-row">
              <label className="replay-hours">
                Last
                <select value={replayHours} onChange={(e) => setReplayHours(Number(e.target.value))}>
                  {REPLAY_HOURS.map((h) => <option key={h} value={h}>{h} h</option>)}
                </select>
              </label>
              <button type="button" className="pico-btn" disabled={replay.loading} onClick={() => replay.load(replayHours)}>
                {replay.loading ? 'Loading…' : replay.frames.length ? 'Reload' : 'Load'}
              </button>
              {replay.frames.length > 0 && (
                <button type="button" className="pico-btn" onClick={() => replay.setPlaying(!replay.playing)}>
                  {replay.playing ? 'Pause' : 'Play'}
                </button>
              )}
            </div>
            {replay.loading && <p className="replay-note">Fetching history. The first load downloads about 17 MB per half hour and can take 10–30 s.</p>}
            {replay.error && <p className="status-error">{replay.error}</p>}
            {replay.frames.length > 0 && replay.start !== null && replay.end !== null && replay.time !== null && (
              <>
                <div className="mode-switch" role="group" aria-label="Speed">
                  {REPLAY_SPEEDS.map((x) => (
                    <button key={x} type="button" className={replay.speed === x ? 'seg seg--on' : 'seg'}
                      aria-pressed={replay.speed === x} onClick={() => replay.setSpeed(x)}>
                      {x}×
                    </button>
                  ))}
                </div>
                <div className="timeline">
                  <input type="range" aria-label="Replay position" min={replay.start} max={replay.end} step={1000}
                    value={replay.time} onChange={(e) => replay.seek(Number(e.target.value))} />
                  {replay.gaps.map((g) => (
                    <span key={g.from} className="timeline-gap" title="No data recorded"
                      style={{
                        left: `${((g.from - replay.start!) / (replay.end! - replay.start!)) * 100}%`,
                        width: `${((g.to - g.from) / (replay.end! - replay.start!)) * 100}%`,
                      }} />
                  ))}
                </div>
                <div className="control-ends">
                  <span>{clock(replay.start)}</span>
                  <span>{clock(replay.end)}</span>
                </div>
              </>
            )}
          </div>
        )}
      </section>

      <div className="panel-body">
        <section className="map-card pico-panel">
          <FlatMap snapshot={snapshot} settings={settings} selectedHex={selectedHex} onSelect={select} />
        </section>

        <section className="controls pico-panel" aria-label="View settings">
          <label className="control">
            <span className="control-row">
              <span>Size</span>
              <output>{sizeLabel(settings.dioramaScale)}</output>
            </span>
            <input
              type="range"
              min={COFFEE_CUP_SCALE}
              max={1}
              step={0.025}
              value={settings.dioramaScale}
              onChange={(e) => set('dioramaScale', Number(e.target.value))}
            />
            <span className="control-ends">
              <span>15 cm · coffee cup</span>
              <span>40 cm · table</span>
            </span>
          </label>

          <label className="control">
            <span className="control-row">
              <span>Aircraft size</span>
              <output>{settings.aircraftScale.toFixed(1)}×</output>
            </span>
            <input
              type="range"
              min={0.5}
              max={4}
              step={0.1}
              value={settings.aircraftScale}
              onChange={(e) => set('aircraftScale', Number(e.target.value))}
            />
          </label>

          <label className="control">
            <span className="control-row">
              <span>Altitude exaggeration</span>
              <output>{settings.altitudeExaggeration}×</output>
            </span>
            <input
              type="range"
              min={1}
              max={12}
              step={1}
              value={settings.altitudeExaggeration}
              onChange={(e) => set('altitudeExaggeration', Number(e.target.value))}
            />
          </label>

          <label className="toggle">
            <input
              type="checkbox"
              checked={settings.showGround}
              onChange={(e) => set('showGround', e.target.checked)}
            />
            <span>Show ground traffic</span>
          </label>

          <label className="toggle">
            <input
              type="checkbox"
              checked={settings.view === 'home'}
              onChange={(e) => set('view', e.target.checked ? 'home' : 'map')}
            />
            <span>Home scene: SFO is a coffee cup on the table</span>
          </label>
          {!document.documentElement.classList.contains('is-spatial') && (
            // Desktop browsers can't open the WebSpatial volume; this is the same scene in three.js.
            <a className="pico-btn" href="/preview.html" target="_blank" rel="noreferrer">
              Open 3D coffee-cup preview (desktop)
            </a>
          )}
        </section>

        <section className="flights pico-panel" aria-label="Flights by distance from SFO">
          <div className="flights-head">
            <span>Callsign</span>
            <span>Type</span>
            <span>Alt</span>
            <span>Speed</span>
          </div>
          <ul className="flight-list">
            {shown.map((f) => (
              <li key={f.hex}>
                <button
                  type="button"
                  className={f.hex === selectedHex ? 'flight flight--sel' : 'flight'}
                  aria-pressed={f.hex === selectedHex}
                  onClick={() => select(f.hex === selectedHex ? null : f.hex)}
                  title={`${distanceNm(f).toFixed(1)} nm from SFO`}
                >
                  <span className="flight-cs">
                    <span className="swatch" style={{ background: altBand(f).color }} />
                    {f.callsign}
                  </span>
                  <span>{f.type ?? '—'}</span>
                  <span>{fmtAlt(f)}</span>
                  <span>{fmtSpeed(f)}</span>
                </button>
              </li>
            ))}
            {snapshot && shown.length === 0 && <li className="flight-empty">No aircraft in range.</li>}
          </ul>
        </section>
      </div>

      <footer className="attribution">
        Data:{' '}
        <a className="pico-link" href="https://adsb.lol" target="_blank" rel="noreferrer">
          adsb.lol
        </a>{' '}
        (ODbL) · shoreline: Natural Earth · replay: adsb.lol heatmap history + local recording
      </footer>
    </main>
  )
}
