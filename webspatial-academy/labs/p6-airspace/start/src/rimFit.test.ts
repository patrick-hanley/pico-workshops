import { test } from 'node:test'
import assert from 'node:assert/strict'
import { edgeMap, ellipseToView, estimatedBottom, fitRim, fitRimNear, scoreEllipse, toGray, type Ellipse } from './rimFit.ts'

// A synthetic photo of a mug: grey table, white body, white rim with dark coffee inside, a handle on the
// right, plus noise. Returns the image, the true rim, and the box a detector would give (handle included).
export function mug(opts: { w?: number; h?: number; cx: number; cy: number; a: number; ratio: number; handle?: boolean; seed?: number }) {
  const { w = 320, h = 240, cx, cy, a, ratio, handle = true } = opts
  const b = a * ratio
  let seed = opts.seed ?? 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const img = new Float32Array(w * h)
  const bodyH = 1.5 * a * Math.sqrt(1 - ratio * ratio) + b
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0.32 + (rnd() - 0.5) * 0.06 // table
    const ex = (x - cx) / a, ey = (y - cy) / b
    const inBody = Math.abs(x - cx) <= a && y >= cy && y <= cy + bodyH
    const bottomCap = ((x - cx) / a) ** 2 + ((y - cy - bodyH) / b) ** 2 <= 1
    if (handle) {
      const hx = (x - (cx + a * 1.12)) / (a * 0.32), hy = (y - (cy + bodyH * 0.45)) / (bodyH * 0.3)
      const r = Math.hypot(hx, hy)
      if (r <= 1 && r >= 0.55) v = 0.82
    }
    if (inBody || bottomCap) v = 0.85 - 0.15 * ((x - cx) / a) // shaded wall
    if (ex * ex + ey * ey <= 1) v = 0.88 // rim
    const ix = (x - cx) / (a * 0.92), iy = (y - cy - b * 0.06) / (b * 0.9)
    if (ix * ix + iy * iy <= 1) v = 0.18 // coffee
    img[y * w + x] = v + (rnd() - 0.5) * 0.05
  }
  const truth: Ellipse = { cx, cy, a, b, roll: 0 }
  const box = { x0: cx - a - 2, y0: cy - b - 2, x1: cx + a + (handle ? a * 0.45 : 2), y1: cy + bodyH + b + 2 }
  return { img, w, h, truth, box }
}

const close = (got: number, want: number, tol: number, what: string) =>
  assert.ok(Math.abs(got - want) <= tol, `${what}: got ${got.toFixed(1)}, want ${want.toFixed(1)} +- ${tol.toFixed(1)}`)

for (const c of [
  { name: 'mug seen from 30 degrees', cx: 140, cy: 80, a: 50, ratio: 0.5 },
  { name: 'low camera, flat rim', cx: 160, cy: 70, a: 60, ratio: 0.22 },
  { name: 'from above, nearly round', cx: 150, cy: 100, a: 55, ratio: 0.9, tol: 0.13 }, // little side shows; the fit can take the inner edge
  { name: 'smaller cup near the edge', cx: 60, cy: 60, a: 36, ratio: 0.45 },
]) {
  test(`fitRim finds the rim: ${c.name}`, () => {
    const m = mug(c)
    const fit = fitRim(edgeMap(m.img, m.w, m.h), m.box)
    assert.ok(fit, 'found something')
    const e = fit.ellipse
    // Within 10 % of the opening's radius (the rim is a ring; the fit may take its inner edge).
    const tol = Math.max(2, m.truth.a * ((c as { tol?: number }).tol ?? 0.1))
    close(e.cx, m.truth.cx, tol, 'centre x')
    close(e.cy, m.truth.cy, tol, 'centre y')
    close(e.a, m.truth.a, tol, 'half width')
    close(e.b, m.truth.b, tol, 'half height')
  })
}

test('the true rim scores higher than the coffee surface or a shifted ellipse', () => {
  const m = mug({ cx: 150, cy: 90, a: 50, ratio: 0.5 })
  const em = edgeMap(m.img, m.w, m.h)
  const rim = scoreEllipse(em, m.truth)
  assert.ok(rim > scoreEllipse(em, { ...m.truth, cy: m.truth.cy + 25 }))
  assert.ok(rim > scoreEllipse(em, { ...m.truth, a: m.truth.a * 0.7, b: m.truth.b * 0.7 }))
})

test('fitRimNear finds the cup from a click on its body, without a box', () => {
  const m = mug({ cx: 150, cy: 90, a: 45, ratio: 0.45 })
  const fit = fitRimNear(edgeMap(m.img, m.w, m.h), 150, 130)
  assert.ok(fit, 'found something')
  close(fit.ellipse.cx, 150, 45 * 0.12, 'centre x')
  close(fit.ellipse.a, 45, 45 * 0.15, 'half width')
})

test('toGray weights RGB like the eye', () => {
  const g = toGray(new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]), 3, 1)
  assert.ok(g[1] > g[0] && g[0] > g[2])
})

test('ellipseToView and estimatedBottom', () => {
  const v = ellipseToView({ cx: 10, cy: 20, a: 40, b: 20, roll: 0.1 })
  close((v.elev * 180) / Math.PI, 30, 0.01, 'elevation')
  assert.equal(v.roll, 0.1)
  assert.ok(estimatedBottom({ cx: 0, cy: 0, a: 40, b: 20, roll: 0 }) > 60)
  assert.ok(estimatedBottom({ cx: 0, cy: 0, a: 40, b: 39, roll: 0 }) < 60, 'from above, little body shows')
})
