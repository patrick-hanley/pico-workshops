// Pure-JS orthographic rasteriser: renders top (looking down -Y), side (looking along -X) and
// front (looking along +Z... i.e. from -Z toward +Z) views of a GLB/OBJ into one PNG strip.
// Usage: node render.mjs model.(glb|obj) out.png
import fs from 'node:fs'
import zlib from 'node:zlib'
import { readGlb, readObj } from './glbkit.mjs'

function trisFromGlb(path) {
  const g = readGlb(path), j = g.json, out = []
  const dv = new DataView(g.bin.buffer, g.bin.byteOffset)
  const acc = (i) => {
    const a = j.accessors[i], bv = j.bufferViews[a.bufferView], n = { SCALAR: 1, VEC3: 3 }[a.type]
    const sz = { 5126: 4, 5125: 4, 5123: 2, 5121: 1 }[a.componentType], get = { 5126: 'getFloat32', 5125: 'getUint32', 5123: 'getUint16', 5121: 'getUint8' }[a.componentType]
    const stride = bv.byteStride || sz * n, base = (bv.byteOffset || 0) + (a.byteOffset || 0), r = []
    for (let k = 0; k < a.count; k++) { const e = []; for (let c = 0; c < n; c++) e.push(dv[get](base + k * stride + c * sz, true)); r.push(n === 1 ? e[0] : e) }
    return r
  }
  const mul = (a, b) => { const o = new Array(16).fill(0); for (let i = 0; i < 4; i++) for (let jj = 0; jj < 4; jj++) for (let k = 0; k < 4; k++) o[jj * 4 + i] += a[k * 4 + i] * b[jj * 4 + k]; return o }
  const nm = (n) => { if (n.matrix) return n.matrix; const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1], [tx, ty, tz] = n.translation || [0, 0, 0]
    return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0, 2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0, 2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1] }
  const walk = (ni, P) => {
    const n = j.nodes[ni], M = mul(P, nm(n))
    if (n.mesh !== undefined) for (const p of j.meshes[n.mesh].primitives) {
      const pos = acc(p.attributes.POSITION).map((v) => [0, 1, 2].map((r) => M[r] * v[0] + M[4 + r] * v[1] + M[8 + r] * v[2] + M[12 + r]))
      const idx = p.indices !== undefined ? acc(p.indices) : pos.map((_, i) => i)
      for (let k = 0; k < idx.length; k += 3) out.push([pos[idx[k]], pos[idx[k + 1]], pos[idx[k + 2]]])
    }
    for (const c of n.children || []) walk(c, M)
  }
  for (const r of j.scenes[j.scene ?? 0].nodes) walk(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  return out
}

function png(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3) }
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0 }
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]) }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const [, , file, outFile] = process.argv
const tris = file.endsWith('.glb') ? trisFromGlb(file) : (() => { const o = readObj(file); return o.tris.map((t) => t.map((i) => o.v[i])) })()
const all = tris.flat(), min = [0, 1, 2].map((c) => Math.min(...all.map((p) => p[c]))), max = [0, 1, 2].map((c) => Math.max(...all.map((p) => p[c])))
const ext = Math.max(...max.map((v, i) => v - min[i])), ctr = max.map((v, i) => (v + min[i]) / 2)
const S = 300, W = S * 3 + 20, H = S
const img = Buffer.alloc(W * H * 3, 24)
// views: [u axis, u sign, v axis (up), v sign, depth axis, depth sign (toward viewer = larger)]
// top: looking down from +Y; screen right = +X, screen up = -Z (so a -Z nose points up the image)
// side: looking from +X; screen right = -Z (nose -Z at right), up = +Y
// front: looking from -Z (nose toward viewer); screen right = -X... keep +X right, up = +Y
const views = [
  { u: [0, 1], v: [2, -1], d: [1, 1] },
  { u: [2, -1], v: [1, 1], d: [0, 1] },
  { u: [0, 1], v: [1, 1], d: [2, -1] },
]
const L = [0.3, 0.8, -0.5]; const ll = Math.hypot(...L)
views.forEach((vw, vi) => {
  const zb = new Float64Array(S * S).fill(-Infinity), ox = vi * (S + 10)
  const proj = (p) => [((p[vw.u[0]] - ctr[vw.u[0]]) * vw.u[1] / ext * 0.9 + 0.5) * S, (0.5 - (p[vw.v[0]] - ctr[vw.v[0]]) * vw.v[1] / ext * 0.9) * S, (p[vw.d[0]] - ctr[vw.d[0]]) * vw.d[1]]
  for (const t of tris) {
    const u = [0, 1, 2].map((c) => t[1][c] - t[0][c]), w = [0, 1, 2].map((c) => t[2][c] - t[0][c])
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], nl = Math.hypot(...n) || 1
    const shade = 0.35 + 0.65 * Math.abs((n[0] * L[0] + n[1] * L[1] + n[2] * L[2]) / nl / ll)
    const [a, b, c] = t.map(proj)
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(S - 1, Math.ceil(Math.max(a[0], b[0], c[0])))
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(S - 1, Math.ceil(Math.max(a[1], b[1], c[1])))
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); if (Math.abs(area) < 1e-9) continue
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5
      const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area, w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area, w2 = 1 - w0 - w1
      if (w0 < 0 || w1 < 0 || w2 < 0) continue
      const z = w0 * a[2] + w1 * b[2] + w2 * c[2]
      if (z <= zb[y * S + x]) continue
      zb[y * S + x] = z
      const o = (y * W + ox + x) * 3, g = Math.round(255 * shade)
      img[o] = g; img[o + 1] = Math.round(g * 0.85); img[o + 2] = Math.round(g * 0.6)
    }
  }
})
fs.writeFileSync(outFile, png(W, H, img))
console.log(outFile, 'tris', tris.length, 'views: top (-Z up) | side (-Z right) | front (from -Z)')
