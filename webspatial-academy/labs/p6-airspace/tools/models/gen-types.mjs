// Multi-material aircraft FAMILY models for the photo overlay (type-accurate shapes, real proportions).
//   node gen-types.mjs <outDir>     writes <family>.glb for every family below + manifest.json
//
// Conventions (same as gen-aircraft.mjs): source parameters in metres, then the whole model is scaled so
// the fuselage length is exactly 1 and centred on its bounding box; nose along -Z, Y up, +X right wing.
// One mesh, one primitive per material, materials named EXACTLY:
//   body   fuselage (+ spinner, hump)          tail   vertical fin only
//   wing   wings, tailplanes, winglets, struts engine nacelles, pylons, propellers, rotors, landing gear
//   glass  windscreen, side window band, intake faces (near black)
// body/tail/wing default to light grey-white, so a livery can tint each one separately.
// Fuselage and nacelles are smooth shaded, lifting surfaces are flat shaded.
import fs from 'node:fs'
import path from 'node:path'

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const D2R = Math.PI / 180
const lin = (a, b, n) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1))

// ---------------------------------------------------------------- mesh builder
class Group {
  constructor() { this.P = []; this.N = []; this.I = []; this.weld = new Map() }
  vert(p, smooth, part) {
    if (smooth) {
      const k = `${part}|${p.map((v) => v.toFixed(4)).join(',')}`
      const hit = this.weld.get(k)
      if (hit !== undefined) return hit
      this.weld.set(k, this.P.length)
    }
    this.P.push(p); this.N.push([0, 0, 0])
    return this.P.length - 1
  }
}
class Builder {
  constructor() { this.g = {}; this.part = 0 }
  grp(name) { return (this.g[name] ||= new Group()) }
  newPart() { this.part++ }
  // Triangle whose outward side faces away from `inside`.
  tri(name, a, b, c, inside, smooth) {
    const g = this.grp(name)
    let n = cross(sub(b, a), sub(c, a))
    const cen = mul(add3(add3(a, b), c), 1 / 3)
    if (dot(n, sub(cen, inside)) < 0) { [b, c] = [c, b]; n = mul(n, -1) }
    if (Math.hypot(...n) < 1e-14) return
    const ids = [a, b, c].map((p) => g.vert(p, smooth, this.part))
    const unit = mul(n, 1 / Math.hypot(...n))
    for (const i of ids) g.N[i] = smooth ? add3(g.N[i], n) : unit // smooth: area-weighted accumulate
    g.I.push(...ids)
  }
  quad(name, a, b, c, d, inside, smooth) { this.tri(name, a, b, c, inside, smooth); this.tri(name, a, c, d, inside, smooth) }
  // Loft closed rings {pts:[[x,y,z]...], c:[x,y,z]} with end caps.
  loft(name, rings, smooth, cap = true) {
    this.newPart()
    for (let r = 0; r + 1 < rings.length; r++) {
      const A = rings[r], B = rings[r + 1], n = A.pts.length, mid = mul(add3(A.c, B.c), 0.5)
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; this.quad(name, A.pts[i], A.pts[j], B.pts[j], B.pts[i], mid, smooth) }
    }
    if (!cap) return
    for (const [e, nb] of [[rings[0], rings[1]], [rings.at(-1), rings.at(-2)]]) {
      const n = e.pts.length
      for (let i = 0; i < n; i++) this.tri(name, e.c, e.pts[i], e.pts[(i + 1) % n], nb.c, smooth)
    }
  }
  box(name, c, h, rotY = 0, rotZ = 0) { // axis-aligned half-extents h=[x,y,z], rotated about Z then Y around its centre
    const pts = []
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      let p = [sx * h[0], sy * h[1], sz * h[2]]
      p = [p[0] * Math.cos(rotZ) - p[1] * Math.sin(rotZ), p[0] * Math.sin(rotZ) + p[1] * Math.cos(rotZ), p[2]]
      p = [p[0] * Math.cos(rotY) + p[2] * Math.sin(rotY), p[1], -p[0] * Math.sin(rotY) + p[2] * Math.cos(rotY)]
      pts.push(add3(p, c))
    }
    this.newPart()
    for (const [a, b, c2, d] of [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]]) this.quad(name, pts[a], pts[b], pts[c2], pts[d], c, false)
  }
  // A tube along z from rings of radius [z, r] at centre (cx,cy); `n` sides, smooth.
  tube(name, cx, cy, prof, n = 14, smooth = true) {
    const rings = prof.map(([z, r]) => ({ pts: Array.from({ length: n }, (_, i) => { const a = (i / n) * 2 * Math.PI; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r, z] }), c: [cx, cy, z] }))
    this.loft(name, rings, smooth)
  }
  // Wheel: short cylinder with axis along x.
  wheel(name, c, r, w, n = 10) {
    const rings = [-w / 2, w / 2].map((x) => ({ pts: Array.from({ length: n }, (_, i) => { const a = (i / n) * 2 * Math.PI; return [c[0] + x, c[1] + Math.cos(a) * r, c[2] + Math.sin(a) * r] }), c: [c[0] + x, c[1], c[2]] }))
    this.loft(name, rings, false)
  }
}

