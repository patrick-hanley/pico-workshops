// Finds the opening (rim) of a cup in a photo, so nobody has to click it. Pure: works on a greyscale
// pixel array, no DOM. Unit-tested in rimFit.test.ts.
//
// Seen in a photo, the circular rim is an ellipse. Given a box around the cup (from the object detector,
// or grown around a click), we search the ellipses that could be its rim and keep the one whose outline
// runs along the strongest edges in the image:
//   - the ellipse's top touches the top of the box (the rim is the top of a cup),
//   - the cup's sides continue straight down from its left and right ends (see sideSupport),
//   - it is 56-100 % as wide as the box (a handle makes the box wider than the opening),
//   - it stays inside the box, and is flatter the lower the camera (b/a = sin(elevation)).
// Score: mean edge strength across the ellipse outline (gradient along the outline's normal), soft-capped so
// a few very strong edges cannot outvote a weak but complete outline, times how much of the outline has
// any edge at all. Coarse grid first, then a local refinement that also allows a small roll.
import { type CupView } from './photoCal.ts'

export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface Ellipse { cx: number; cy: number; a: number; b: number; roll: number }
export interface EdgeMap { w: number; h: number; gx: Float32Array; gy: Float32Array; cap: number }
export interface RimFit { ellipse: Ellipse; score: number }

// RGBA bytes (canvas ImageData) -> luminance 0..1.
export function toGray(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Float32Array {
  const g = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) g[i] = (0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]) / 255
  return g
}

// 3x3 box blur, then Sobel. `cap` is the 98th percentile of edge magnitude (the "strong edge" level).
export function edgeMap(gray: Float32Array, w: number, h: number): EdgeMap {
  const at = (src: Float32Array, x: number, y: number) => src[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]
  const blur = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += at(gray, x + dx, y + dy)
    blur[y * w + x] = s / 9
  }
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h)
  const mags: number[] = []
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (dx: number, dy: number) => at(blur, x + dx, y + dy)
    const X = (p(1, -1) + 2 * p(1, 0) + p(1, 1)) - (p(-1, -1) + 2 * p(-1, 0) + p(-1, 1))
    const Y = (p(-1, 1) + 2 * p(0, 1) + p(1, 1)) - (p(-1, -1) + 2 * p(0, -1) + p(1, -1))
    gx[y * w + x] = X
    gy[y * w + x] = Y
    if ((x + y) % 3 === 0) mags.push(Math.hypot(X, Y))
  }
  mags.sort((a, b) => a - b)
  const cap = Math.max(mags[Math.floor(mags.length * 0.98)] ?? 0, 0.05)
  return { w, h, gx, gy, cap }
}

const SAMPLES = 96
const COS = Array.from({ length: SAMPLES }, (_, i) => Math.cos((i / SAMPLES) * Math.PI * 2))
const SIN = Array.from({ length: SAMPLES }, (_, i) => Math.sin((i / SAMPLES) * Math.PI * 2))

// 0..1: how well the ellipse's outline sits on edges.
// `stride` > 1 samples fewer points (faster, for the coarse search).
export function scoreEllipse(m: EdgeMap, e: Ellipse, stride = 1): number {
  const cr = Math.cos(e.roll), sr = Math.sin(e.roll)
  let sum = 0, hit = 0, n = 0
  for (let i = 0; i < SAMPLES; i += stride) {
    const ux = e.a * COS[i], uy = e.b * SIN[i]
    const px = e.cx + ux * cr - uy * sr
    const py = e.cy + ux * sr + uy * cr
    // outward normal of the ellipse at this point
    let nx0 = COS[i] / e.a, ny0 = SIN[i] / e.b
    const nl = Math.hypot(nx0, ny0) || 1
    nx0 /= nl; ny0 /= nl
    const nx = nx0 * cr - ny0 * sr, ny = nx0 * sr + ny0 * cr
    let best = 0
    for (const d of [-1, 0, 1]) { // tolerate a pixel of error: take the best edge within +-1 px
      const x = Math.round(px + nx * d), y = Math.round(py + ny * d)
      if (x < 1 || y < 1 || x >= m.w - 1 || y >= m.h - 1) continue
      const k = y * m.w + x
      best = Math.max(best, Math.abs(m.gx[k] * nx + m.gy[k] * ny))
    }
    const s = 1 - Math.exp(-best / m.cap) // soft cap: strong edges count more, but never outvote coverage
    sum += s
    if (best > 0.3 * m.cap) hit++
    n++
  }
  return n ? (sum / n) * (0.4 + 0.6 * (hit / n)) : 0
}

// 0..1: whether the cup's sides continue straight down from the ellipse's left and right ends. True for
// the rim (it is as wide as the cup), false for the coffee surface inside it, whose ends sit on the
// inside wall. Measured as vertical edges in a short strip below each end.
export function sideSupport(m: EdgeMap, e: Ellipse): number {
  const elev = Math.asin(Math.min(1, e.b / e.a))
  const len = Math.max(4, 0.6 * e.a * Math.cos(elev))
  let total = 0
  for (const side of [-1, 1]) {
    let sum = 0, n = 0
    for (let t = 0.15; t <= 1; t += 0.1) {
      const y = Math.round(e.cy + Math.sin(e.roll) * side * e.a + t * len)
      const x0 = e.cx + Math.cos(e.roll) * side * e.a
      let best = 0
      for (const d of [-1.5, -0.5, 0.5, 1.5]) { // cups taper: allow a little slack sideways
        const x = Math.round(x0 + d)
        if (x < 1 || y < 1 || x >= m.w - 1 || y >= m.h - 1) continue
        best = Math.max(best, Math.abs(m.gx[y * m.w + x]))
      }
      sum += 1 - Math.exp(-best / m.cap)
      n++
    }
    total += n ? sum / n : 0
  }
  return total / 2
}

