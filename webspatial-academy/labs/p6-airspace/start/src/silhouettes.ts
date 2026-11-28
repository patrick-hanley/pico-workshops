// Top-down aircraft silhouettes for the flat map. Nose points north (-y), the airframe is 1 unit long
// (y from -0.5 to 0.5), centred on the origin. Each shape is drawn from its right half and mirrored.
import { type AircraftKind } from './aircraftKind.ts'

type Pt = [number, number]

// Right-half outline from nose (x = 0) to tail (x = 0), clockwise; mirrored to close the shape.
function mirrored(right: Pt[]): string {
  const left = [...right].reverse().map(([x, y]): Pt => [-x, y])
  const pts = [...right, ...left.slice(1)]
  return 'M' + pts.map(([x, y]) => `${+x.toFixed(3)} ${+y.toFixed(3)}`).join('L') + 'Z'
}

const ellipse = (cx: number, cy: number, rx: number, ry: number) =>
  `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`

// Swept-wing jet: fuselage half-width w, wingspan half s, sweep, wing root at y0, tailplane half-span t.
function jet(w: number, s: number, sweep: number, chord: number, y0: number, t: number, tailY = 0.36): string {
  return mirrored([
    [0, -0.5],
    [w * 0.7, -0.45],
    [w, -0.36],
    [w, y0],                                // wing root, leading edge
    [s, y0 + sweep],                        // wingtip, leading edge
    [s, y0 + sweep + chord * 0.35],         // wingtip, trailing edge
    [w, y0 + chord],                        // wing root, trailing edge
    [w * 0.8, tailY],
    [t, tailY + 0.1],                       // tailplane tip, leading edge
    [t, tailY + 0.13],
    [w * 0.4, tailY + 0.12],
    [0, 0.5],
  ])
}

const pair = (x: number, y: number, rx: number, ry: number) => ellipse(x, y, rx, ry) + ellipse(-x, y, rx, ry)

const BODIES: Record<AircraftKind, string> = {
  // 777/787 class: wide fuselage, long swept wings.
  heavy: jet(0.05, 0.5, 0.22, 0.2, -0.1, 0.19),
  // 737/A320: swept wings.
  airliner: jet(0.045, 0.47, 0.2, 0.19, -0.1, 0.18),
  // E175/CRJ: slimmer, less span.
  regional: jet(0.042, 0.42, 0.16, 0.17, -0.06, 0.17),
  // Business jet: slender, short span.
  bizjet: jet(0.04, 0.36, 0.12, 0.16, -0.02, 0.15),
  // Cessna-style: straight wing near the nose, long span, straight tailplane.
  light: mirrored([
    [0, -0.5], [0.05, -0.46], [0.06, -0.24], [0.56, -0.24], [0.56, -0.08], [0.06, -0.08],
    [0.03, 0.32], [0.2, 0.34], [0.2, 0.46], [0.02, 0.46], [0, 0.5],
  ]),
  // Helicopter body and tail boom (the rotor disc is drawn separately).
  heli: mirrored([
    [0, -0.34], [0.09, -0.28], [0.11, -0.08], [0.07, 0.06], [0.025, 0.1], [0.02, 0.38], [0.1, 0.4], [0.1, 0.46], [0.02, 0.46], [0, 0.5],
  ]),
  // Airport vehicle: a small box.
  vehicle: 'M-0.3 -0.5h0.6v1h-0.6Z',
}

// Engine nacelles, drawn on top in a darker shade: under the wings for airliners, on the rear
// fuselage for regional and business jets.
const ENGINES: Partial<Record<AircraftKind, string>> = {
  heavy: pair(0.17, -0.02, 0.03, 0.075),
  airliner: pair(0.15, -0.03, 0.026, 0.065),
  regional: pair(0.075, 0.24, 0.026, 0.07),
  bizjet: pair(0.07, 0.26, 0.024, 0.065),
}

export function silhouettePath(kind: AircraftKind): string {
  return BODIES[kind]
}

export function enginePath(kind: AircraftKind): string | undefined {
  return ENGINES[kind]
}

// Helicopters also get a rotor disc (radius in the same units).
export const ROTOR_RADIUS = 0.46