// 6-point airfoil section in (chord, thickness) units.
const AIRFOIL = [[0, 0], [0.12, 0.5], [0.45, 0.5], [1, 0.06], [0.5, -0.4], [0.14, -0.34]]
// Lifting surface: LE points p0 (root) and p1 (tip), chords c0/c1, thickness t0/t1 along unit vector tv.
function surface(B, name, p0, p1, c0, c1, t0, t1, tv) {
  B.newPart()
  const sec = (p, c, t) => ({ pts: AIRFOIL.map(([u, v]) => add3(add3(p, [0, 0, u * c]), mul(tv, v * t))), c: add3(p, [0, 0, c * 0.4]) })
  B.loft(name, [sec(p0, c0, t0), sec(p1, c1, t1)], false)
}
// Horizontal surface (both halves), root at x=0.
function wingPair(B, name, w, extraY = 0) {
  const half = w.span / 2, sw = Math.tan((w.sweep || 0) * D2R), dih = Math.tan((w.dih || 0) * D2R)
  const th = w.thick ?? 0.12
  for (const s of [1, -1]) {
    surface(B, name, [0, w.y, w.zLE], [s * half, w.y + half * dih, w.zLE + half * sw], w.rc, w.tc, w.rc * th, w.tc * th * 0.8, [0, 1, 0])
  }
  return { leAt: (x) => w.zLE + Math.abs(x) * sw, yAt: (x) => w.y + Math.abs(x) * dih }
}
function fin(B, name, f) {
  const sw = Math.tan((f.sweep || 35) * D2R)
  surface(B, name, [0, f.y, f.zLE], [0, f.y + f.h, f.zLE + f.h * sw], f.rc, f.tc, f.rc * 0.1, f.tc * 0.08, [1, 0, 0])
}
function winglet(B, w, ww, h, wl) { // upward winglet at each wingtip
  const half = w.span / 2, dih = Math.tan((w.dih || 0) * D2R), sw = Math.tan((w.sweep || 0) * D2R)
  for (const s of [1, -1]) {
    const x = s * (half - 0.05), y = w.y + half * dih, z = w.zLE + half * sw
    surface(B, 'wing', [x, y, z + (w.tc - wl) * 0.2], [x + s * h * 0.12, y + h, z + (w.tc - wl) * 0.2 + h * 0.7], wl, wl * 0.35, wl * 0.1, wl * 0.05, [1, 0, 0])
  }
}

