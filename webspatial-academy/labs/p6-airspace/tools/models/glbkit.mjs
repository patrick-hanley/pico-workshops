// Tiny dependency-free GLB reader/writer + OBJ reader, for inspecting and normalising aircraft models.
import fs from 'node:fs'

const CT = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }

export function readGlb(path) {
  const b = fs.readFileSync(path)
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error('not glb')
  let off = 12, json, bin
  while (off < b.length) {
    const len = b.readUInt32LE(off), type = b.readUInt32LE(off + 4)
    const chunk = b.subarray(off + 8, off + 8 + len)
    if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8'))
    else if (type === 0x004e4942) bin = chunk
    off += 8 + len
  }
  return { json, bin, bytes: b.length }
}

function accessorData(g, i) {
  const a = g.json.accessors[i], bv = g.json.bufferViews[a.bufferView]
  const T = CT[a.componentType], n = NC[a.type]
  const stride = bv.byteStride || T.BYTES_PER_ELEMENT * n
  const base = (bv.byteOffset || 0) + (a.byteOffset || 0)
  const out = new Float64Array(a.count * n)
  const dv = new DataView(g.bin.buffer, g.bin.byteOffset)
  const get = { 5126: 'getFloat32', 5125: 'getUint32', 5123: 'getUint16', 5121: 'getUint8', 5122: 'getInt16', 5120: 'getInt8' }[a.componentType]
  for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = dv[get](base + k * stride + c * T.BYTES_PER_ELEMENT, true)
  return out
}

function mat4mul(a, b) { const o = new Array(16).fill(0); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k]; return o }
function nodeMatrix(n) {
  if (n.matrix) return n.matrix
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1], [tx, ty, tz] = n.translation || [0, 0, 0]
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1]
}

// Summary: triangles (index accessors /3, or POSITION count /3 if non-indexed), world-space bounds.
export function inspectGlb(path) {
  const g = readGlb(path), j = g.json
  let tris = 0
  for (const m of j.meshes || []) for (const p of m.primitives) {
    if ((p.mode ?? 4) !== 4) continue
    tris += (p.indices !== undefined ? j.accessors[p.indices].count : j.accessors[p.attributes.POSITION].count) / 3
  }
  // world bounds by walking the scene graph
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  const walk = (ni, parent) => {
    const n = j.nodes[ni], M = mat4mul(parent, nodeMatrix(n))
    if (n.mesh !== undefined) for (const p of j.meshes[n.mesh].primitives) {
      const pos = accessorData(g, p.attributes.POSITION)
      for (let k = 0; k < pos.length; k += 3) {
        const v = [0, 1, 2].map((r) => M[r] * pos[k] + M[4 + r] * pos[k + 1] + M[8 + r] * pos[k + 2] + M[12 + r])
        for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], v[c]); max[c] = Math.max(max[c], v[c]) }
      }
    }
    for (const c of n.children || []) walk(c, M)
  }
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  for (const r of j.scenes[j.scene ?? 0].nodes) walk(r, I)
  return {
    bytes: g.bytes, tris, meshes: (j.meshes || []).length, primitives: (j.meshes || []).reduce((s, m) => s + m.primitives.length, 0),
    materials: (j.materials || []).length, textures: (j.textures || []).length, images: (j.images || []).length,
    extensionsUsed: j.extensionsUsed || [], animations: (j.animations || []).length,
    min: min.map((v) => +v.toFixed(3)), max: max.map((v) => +v.toFixed(3)), size: max.map((v, i) => +(v - min[i]).toFixed(3)),
    generator: j.asset?.generator,
  }
}

export function readObj(path) {
  const v = [], tris = []
  for (const line of fs.readFileSync(path, 'utf8').split(/\r?\n/)) {
    const t = line.trim().split(/\s+/)
    if (t[0] === 'v') v.push([+t[1], +t[2], +t[3]])
    else if (t[0] === 'f') {
      const idx = t.slice(1).map((s) => { const i = parseInt(s.split('/')[0], 10); return i < 0 ? v.length + i : i - 1 })
      for (let k = 1; k + 1 < idx.length; k++) tris.push([idx[0], idx[k], idx[k + 1]])
    }
  }
  return { v, tris }
}

