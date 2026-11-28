// Dependency-free low-poly aircraft generator -> glTF 2.0 binary (.glb).
// Conventions: 1 unit = 1 m in the source parameters, then the whole model is scaled so the
// fuselage length is exactly 1; nose along -Z, Y up, +X = right wing, origin at the bounding-box
// centre. One mesh, one primitive, POSITION + NORMAL (flat shaded) + indices, one untextured
// material (so a WebSpatial `materials={[bandId]}` override has a single slot to replace).
//
//   node gen-aircraft.mjs <outDir>     writes heavy/airliner/regional/bizjet/light/heli.glb
//
// One parameter set per AircraftKind (src/aircraftKind.ts), from real dimensions in metres.
import { writeGlb } from './glbkit.mjs'

export const A320 = {
  length: 37.6, fuseRadius: 1.98,
  // fuselage profile: [z fraction from nose, radius fraction, centre-height fraction of radius]
  profile: [[0, 0.02, -0.15], [0.025, 0.45, -0.1], [0.07, 0.8, -0.03], [0.14, 0.98, 0], [0.2, 1, 0],
    [0.62, 1, 0], [0.75, 0.88, 0.12], [0.86, 0.6, 0.35], [0.95, 0.32, 0.55], [1, 0.1, 0.6]],
  sides: 8,
  wing: { rootZ: 0.40, span: 35.8, rootChord: 6.1, tipChord: 1.5, sweepDeg: 25, dihedralDeg: 5, thick: 0.12, y: -0.45 },
  hstab: { rootZ: 0.86, span: 12.45, rootChord: 3.6, tipChord: 1.3, sweepDeg: 30, dihedralDeg: 6, thick: 0.1, y: 0.35 },
  fin: { rootZ: 0.80, height: 6.0, rootChord: 5.8, tipChord: 2.0, sweepDeg: 35, thick: 0.1, y: 0.7 },
  engines: [{ x: 5.75, y: -1.75, z: 0.365, len: 4.4, r: 1.0 }], // mirrored to -x
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

export function buildAircraft(P) {
  const V = [], T = []
  const add = (p) => (V.push(p), V.length - 1)
  // Emit a triangle whose normal points away from `inside`.
  const tri = (a, b, c, inside) => {
    const n = cross(sub(V[b], V[a]), sub(V[c], V[a]))
    const cen = [0, 1, 2].map((k) => (V[a][k] + V[b][k] + V[c][k]) / 3)
    T.push(dot(n, sub(cen, inside)) >= 0 ? [a, b, c] : [a, c, b])
  }
  // Loft closed rings (each ring: {pts:[idx], c:[x,y,z]}) with end caps.
  const loft = (rings, cap = true) => {
    for (let r = 0; r + 1 < rings.length; r++) {
      const A = rings[r], B = rings[r + 1], n = A.pts.length
      const mid = A.c.map((v, k) => (v + B.c[k]) / 2)
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n
        tri(A.pts[i], A.pts[j], B.pts[j], mid)
        tri(A.pts[i], B.pts[j], B.pts[i], mid)
      }
    }
    if (!cap) return
    for (const [end, nb] of [[rings[0], rings[1]], [rings[rings.length - 1], rings[rings.length - 2]]]) {
      const c = add(end.c), n = end.pts.length
      for (let i = 0; i < n; i++) tri(c, end.pts[i], end.pts[(i + 1) % n], nb.c)
    }
  }
  const L = P.length, R = P.fuseRadius, z0 = -L / 2
  // Fuselage: octagonal sections, slightly taller than wide.
  loft(P.profile.map(([f, rf, yf]) => {
    const z = z0 + f * L, r = Math.max(rf * R, 0.02), cy = yf * R, pts = []
    for (let i = 0; i < P.sides; i++) {
      const a = (i / P.sides) * Math.PI * 2 + Math.PI / P.sides
      pts.push(add([Math.cos(a) * r, cy + Math.sin(a) * r * 1.05, z]))
    }
    return { pts, c: [0, cy, z] }
  }))
  // Lifting surface: each half is a loft of two 4-point airfoil diamonds (root at x=0, tip at span/2).
  const surface = (s, vertical = false) => {
    const zr = z0 + s.rootZ * L, yr = s.y * R, half = vertical ? s.height : s.span / 2
    const sweep = Math.tan((s.sweepDeg * Math.PI) / 180), dih = Math.tan(((s.dihedralDeg || 0) * Math.PI) / 180)
    const section = (t, sign) => {
      const chord = s.rootChord + (s.tipChord - s.rootChord) * t, d = half * t
      const le = zr - s.rootChord * 0.25 + d * sweep - (chord - s.rootChord) * 0.25 // quarter-chord sweep
      const th = chord * s.thick * (1 - 0.5 * t)
      const P4 = vertical
        ? [[0, yr + d, le], [th / 2, yr + d, le + chord * 0.35], [0, yr + d, le + chord], [-th / 2, yr + d, le + chord * 0.35]]
        : [[sign * d, yr + d * dih, le], [sign * d, yr + d * dih + th / 2, le + chord * 0.35], [sign * d, yr + d * dih, le + chord], [sign * d, yr + d * dih - th / 2, le + chord * 0.35]]
      const c = [P4[0][0], (P4[1][1] + P4[3][1]) / 2, le + chord * 0.4]
      return { pts: P4.map(add), c }
    }
    if (vertical) loft([section(0, 1), section(1, 1)])
    else for (const sign of [1, -1]) loft([section(0, sign), section(1, sign)])
  }
  if (P.wing) surface(P.wing)
  surface(P.hstab); surface(P.fin, true)
  // Engine nacelles: 6-sided tubes, slightly fatter at the intake, hung on a pylon from the wing
  // underside (mount 'wing') or the rear fuselage side (mount 'tail').
  const slab = (x0, x1, y0, y1, zA, zB) => {
    const box = [[x0, y1, zA], [x1, y1, zA], [x1, y1, zB], [x0, y1, zB], [x0, y0, zA], [x1, y0, zA], [x1, y0, zB], [x0, y0, zB]].map(add)
    const inside = [(x0 + x1) / 2, (y0 + y1) / 2, (zA + zB) / 2]
    for (const [a, b, c, d] of [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 3, 7, 4]]) {
      tri(box[a], box[b], box[c], inside); tri(box[a], box[c], box[d], inside)
    }
  }
  for (const e of P.engines || []) for (const sx of [1, -1]) {
    const zc = z0 + e.z * L, rings = []
    for (const [f, rf] of [[-0.5, 0.95], [-0.2, 1], [0.3, 0.9], [0.5, 0.6]]) {
      const z = zc + f * e.len, pts = []
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; pts.push(add([sx * e.x + Math.cos(a) * e.r * rf, e.y + Math.sin(a) * e.r * rf, z])) }
      rings.push({ pts, c: [sx * e.x, e.y, z] })
    }
    loft(rings)
    const pz = [zc - e.len * 0.1, zc + e.len * 0.35], w = 0.12
    if (e.mount === 'tail') {
      // horizontal stub from the fuselage side to the nacelle's inner side
      const xa = R * 0.5, xb = e.x - e.r * 0.8
      slab(sx > 0 ? xa : -xb, sx > 0 ? xb : -xa, e.y - w, e.y + w, pz[0], pz[1])
    } else {
      const top = e.y + e.r * 0.9, wy = P.wing.y * R + e.x * Math.tan((P.wing.dihedralDeg * Math.PI) / 180)
      slab(sx * e.x - w, sx * e.x + w, top, wy, pz[0], pz[1])
    }
  }
  // Propeller (light aircraft) and main rotor (helicopter) as thin blades, not solid discs, so the
  // aircraft underneath stays visible from above.
  if (P.prop) {
    const z = z0 - 0.04, y = P.prop.y * R
    slab(-P.prop.r, P.prop.r, y - 0.09, y + 0.09, z - 0.03, z + 0.03)
  }
  if (P.rotor) {
    const rz = z0 + P.rotor.z * L, y = P.rotor.y, r = P.rotor.r, w = 0.14
    slab(-r, r, y - 0.03, y + 0.03, rz - w, rz + w)
    slab(-w, w, y - 0.03, y + 0.03, rz - r, rz + r)
    slab(-0.12, 0.12, R * 0.9, y - 0.03, rz - 0.12, rz + 0.12) // mast
  }
  // Normalise: centre on the bounding box, scale so fuselage length = 1.
  const mn = [0, 1, 2].map((k) => Math.min(...V.map((p) => p[k]))), mx = [0, 1, 2].map((k) => Math.max(...V.map((p) => p[k])))
  const c = mn.map((v, k) => (v + mx[k]) / 2)
  return { verts: V.map((p) => p.map((v, k) => (v - c[k]) / L)), tris: T }
}