// ---------------------------------------------------------------- fuselage
// f in 0..1 from the nose. Returns the elliptical section at that station.
function fuseAt(P, f) {
  const nose = P.nose ?? 0.06, tail0 = P.tail0 ?? 0.62, tailMin = P.tailMin ?? 0.1, up = P.up ?? 0.5
  let s = 1, cy = 0
  if (f < nose) { const t = f / nose; s = Math.max(Math.sqrt(1 - (1 - t) ** 2), 0.03); cy = -P.R * 0.12 * (1 - t) }
  else if (f > tail0) { const t = (f - tail0) / (1 - tail0); s = 1 - (1 - tailMin) * t ** 1.7; cy = up * P.R * t * t }
  return { z: f * P.L, rx: P.R * (P.rxF ?? 1) * s, ry: P.R * (P.ryF ?? 1.05) * s, cy, s }
}
const ringAt = (st, n, k = 1) => ({
  pts: Array.from({ length: n }, (_, i) => { const a = (i / n) * 2 * Math.PI + Math.PI / n; return [Math.cos(a) * st.rx * k, st.cy + Math.sin(a) * st.ry * k, st.z] }),
  c: [0, st.cy, st.z],
})
function fuselage(B, P) {
  const nose = P.nose ?? 0.06, tail0 = P.tail0 ?? 0.62
  const fs = [...[0, 0.06, 0.15, 0.3, 0.5, 0.7, 0.88, 1].map((t) => t * nose), (nose + tail0) / 2, tail0,
    ...[0.15, 0.32, 0.5, 0.68, 0.82, 0.93, 1].map((t) => tail0 + t * (1 - tail0))]
  B.loft('body', fs.map((f) => ringAt(fuseAt(P, f), 16)), true)
  if (P.hump) B.loft('body', P.hump.map(([z, rx, ry, cy]) => ({ pts: Array.from({ length: 14 }, (_, i) => { const a = (i / 14) * 2 * Math.PI; return [Math.cos(a) * rx, cy + Math.sin(a) * ry, z] }), c: [0, cy, z] })), true)
  // Windscreen: dark patch on the upper nose.
  const [w0, w1] = P.screen ?? [nose * 0.55, nose * 1.5]
  const angs = lin(Math.PI / 2 - (P.screenArc ?? 0.95), Math.PI / 2 + (P.screenArc ?? 0.95), 7)
  const wf = lin(w0, w1, 4)
  B.newPart()
  const gp = (f, a) => { const st = fuseAt(P, f); return [Math.cos(a) * st.rx * 1.06, st.cy + Math.sin(a) * st.ry * 1.06, st.z] } // 6%: the nose curves faster than its facets
  for (let i = 0; i + 1 < wf.length; i++) for (let j = 0; j + 1 < angs.length; j++) {
    B.quad('glass', gp(wf[i], angs[j]), gp(wf[i], angs[j + 1]), gp(wf[i + 1], angs[j + 1]), gp(wf[i + 1], angs[j]), [0, fuseAt(P, wf[i]).cy, wf[i] * P.L], false)
  }
  // Side window band on both sides.
  if (P.windows) {
    const [f0, f1] = P.windows
    const fsW = lin(f0, f1, 14)
    const a0 = P.winA0 ?? 0.3, a1 = P.winA1 ?? 0.45
    for (const side of [1, -1]) {
      const ang = (a) => (side > 0 ? a : Math.PI - a)
      for (let i = 0; i + 1 < fsW.length; i++) {
        const A = fuseAt(P, fsW[i]), C = fuseAt(P, fsW[i + 1])
        const pt = (st, a) => [Math.cos(ang(a)) * st.rx * 1.024, st.cy + Math.sin(ang(a)) * st.ry * 1.024, st.z]
        B.quad('glass', pt(A, a0), pt(A, a1), pt(C, a1), pt(C, a0), [0, A.cy, A.z], false)
      }
    }
  }
}

// ---------------------------------------------------------------- engines
const NACELLE = (len, r, intake = true) => [
  [-len * 0.5, r * 0.82], [-len * 0.46, r * 0.98], [-len * 0.25, r], [len * 0.1, r * 0.95], [len * 0.35, r * 0.8], [len * 0.5, r * 0.55]]
function nacelle(B, e, zc) {
  B.tube('engine', e.x, e.y, NACELLE(e.len, e.r).map(([dz, r]) => [zc + dz, r]), 14)
  // dark intake face + exhaust plug
  B.newPart()
  const zf = zc - e.len * 0.455, n = 12
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI, b = ((i + 1) / n) * 2 * Math.PI, r = e.r * 0.86
    B.tri('glass', [e.x, e.y, zf - 0.02], [e.x + Math.cos(a) * r, e.y + Math.sin(a) * r, zf], [e.x + Math.cos(b) * r, e.y + Math.sin(b) * r, zf], [e.x, e.y, zc], false)
  }
  B.tube('engine', e.x, e.y, [[zc + e.len * 0.45, e.r * 0.3], [zc + e.len * 0.62, e.r * 0.05]], 8)
}
function propeller(B, c, r, blades, w = 0.1) {
  for (let k = 0; k < blades; k++) {
    const a = (k / blades) * Math.PI + 0.35
    B.box('engine', [c[0] + Math.cos(a) * r * 0.5, c[1] + Math.sin(a) * r * 0.5, c[2]], [r * 0.5, r * 0.045, w * 0.5], 0, a)
  }
  B.tube('engine', c[0], c[1], [[c[2] - r * 0.28, r * 0.02], [c[2] - r * 0.2, r * 0.1], [c[2] + r * 0.05, r * 0.12]], 10)
}

