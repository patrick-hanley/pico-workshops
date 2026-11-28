import { useEffect, useMemo, useRef } from 'react'
import type { Flight, FlightSnapshot, ViewSettings } from './types'
import { DIORAMA_WIDTH_M, REGION_RADIUS_NM, toDiorama } from './geo'
import { extrapolate } from './flights'
import { AIRPORTS, ALT_BANDS, RUNWAYS, SHORELINE, altBand, groundPoint, snapshotDt, visibleFlights } from './aircraft'
import { KIND_SCALE, aircraftKind } from './aircraftKind'
import { ROTOR_RADIUS, enginePath, silhouettePath } from './silhouettes'

// Top-down SVG of the same diorama frame the 3D volume uses: 1 SVG unit = 1 mm of diorama at
// dioramaScale 1, x = east, SVG y = diorama z = south. Every position goes through geo.toDiorama.

const MM = 1000
const R_MM = (DIORAMA_WIDTH_M / 2) * MM // 200
const PAD = 14
const FRAME_MS = 50 // ~20 fps cap for the dead-reckoning redraw
const BASE_GLYPH_MM = 13 // airliner silhouette length at aircraftScale 1 (big enough to read the shape)

const COAST_D = SHORELINE.map(
  (line) => 'M' + line.map((p) => `${(p.x * MM).toFixed(1)} ${(p.z * MM).toFixed(1)}`).join('L'),
).join('')

const RUNWAY_LINES = RUNWAYS.map((r) => {
  const a = groundPoint(r.a)
  const b = groundPoint(r.b)
  return { name: r.name, x1: a.x * MM, y1: a.z * MM, x2: b.x * MM, y2: b.z * MM }
})

const AIRPORT_PTS = AIRPORTS.map((a) => {
  const p = groundPoint(a)
  return { code: a.code, x: p.x * MM, y: p.z * MM }
})

function translateOf(f: Flight, exaggeration: number) {
  const p = toDiorama(f.lat, f.lon, f.altFt, exaggeration)
  return `translate(${(p.x * MM).toFixed(2)} ${(p.z * MM).toFixed(2)})`
}

interface Props {
  snapshot: FlightSnapshot | null
  settings: ViewSettings
  selectedHex: string | null
  onSelect?: (hex: string | null) => void
  className?: string
}

export function FlatMap({ snapshot, settings, selectedHex, onSelect, className }: Props) {
  const groups = useRef(new Map<string, SVGGElement>())
  const flights = useMemo(
    () => (snapshot ? visibleFlights(snapshot.flights, settings.showGround) : []),
    [snapshot, settings.showGround],
  )

  // Smooth motion between polls: move the <g> elements directly, throttled, without React renders.
  useEffect(() => {
    if (!snapshot) return
    let raf = 0
    let last = 0
    const byHex = new Map(flights.map((f) => [f.hex, f]))
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick)
      if (t - last < FRAME_MS) return
      last = t
      const dt = snapshotDt(snapshot, Date.now())
      for (const [hex, el] of groups.current) {
        const f = byHex.get(hex)
        if (f) el.setAttribute('transform', translateOf(extrapolate(f, dt), 1))
      }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [snapshot, flights])

  const now = Date.now()
  const dt = snapshot ? snapshotDt(snapshot, now) : 0
  const glyph = BASE_GLYPH_MM * settings.aircraftScale
  const selected = flights.find((f) => f.hex === selectedHex)
  const vb = `${-R_MM - PAD} ${-R_MM - PAD} ${2 * (R_MM + PAD)} ${2 * (R_MM + PAD)}`

  const renderFlight = (f: Flight) => {
    const cur = extrapolate(f, dt)
    const isSel = f.hex === selectedHex
    const color = altBand(f).color
    const kind = aircraftKind(f.type, f.category)
    const size = glyph * KIND_SCALE[kind]
    const engines = enginePath(kind)
    const fill = isSel ? '#fff' : color
    return (
      <g
        key={f.hex}
        data-hex={f.hex}
        className={isSel ? 'ac ac--sel' : 'ac'}
        transform={translateOf(cur, 1)}
        ref={(el) => {
          if (el) groups.current.set(f.hex, el)
          else groups.current.delete(f.hex)
        }}
        onClick={onSelect ? () => onSelect(isSel ? null : f.hex) : undefined}
      >
        <title>{`${f.callsign}${f.type ? ` · ${f.type}` : ''} · ${kind} · ${f.onGround ? 'ground' : `${Math.round(f.altFt)} ft`}`}</title>
        <circle r={Math.max(6, size * 0.6)} fill="transparent" />
        {isSel && <circle r={size * 0.7} className="ac-ring" />}
        <g data-kind={kind} transform={`rotate(${f.trackDeg.toFixed(1)}) scale(${size})`}>
          {kind === 'heli' && (
            <circle r={ROTOR_RADIUS} fill="none" stroke={fill} strokeWidth={0.03} strokeDasharray="0.07 0.05" opacity={0.8} />
          )}
          <path d={silhouettePath(kind)} fill={fill} stroke={isSel ? color : 'rgba(0,0,0,.6)'} strokeWidth={0.04} strokeLinejoin="round" />
          {engines && <path d={engines} fill="rgba(0,0,0,.45)" />}
        </g>
        {isSel && (
          <text className="ac-label" x={size * 0.7 + 3} y={-size * 0.5}>
            {f.callsign}
          </text>
        )}
      </g>
    )
  }

  return (
    <div className={`flatmap ${className ?? ''}`}>
      <svg viewBox={vb} role="img" aria-label="Top-down map of air traffic within 30 nautical miles of SFO">
        <defs>
          <clipPath id="region-clip">
            <circle r={R_MM} />
          </clipPath>
        </defs>
        <circle r={R_MM} className="fm-region" />
        {[10, 20].map((nm) => (
          <circle key={nm} r={(R_MM * nm) / REGION_RADIUS_NM} className="fm-ring" />
        ))}
        <g clipPath="url(#region-clip)">
          <path d={COAST_D} className="fm-coast" />
        </g>
        {RUNWAY_LINES.map((r) => (
          <line key={r.name} {...r} className="fm-runway" />
        ))}
        {AIRPORT_PTS.map((a) => (
          <g key={a.code} transform={`translate(${a.x} ${a.y})`} className="fm-airport">
            <circle r={3} />
            <text x={5} y={3}>
              {a.code}
            </text>
          </g>
        ))}
        <text className="fm-sfo" x={6} y={14}>
          SFO
        </text>
        <text className="fm-north" x={0} y={-R_MM + 12}>
          N
        </text>
        <text className="fm-scale" x={R_MM * 0.707 + 4} y={R_MM * 0.707 + 8}>
          {REGION_RADIUS_NM} nm
        </text>
        {/* Selected last so it draws on top. */}
        {flights.filter((f) => f.hex !== selectedHex).map(renderFlight)}
        {selected && renderFlight(selected)}
      </svg>
      <ul className="fm-legend" aria-label="Altitude bands">
        {ALT_BANDS.filter((b) => settings.showGround || b.id !== 'gnd').map((b) => (
          <li key={b.id}>
            <span className="swatch" style={{ background: b.color }} />
            {b.label}
          </li>
        ))}
      </ul>
    </div>
  )
}