const JET_PROFILE = A320.profile

// Business and regional jets: T-tail (tailplane on top of the fin), engines on the rear fuselage.
export const KINDS = {
  airliner: A320,
  // Boeing 777-300ER class.
  heavy: {
    length: 73.9, fuseRadius: 3.1, profile: JET_PROFILE, sides: 8,
    wing: { rootZ: 0.37, span: 64.8, rootChord: 11.5, tipChord: 2.3, sweepDeg: 31, dihedralDeg: 6, thick: 0.12, y: -0.5 },
    hstab: { rootZ: 0.87, span: 21.5, rootChord: 6.5, tipChord: 2.0, sweepDeg: 35, dihedralDeg: 7, thick: 0.1, y: 0.35 },
    fin: { rootZ: 0.81, height: 9.5, rootChord: 10, tipChord: 3.2, sweepDeg: 40, thick: 0.1, y: 0.7 },
    engines: [{ x: 9.8, y: -2.9, z: 0.43, len: 7.3, r: 1.75 }],
  },
  // Bombardier CRJ900 class.
  regional: {
    length: 36.2, fuseRadius: 1.35, profile: JET_PROFILE, sides: 8,
    wing: { rootZ: 0.42, span: 24.9, rootChord: 4.4, tipChord: 1.1, sweepDeg: 26, dihedralDeg: 4, thick: 0.12, y: -0.55 },
    hstab: { rootZ: 0.92, span: 8.5, rootChord: 2.4, tipChord: 1.1, sweepDeg: 30, dihedralDeg: 0, thick: 0.1, y: 0.7 + 4.6 / 1.35 },
    fin: { rootZ: 0.80, height: 4.8, rootChord: 4.6, tipChord: 2.4, sweepDeg: 40, thick: 0.1, y: 0.7 },
    engines: [{ x: 2.6, y: 0.7, z: 0.74, len: 4.2, r: 0.75, mount: 'tail' }],
  },
  // Bombardier Challenger 350 class.
  bizjet: {
    length: 20.9, fuseRadius: 1.15, profile: JET_PROFILE, sides: 8,
    wing: { rootZ: 0.44, span: 21.0, rootChord: 3.8, tipChord: 1.1, sweepDeg: 27, dihedralDeg: 3, thick: 0.12, y: -0.55 },
    hstab: { rootZ: 0.9, span: 7.0, rootChord: 1.9, tipChord: 0.9, sweepDeg: 32, dihedralDeg: 0, thick: 0.1, y: 0.7 + 3.1 / 1.15 },
    fin: { rootZ: 0.78, height: 3.3, rootChord: 3.4, tipChord: 1.8, sweepDeg: 42, thick: 0.1, y: 0.7 },
    engines: [{ x: 2.1, y: 0.55, z: 0.71, len: 3.2, r: 0.62, mount: 'tail' }],
  },
  // Cessna 172: straight high wing, propeller disc at the nose.
  light: {
    length: 8.3, fuseRadius: 0.62, sides: 6,
    profile: [[0, 0.55, -0.1], [0.06, 0.8, -0.05], [0.18, 1, 0], [0.42, 1, 0.05], [0.62, 0.62, 0.25], [0.85, 0.35, 0.4], [1, 0.22, 0.45]],
    wing: { rootZ: 0.26, span: 11.0, rootChord: 1.6, tipChord: 1.2, sweepDeg: 0, dihedralDeg: 1.7, thick: 0.12, y: 1.0 },
    hstab: { rootZ: 0.86, span: 3.4, rootChord: 1.1, tipChord: 0.75, sweepDeg: 5, dihedralDeg: 0, thick: 0.1, y: 0.35 },
    fin: { rootZ: 0.8, height: 1.5, rootChord: 1.4, tipChord: 0.7, sweepDeg: 35, thick: 0.1, y: 0.6 },
    prop: { r: 0.95, y: -0.1 },
  },
  // Robinson R44 class: cabin, thin tail boom, main rotor disc on a mast.
  heli: {
    length: 9.0, fuseRadius: 0.95, sides: 8,
    profile: [[0, 0.35, 0], [0.05, 0.8, 0], [0.14, 1, 0], [0.3, 0.95, 0.05], [0.4, 0.45, 0.3], [0.48, 0.16, 0.45], [0.95, 0.12, 0.45], [1, 0.08, 0.45]],
    hstab: { rootZ: 0.88, span: 1.9, rootChord: 0.5, tipChord: 0.35, sweepDeg: 0, dihedralDeg: 0, thick: 0.12, y: 0.45 },
    fin: { rootZ: 0.9, height: 1.2, rootChord: 0.7, tipChord: 0.4, sweepDeg: 30, thick: 0.12, y: 0.45 },
    rotor: { r: 5.0, y: 1.9, z: 0.2 },
  },
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2] || '.'
  for (const [kind, P] of Object.entries(KINDS)) {
    const { verts, tris } = buildAircraft(P)
    const out = `${dir}/${kind}.glb`
    const r = writeGlb(out, verts, tris, { name: kind, color: [0.85, 0.87, 0.9, 1], generator: 'sfo-airspace tools/models/gen-aircraft.mjs' })
    console.log(out, JSON.stringify(r))
  }
}