// ---------------------------------------------------------------- families
// All lengths in metres. zLE = leading-edge z of the root, measured from the nose.
const FAMILIES = {
  // Airbus A320 / Boeing 737-800 class.
  narrow: {
    L: 37.6, R: 1.98, nose: 0.065, tail0: 0.62, up: 0.45, windows: [0.1, 0.88], screen: [0.02, 0.085],
    wing: { zLE: 13.6, span: 35.8, rc: 6.1, tc: 1.5, sweep: 26, dih: 5, y: -0.95 },
    hstab: { zLE: 32.2, span: 12.45, rc: 3.6, tc: 1.3, sweep: 32, dih: 6, y: 0.85, thick: 0.1 },
    fin: { zLE: 28.6, y: 0.7, h: 6.0, rc: 5.8, tc: 2.0, sweep: 38 },
    winglet: { h: 2.2, c: 1.5 },
    engines: [{ x: 5.75, r: 1.0, len: 4.4, mount: 'wing' }],
  },
  // Boeing 757-200.
  b757: {
    L: 47.3, R: 1.87, nose: 0.055, tail0: 0.66, up: 0.4, windows: [0.08, 0.9], screen: [0.015, 0.075],
    wing: { zLE: 19.0, span: 38.05, rc: 8.3, tc: 1.6, sweep: 27, dih: 5, y: -0.85 },
    hstab: { zLE: 41.8, span: 15.2, rc: 4.8, tc: 1.6, sweep: 32, dih: 6, y: 0.8, thick: 0.1 },
    fin: { zLE: 37.2, y: 0.7, h: 6.6, rc: 7.0, tc: 2.4, sweep: 38 },
    engines: [{ x: 6.0, r: 1.05, len: 5.2, mount: 'wing' }],
  },
  // Boeing 787-9 (stand-in for 767/777/A330/A350).
  wide: {
    L: 62.8, R: 2.95, nose: 0.06, tail0: 0.64, up: 0.5, windows: [0.08, 0.9], screen: [0.015, 0.07],
    wing: { zLE: 24.0, span: 60.1, rc: 10.5, tc: 2.2, sweep: 31, dih: 6, y: -1.35 },
    hstab: { zLE: 55.0, span: 20.0, rc: 6.0, tc: 2.0, sweep: 34, dih: 6, y: 1.1, thick: 0.1 },
    fin: { zLE: 50.0, y: 1.1, h: 8.4, rc: 9.0, tc: 3.0, sweep: 40 },
    engines: [{ x: 9.6, r: 1.45, len: 6.4, mount: 'wing' }],
  },
  // Boeing 747-400.
  b747: {
    L: 70.7, R: 3.25, nose: 0.065, tail0: 0.68, up: 0.55, ryF: 1.04, windows: [0.07, 0.9], screen: [0.015, 0.075],
    hump: [[4.0, 0.25, 0.2, 2.2], [9.0, 1.6, 1.15, 2.7], [14.0, 2.0, 1.45, 2.95], [24.0, 1.95, 1.4, 2.95], [32.0, 1.4, 0.9, 2.7], [36.5, 0.5, 0.25, 2.4]],
    wing: { zLE: 26.0, span: 64.4, rc: 16.5, tc: 3.6, sweep: 38, dih: 6, y: -1.8 },
    hstab: { zLE: 62.0, span: 22.2, rc: 8.5, tc: 2.8, sweep: 40, dih: 6, y: 1.2, thick: 0.1 },
    fin: { zLE: 55.8, y: 1.4, h: 9.6, rc: 10.2, tc: 3.6, sweep: 44 },
    winglet: { h: 1.9, c: 3.0 },
    engines: [{ x: 11.8, r: 1.35, len: 6.6, mount: 'wing' }, { x: 24.0, r: 1.35, len: 6.6, mount: 'wing' }],
  },
  // Airbus A380-800: full-length upper deck.
  a380: {
    L: 72.7, R: 3.55, nose: 0.07, tail0: 0.7, up: 0.45, ryF: 1.3, windows: [0.07, 0.88], winA0: 0.28, winA1: 0.42, screen: [0.02, 0.09],
    wing: { zLE: 25.0, span: 79.8, rc: 17.5, tc: 3.2, sweep: 34, dih: 6, y: -2.1 },
    hstab: { zLE: 62.5, span: 30.4, rc: 9.5, tc: 3.3, sweep: 36, dih: 6, y: 1.8, thick: 0.1 },
    fin: { zLE: 55.5, y: 2.0, h: 9.8, rc: 12.5, tc: 4.0, sweep: 42 },
    engines: [{ x: 12.7, r: 1.55, len: 7.4, mount: 'wing' }, { x: 25.6, r: 1.55, len: 7.4, mount: 'wing' }],
  },
  // Embraer E175.
  ejet: {
    L: 31.7, R: 1.5, nose: 0.07, tail0: 0.62, up: 0.45, windows: [0.1, 0.86], screen: [0.02, 0.095],
    wing: { zLE: 12.0, span: 28.65, rc: 5.0, tc: 1.3, sweep: 24, dih: 4, y: -0.75 },
    hstab: { zLE: 27.2, span: 11.0, rc: 3.0, tc: 1.1, sweep: 30, dih: 4, y: 0.85, thick: 0.1 },
    fin: { zLE: 24.8, y: 0.6, h: 5.0, rc: 4.6, tc: 1.9, sweep: 36 },
    winglet: { h: 1.0, c: 1.1 },
    engines: [{ x: 4.4, r: 0.95, len: 4.0, mount: 'wing' }],
  },
  // Bombardier CRJ-900: rear engines, T-tail.
  crj: {
    L: 36.2, R: 1.35, nose: 0.075, tail0: 0.62, up: 0.5, windows: [0.1, 0.84], screen: [0.02, 0.095],
    wing: { zLE: 14.0, span: 24.85, rc: 4.4, tc: 1.2, sweep: 28, dih: 4, y: -0.85 },
    hstab: { zLE: 32.6, span: 8.7, rc: 2.5, tc: 1.1, sweep: 30, dih: 0, y: 5.5, thick: 0.1 },
    fin: { zLE: 28.9, y: 0.6, h: 5.0, rc: 4.6, tc: 2.4, sweep: 40 },
    engines: [{ x: 2.3, y: 0.45, zc: 27.0, r: 0.75, len: 4.2, mount: 'tail' }],
  },
  // De Havilland Q400 / ATR class turboprop.
  turboprop: {
    L: 32.8, R: 1.3, nose: 0.07, tail0: 0.6, up: 0.4, windows: [0.12, 0.8], screen: [0.02, 0.09],
    wing: { zLE: 11.0, span: 28.4, rc: 3.2, tc: 1.6, sweep: 3, dih: 0, y: 1.05, thick: 0.15 },
    hstab: { zLE: 28.8, span: 8.4, rc: 2.5, tc: 1.2, sweep: 15, dih: 0, y: 6.0, thick: 0.1 },
    fin: { zLE: 25.4, y: 0.5, h: 5.7, rc: 4.6, tc: 2.4, sweep: 35 },
    engines: [{ x: 5.5, r: 0.55, len: 7.0, mount: 'wingmid', prop: { r: 2.05, blades: 6 } }],
  },
  // Bombardier Challenger / Gulfstream class business jet.
  bizjet: {
    L: 20.9, R: 1.15, nose: 0.085, tail0: 0.6, up: 0.45, windows: [0.14, 0.7], winA0: 0.3, winA1: 0.4, screen: [0.025, 0.11],
    wing: { zLE: 8.8, span: 21.0, rc: 3.8, tc: 1.1, sweep: 27, dih: 3, y: -0.6 },
    hstab: { zLE: 18.6, span: 7.0, rc: 1.9, tc: 0.9, sweep: 32, dih: 0, y: 4.0, thick: 0.1 },
    fin: { zLE: 15.8, y: 0.5, h: 3.4, rc: 3.4, tc: 1.8, sweep: 42 },
    winglet: { h: 1.0, c: 0.9 },
    engines: [{ x: 1.95, y: 0.5, zc: 15.8, r: 0.6, len: 3.2, mount: 'tail' }],
  },
  // Cessna 172: high wing, struts, fixed tricycle gear, propeller.
  ga: {
    L: 8.3, R: 0.62, nose: 0.1, tail0: 0.45, tailMin: 0.2, up: 0.6, ryF: 1.15, rxF: 0.9, windows: [0.2, 0.5], winA0: 0.35, winA1: 0.62, screen: [0.1, 0.24], screenArc: 1.1,
    wing: { zLE: 2.2, span: 11.0, rc: 1.65, tc: 1.25, sweep: 0, dih: 1.5, y: 0.8, thick: 0.12 },
    hstab: { zLE: 7.0, span: 3.4, rc: 1.1, tc: 0.8, sweep: 6, dih: 0, y: 0.5, thick: 0.1 },
    fin: { zLE: 6.6, y: 0.4, h: 1.4, rc: 1.4, tc: 0.7, sweep: 35 },
    prop: { r: 0.95, blades: 2 },
    gear: true,
  },
  // Robinson R44 / Airbus AS350 class light helicopter.
  heli: {
    L: 9.0, R: 0.95, nose: 0.13, tail0: 0.34, tailMin: 0.11, up: 0.0, ryF: 1.1, rxF: 0.95, screen: [0.01, 0.3], screenArc: 1.2,
    hstab: { zLE: 7.8, span: 1.8, rc: 0.5, tc: 0.35, sweep: 0, dih: 0, y: 0.1, thick: 0.1 },
    fin: { zLE: 8.0, y: 0.05, h: 1.3, rc: 0.75, tc: 0.4, sweep: 30 },
    rotor: { r: 5.0, y: 1.95, z: 2.4, blades: 2 },
    heli: true,
  },
}