const lin = (lo: number, hi: number, steps: number) => Array.from({ length: steps }, (_, i) => lo + ((hi - lo) * i) / Math.max(1, steps - 1))

// Best rim ellipse for a cup inside `box` (pixels of the edge map), or null if nothing fits.
// Works best when the box is 100-250 px wide: cupDetect.ts resamples each cup's crop to about that.
// `coarse` searches a thinner grid (used when many boxes are tried, see fitRimNear).
export function fitRim(m: EdgeMap, box: Box, coarse = false): RimFit | null {
  const bw = box.x1 - box.x0, bh = box.y1 - box.y0
  if (bw < 8 || bh < 6) return null
  let best: RimFit | null = null
  const valid = (e: Ellipse) => e.a >= 3 && e.b >= Math.max(1.5, e.a * 0.1) && e.b <= e.a * 1.02 // flatter than that is just a line
  // The outline score, boosted when the cup's sides continue below the ellipse's ends (the rim, not the
  // coffee inside it; this matters less looking down from above, where little of the side shows), and
  // near-ties going to the wider ellipse.
  const score = (e: Ellipse, stride: number) => {
    const sideWeight = 0.5 * Math.sqrt(Math.max(0, 1 - (e.b / e.a) ** 2))
    return scoreEllipse(m, e, stride) * (1 - sideWeight + sideWeight * 2 * sideSupport(m, e)) * (1 + 0.05 * (e.a / (bw / 2)))
  }
  const n = coarse ? 0.6 : 1
  const grid: { e: Ellipse; s: number }[] = []
  for (const a of lin(0.28 * bw, 0.52 * bw, Math.round(14 * n))) {
    for (const r of lin(0.12, 1, Math.round(15 * n))) {
      const b = a * r
      if (2 * b > bh * 1.02) continue
      for (const top of lin(box.y0 - 0.04 * bh, box.y0 + 0.1 * bh, Math.round(8 * n))) {
        const cy = top + b
        for (const cx of lin(box.x0 + a * 0.92, box.x1 - a * 0.92, Math.round(11 * n))) {
          const e = { cx, cy, a, b, roll: 0 }
          if (valid(e)) grid.push({ e, s: score(e, 3) })
        }
      }
    }
  }
  if (!grid.length) return null
  // Re-score the best few coarse candidates properly, then refine the winner.
  grid.sort((x, y) => y.s - x.s)
  for (const g of grid.slice(0, 12)) {
    const s = score(g.e, 1)
    if (!best || s > best.score) best = { ellipse: g.e, score: s }
  }
  const consider = (e: Ellipse) => {
    if (!valid(e)) return
    const s = score(e, 1)
    if (s > best!.score) best = { ellipse: e, score: s }
  }
  // Local refinement: shrink the step on each parameter until nothing improves.
  let steps = { cx: bw * 0.03, cy: bh * 0.03, a: bw * 0.02, b: bw * 0.02, roll: 0.04 }
  for (let round = 0; round < 6; round++) {
    let improved = true
    while (improved) {
      improved = false
      for (const k of ['cx', 'cy', 'a', 'b', 'roll'] as const) {
        for (const dir of [-1, 1]) {
          const e: Ellipse = { ...best!.ellipse, [k]: best!.ellipse[k] + dir * steps[k] }
          if (Math.abs(e.roll) > 0.25) continue
          const before = best!.score
          consider(e)
          if (best!.score > before) improved = true
        }
      }
    }
    steps = { cx: steps.cx / 2, cy: steps.cy / 2, a: steps.a / 2, b: steps.b / 2, roll: steps.roll / 2 }
  }
  return best
}

// No box (the detector missed this cup): the user clicked somewhere on it. Try boxes of several sizes
// around the click and keep the best rim. The click may be anywhere on the cup, so boxes are placed
// with the click near their centre or upper part.
export function fitRimNear(m: EdgeMap, x: number, y: number): (RimFit & { box: Box }) | null {
  let best: (RimFit & { box: Box }) | null = null
  const dim = Math.min(m.w, m.h)
  for (const frac of [0.1, 0.15, 0.22, 0.32, 0.45, 0.6]) {
    const w = dim * frac, h = w * 1.05
    for (const fy of [0.2, 0.45]) {
      const box = { x0: x - w / 2, y0: y - h * fy, x1: x + w / 2, y1: y + h * (1 - fy) }
      const fit = fitRim(m, box, true)
      if (!fit) continue
      const e = fit.ellipse
      const inside = Math.hypot((x - e.cx) / e.a, (y - e.cy) / Math.max(e.b, e.a * 0.5)) < 2.2 // the click must be on this cup
      if (inside && (!best || fit.score > best.score)) best = { ...fit, box }
    }
  }
  return best
}

const MIN_ELEV = (8 * Math.PI) / 180
const MAX_ELEV = (88 * Math.PI) / 180

// The camera seen from this rim: same shape photoCal.cupView returns for three clicks.
export function ellipseToView(e: Ellipse): CupView {
  const elev = Math.min(MAX_ELEV, Math.max(MIN_ELEV, Math.asin(Math.min(1, e.b / e.a))))
  return { cx: e.cx, cy: e.cy, a: e.a, b: e.a * Math.sin(elev), roll: e.roll, elev }
}

// Where the bottom of the cup is likely to be (for the airport label), when the detector gave no box:
// a cup is roughly as tall as its opening is wide, and its body shows less the more we look down on it.
export function estimatedBottom(e: Ellipse): number {
  const elev = Math.asin(Math.min(1, e.b / e.a))
  return e.cy + e.b + 1.7 * e.a * Math.cos(elev)
}