// Flat-shaded, untextured single-mesh GLB (one material) from vertex/triangle arrays.
export function writeGlb(path, verts, tris, { color = [0.8, 0.8, 0.8, 1], name = 'mesh', generator = 'sfo-airspace glbkit' } = {}) {
  const P = [], N = [], I = []
  for (const [a, b, c] of tris) {
    const A = verts[a], B = verts[b], C = verts[c]
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]]
    let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    const l = Math.hypot(...n); if (l < 1e-12) continue
    n = n.map((x) => x / l)
    for (const p of [A, B, C]) { I.push(P.length / 3); P.push(...p); N.push(...n) }
  }
  const pos = new Float32Array(P), nor = new Float32Array(N)
  const idx = P.length / 3 > 65535 ? new Uint32Array(I) : new Uint16Array(I)
  const pad4 = (n) => (n + 3) & ~3
  const idxBytes = pad4(idx.byteLength)
  const bin = Buffer.alloc(pos.byteLength + nor.byteLength + idxBytes)
  Buffer.from(pos.buffer).copy(bin, 0); Buffer.from(nor.buffer).copy(bin, pos.byteLength); Buffer.from(idx.buffer).copy(bin, pos.byteLength + nor.byteLength)
  const min = [0, 1, 2].map((c) => Math.min(...P.filter((_, i) => i % 3 === c)))
  const max = [0, 1, 2].map((c) => Math.max(...P.filter((_, i) => i % 3 === c)))
  const json = {
    asset: { version: '2.0', generator },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name }],
    meshes: [{ name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0, mode: 4 }] }],
    materials: [{ name: 'body', pbrMetallicRoughness: { baseColorFactor: color, metallicFactor: 0, roughnessFactor: 0.8 } }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength, target: 34962 },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: nor.byteLength, target: 34962 },
      { buffer: 0, byteOffset: pos.byteLength + nor.byteLength, byteLength: idx.byteLength, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: P.length / 3, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5126, count: N.length / 3, type: 'VEC3' },
      { bufferView: 2, componentType: idx instanceof Uint32Array ? 5125 : 5123, count: I.length, type: 'SCALAR' },
    ],
  }
  let js = Buffer.from(JSON.stringify(json), 'utf8')
  js = Buffer.concat([js, Buffer.alloc(pad4(js.length) - js.length, 0x20)])
  const total = 12 + 8 + js.length + 8 + bin.length
  const h = Buffer.alloc(12); h.writeUInt32LE(0x46546c67, 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(total, 8)
  const c0 = Buffer.alloc(8); c0.writeUInt32LE(js.length, 0); c0.writeUInt32LE(0x4e4f534a, 4)
  const c1 = Buffer.alloc(8); c1.writeUInt32LE(bin.length, 0); c1.writeUInt32LE(0x004e4942, 4)
  fs.writeFileSync(path, Buffer.concat([h, c0, js, c1, bin]))
  return { bytes: total, tris: I.length / 3, min, max }
}

export function bounds(verts) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (const p of verts) for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], p[c]); max[c] = Math.max(max[c], p[c]) }
  return { min: min.map((v) => +v.toFixed(3)), max: max.map((v) => +v.toFixed(3)), size: max.map((v, i) => +(v - min[i]).toFixed(3)) }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const f of process.argv.slice(2)) {
    if (f.endsWith('.glb')) console.log(f, JSON.stringify(inspectGlb(f)))
    else if (f.endsWith('.obj')) { const o = readObj(f); console.log(f, JSON.stringify({ bytes: fs.statSync(f).size, verts: o.v.length, tris: o.tris.length, ...bounds(o.v) })) }
  }
}