function build(P) {
  const B = new Builder()
  if (P.heli) {
    // Cabin pod + slim tail boom instead of the generic fuselage taper.
    const prof = [[0, 0.1, -0.1], [0.02, 0.5, -0.1], [0.07, 0.82, -0.02], [0.16, 1, 0], [0.3, 0.98, 0.04], [0.4, 0.6, 0.22], [0.48, 0.2, 0.34], [0.7, 0.115, 0.34], [0.94, 0.08, 0.36], [1, 0.05, 0.36]]
    B.loft('body', prof.map(([f, s, cy]) => ringAt({ z: f * P.L, rx: P.R * s * (f > 0.45 ? 1 : 0.95), ry: P.R * s * (f > 0.45 ? 1 : 1.1), cy: cy * P.R }, 14)), true)
    fuselageGlass(B, P)
    B.loft('body', [[2.2, 0.3, 0.2, 1.25], [3.0, 0.8, 0.45, 1.25], [4.0, 0.7, 0.4, 1.2], [4.8, 0.2, 0.1, 1.1]].map(([z, rx, ry, cy]) => ({ pts: Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * 2 * Math.PI; return [Math.cos(a) * rx, cy + Math.sin(a) * ry, z] }), c: [0, cy, z] })), true) // engine cowl
    const r = P.rotor
    B.box('engine', [0, 1.5, r.z + 0.4], [0.1, 0.3, 0.1]) // mast
    for (let k = 0; k < r.blades; k++) B.box('engine', [Math.cos(k * Math.PI) * r.r / 2, r.y, r.z + 0.4], [r.r / 2, 0.025, 0.14], 0)
    B.box('engine', [0.12, 0.45 + 0.1, P.L * 0.97], [0.03, 0.4, 0.07], 0, 0) // tail rotor blades
    for (const s of [1, -1]) { // skids
      B.box('engine', [s * 0.95, -1.35, 2.5], [0.04, 0.04, 2.0])
      B.box('engine', [s * 0.82, -1.08, 1.5], [0.03, 0.28, 0.03], 0, -s * 0.25)
      B.box('engine', [s * 0.82, -1.08, 3.4], [0.03, 0.28, 0.03], 0, -s * 0.25)
    }
  } else {
    fuselage(B, P)
  }
  const fw = P.wing ? wingPair(B, 'wing', P.wing) : null
  if (P.wing && P.winglet) winglet(B, P.wing, P.wing, P.winglet.h, P.winglet.c)
  if (P.hstab) wingPair(B, 'wing', P.hstab)
  fin(B, 'tail', P.fin)
  for (const e of P.engines || []) for (const s of [1, -1]) {
    const x = s * e.x
    if (e.mount === 'tail') {
      const ee = { ...e, x, y: e.y }
      nacelle(B, ee, e.zc)
      const xa = P.R * 0.45, xb = e.x - e.r * 0.7
      B.box('body', [s * (xa + xb) / 2, e.y - 0.05, e.zc + e.len * 0.12], [(xb - xa) / 2, 0.14, e.len * 0.28])
    } else if (e.mount === 'wingmid') { // turboprop nacelle sitting under the high wing, propeller on the front
      const wy = P.wing.y - 0.65 + Math.abs(e.x) * Math.tan((P.wing.dih || 0) * D2R)
      const zc = fw.leAt(e.x) + 0.4
      B.tube('engine', x, wy, [[zc - e.len * 0.5, e.r * 0.5], [zc - e.len * 0.42, e.r * 0.9], [zc - e.len * 0.3, e.r], [zc + e.len * 0.2, e.r], [zc + e.len * 0.42, e.r * 0.6], [zc + e.len * 0.5, e.r * 0.2]], 12)
      B.box('engine', [x, wy + e.r * 0.8, zc], [0.12, 0.35, 1.2])
      propeller(B, [x, wy, zc - e.len * 0.5 - 0.1], e.prop.r, e.prop.blades, 0.16)
    } else {
      const zc = fw.leAt(e.x) + e.len * 0.05
      const wy = fw.yAt(e.x)
      const ey = wy - e.r * 1.0 - 0.45
      nacelle(B, { ...e, x, y: ey }, zc)
      B.box('wing', [x, (ey + e.r * 0.85 + wy) / 2, zc + e.len * 0.1], [0.12, (wy - ey - e.r * 0.85) / 2 + 0.1, e.len * 0.3])
    }
  }
  if (P.prop) {
    const st = fuseAt(P, 0)
    propeller(B, [0, st.cy, -0.12], P.prop.r, P.prop.blades, 0.12)
  }
  if (P.gear) {
    for (const s of [1, -1]) {
      B.box('wing', [s * 0.95, 0.1, 3.1], [0.04, 0.55, 0.04], 0, -s * 0.9) // wing strut
      B.box('engine', [s * 0.82, -0.78, 3.3], [0.03, 0.4, 0.03], 0, s * 0.25) // main gear leg
      B.wheel('engine', [s * 0.98, -1.12, 3.25], 0.19, 0.12)
    }
    B.box('engine', [0, -0.68, 0.9], [0.03, 0.4, 0.03]) // nose gear
    B.wheel('engine', [0, -1.0, 0.85], 0.17, 0.1)
  }
  return B
}
function fuselageGlass(B, P) {
  const gp = (f, a) => { const z = f * P.L; const k = f < 0.13 ? 0.5 + 0.5 * (f / 0.13) : 1; return [Math.cos(a) * P.R * 0.95 * k * 1.01, Math.sin(a) * P.R * 1.1 * k * 1.01 - 0.1 * (1 - k), z] }
  const wf = lin(0.01, 0.26, 5), angs = lin(Math.PI / 2 - 1.2, Math.PI / 2 + 1.2, 9)
  B.newPart()
  for (let i = 0; i + 1 < wf.length; i++) for (let j = 0; j + 1 < angs.length; j++) B.quad('glass', gp(wf[i], angs[j]), gp(wf[i], angs[j + 1]), gp(wf[i + 1], angs[j + 1]), gp(wf[i + 1], angs[j]), [0, 0, wf[i] * P.L], false)
}

// ---------------------------------------------------------------- glTF writer
const COLORS = { body: [0.9, 0.9, 0.9, 1], tail: [0.9, 0.9, 0.9, 1], wing: [0.9, 0.9, 0.9, 1], engine: [0.55, 0.55, 0.55, 1], glass: [0.03, 0.035, 0.045, 1] }
const ROUGH = { glass: 0.2 }
const ORDER = ['body', 'tail', 'wing', 'engine', 'glass']

function writeGlb(file, B, name) {
  // Normalise: scale so fuselage length (P.L) = 1, centre on the bounding box.
  const all = ORDER.flatMap((n) => B.g[n]?.P ?? [])
  const mn = [0, 1, 2].map((k) => Math.min(...all.map((p) => p[k]))), mx = [0, 1, 2].map((k) => Math.max(...all.map((p) => p[k])))
  const ctr = mn.map((v, k) => (v + mx[k]) / 2)
  const scale = 1 / B.L
  const chunks = [], views = [], accessors = [], prims = [], materials = []
  let len = 0
  const push = (buf, target) => {
    const pad = (4 - (len % 4)) % 4
    if (pad) { chunks.push(Buffer.alloc(pad)); len += pad }
    views.push({ buffer: 0, byteOffset: len, byteLength: buf.length, ...(target ? { target } : {}) })
    chunks.push(buf); len += buf.length
    return views.length - 1
  }
  let maxR = 0, minY = Infinity, maxY = -Infinity
  for (const n of ORDER) {
    const g = B.g[n]
    if (!g || !g.I.length) continue
    const pos = new Float32Array(g.P.length * 3), nor = new Float32Array(g.P.length * 3)
    g.P.forEach((p, i) => {
      const q = [(p[0] - ctr[0]) * scale, (p[1] - ctr[1]) * scale, (p[2] - ctr[2]) * scale]
      pos.set(q, i * 3)
      const l = Math.hypot(...g.N[i]) || 1
      nor.set(mul(g.N[i], 1 / l), i * 3)
      maxR = Math.max(maxR, Math.hypot(q[0], q[2])); minY = Math.min(minY, q[1]); maxY = Math.max(maxY, q[1])
    })
    const big = g.P.length > 65535
    const idx = big ? new Uint32Array(g.I) : new Uint16Array(g.I)
    const pmn = [0, 1, 2].map((k) => Math.min(...Array.from({ length: g.P.length }, (_, i) => pos[i * 3 + k])))
    const pmx = [0, 1, 2].map((k) => Math.max(...Array.from({ length: g.P.length }, (_, i) => pos[i * 3 + k])))
    const a0 = accessors.push({ bufferView: push(Buffer.from(pos.buffer), 34962), componentType: 5126, count: g.P.length, type: 'VEC3', min: pmn, max: pmx }) - 1
    const a1 = accessors.push({ bufferView: push(Buffer.from(nor.buffer), 34962), componentType: 5126, count: g.P.length, type: 'VEC3' }) - 1
    const a2 = accessors.push({ bufferView: push(Buffer.from(idx.buffer), 34963), componentType: big ? 5125 : 5123, count: g.I.length, type: 'SCALAR' }) - 1
    materials.push({ name: n, pbrMetallicRoughness: { baseColorFactor: COLORS[n], metallicFactor: 0, roughnessFactor: ROUGH[n] ?? 0.45 }, doubleSided: false })
    prims.push({ attributes: { POSITION: a0, NORMAL: a1 }, indices: a2, material: materials.length - 1, mode: 4 })
  }
  const bin = Buffer.concat(chunks)
  const binPad = Buffer.alloc((4 - (bin.length % 4)) % 4)
  const json = {
    asset: { version: '2.0', generator: 'sfo-airspace tools/models/gen-types.mjs' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name }],
    meshes: [{ name, primitives: prims }], materials,
    buffers: [{ byteLength: bin.length + binPad.length }], bufferViews: views, accessors,
  }
  let js = Buffer.from(JSON.stringify(json))
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)])
  const total = 12 + 8 + js.length + 8 + bin.length + binPad.length
  const h = Buffer.alloc(12); h.writeUInt32LE(0x46546c67, 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(total, 8)
  const c0 = Buffer.alloc(8); c0.writeUInt32LE(js.length, 0); c0.writeUInt32LE(0x4e4f534a, 4)
  const c1 = Buffer.alloc(8); c1.writeUInt32LE(bin.length + binPad.length, 0); c1.writeUInt32LE(0x004e4942, 4)
  fs.writeFileSync(file, Buffer.concat([h, c0, js, c1, bin, binPad]))
  return { bytes: total, materials: materials.map((m) => m.name), footprintR: maxR, halfHeight: (maxY - minY) / 2 }
}

const outDir = process.argv[2] || '.'
fs.mkdirSync(outDir, { recursive: true })
const manifest = {}
for (const [name, P] of Object.entries(FAMILIES)) {
  const B = build(P)
  B.L = P.L
  const r = writeGlb(path.join(outDir, `${name}.glb`), B, name)
  const span = P.rotor ? P.rotor.r * 2 : P.wing.span
  manifest[name] = { refLengthM: P.L, spanRatio: +(span / P.L).toFixed(3), footprintR: +r.footprintR.toFixed(3), halfHeight: +r.halfHeight.toFixed(3) }
  console.log(name.padEnd(10), `${(r.bytes / 1024).toFixed(0)} KB`, r.materials.join(','))
}
fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
