// Builds the two photoreal GLBs for the "Home" scene from CC0 Poly Haven sources:
//   teacup.glb  cup + saucer (scan: Poly Haven "Tea Set 01", CC0) + a glossy coffee surface we add
//   table.glb   round wooden tabletop (texture: Poly Haven "Wood Table 001", CC0), 0.4 m across
//
// usage: node build-teacup.mjs <dir with tea_set_01_1k.gltf + .bin + textures/> <dir with wood_table_001_*_1k.jpg> <out dir>
// Both outputs are authored in real metres, Y up, origin at the centre of the base.
import fs from 'node:fs'
import path from 'node:path'

const [, , teaDir, woodDir, outDir] = process.argv
if (!teaDir || !woodDir || !outDir) throw new Error('usage: build-teacup.mjs <teaDir> <woodDir> <outDir>')

const CUP_NODE = 'tea_set_01_cup_small_01'
const SAUCER_NODE = 'tea_set_01_saucer_circular_04'
const COFFEE_Y = 0.0555 // surface height inside the cup (m), checked against the inner wall below
const TABLE_R = 0.2
const TABLE_T = 0.012

const COMP = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }

// ---------- source scan ----------
const src = JSON.parse(fs.readFileSync(path.join(teaDir, 'tea_set_01_1k.gltf'), 'utf8'))
const srcBin = fs.readFileSync(path.join(teaDir, 'tea_set_01.bin'))
const jpg = (p) => fs.readFileSync(p)

function accessorBytes(i) {
  const a = src.accessors[i], bv = src.bufferViews[a.bufferView]
  const n = COMP[a.componentType] * NCOMP[a.type]
  const stride = bv.byteStride || n
  const base = (bv.byteOffset || 0) + (a.byteOffset || 0)
  const out = Buffer.alloc(a.count * n)
  for (let k = 0; k < a.count; k++) srcBin.copy(out, k * n, base + k * stride, base + k * stride + n)
  return { a, bytes: out }
}

// ---------- tiny GLB assembler ----------
class Builder {
  constructor() { this.chunks = []; this.len = 0; this.bufferViews = []; this.accessors = [] }
  view(bytes, target) {
    const pad = (4 - (this.len % 4)) % 4
    if (pad) { this.chunks.push(Buffer.alloc(pad)); this.len += pad }
    const bv = { buffer: 0, byteOffset: this.len, byteLength: bytes.length }
    if (target) bv.target = target
    this.chunks.push(bytes); this.len += bytes.length
    this.bufferViews.push(bv)
    return this.bufferViews.length - 1
  }
  accessor(bytes, { componentType, type, count, min, max }, target) {
    const a = { bufferView: this.view(bytes, target), componentType, type, count }
    if (min) a.min = min
    if (max) a.max = max
    this.accessors.push(a)
    return this.accessors.length - 1
  }
  glb(json) {
    const bin = Buffer.concat(this.chunks)
    const binPad = Buffer.alloc((4 - (bin.length % 4)) % 4)
    json.buffers = [{ byteLength: bin.length + binPad.length }]
    json.bufferViews = this.bufferViews
    json.accessors = this.accessors
    let js = Buffer.from(JSON.stringify(json))
    js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)])
    const total = 12 + 8 + js.length + 8 + bin.length + binPad.length
    const h = Buffer.alloc(12); h.writeUInt32LE(0x46546c67, 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(total, 8)
    const c1 = Buffer.alloc(8); c1.writeUInt32LE(js.length, 0); c1.writeUInt32LE(0x4e4f534a, 4)
    const c2 = Buffer.alloc(8); c2.writeUInt32LE(bin.length + binPad.length, 0); c2.writeUInt32LE(0x004e4942, 4)
    return Buffer.concat([h, c1, js, c2, bin, binPad])
  }
}

const f32 = (arr) => Buffer.from(new Float32Array(arr).buffer)
const u16 = (arr) => Buffer.from(new Uint16Array(arr).buffer)

function extentsOf(positions) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i += 3) for (let c = 0; c < 3; c++) {
    min[c] = Math.min(min[c], positions[i + c]); max[c] = Math.max(max[c], positions[i + c])
  }
  return { min, max }
}

// ---------- teacup.glb ----------
function buildTeacup() {
  const b = new Builder()
  const json = { asset: { version: '2.0', generator: 'p6-airspace build-teacup.mjs' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], textures: [], images: [], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }] }

  const img = (file) => { json.images.push({ bufferView: b.view(jpg(file)), mimeType: 'image/jpeg' }); json.textures.push({ source: json.images.length - 1, sampler: 0 }); return json.textures.length - 1 }
  const tNor = img(path.join(teaDir, 'textures/tea_set_01_nor_gl_1k.jpg'))
  const tDif = img(path.join(teaDir, 'textures/tea_set_01_diff_1k.jpg'))
  const tArm = img(path.join(teaDir, 'textures/tea_set_01_arm_1k.jpg'))
  json.materials.push({ name: 'porcelain', doubleSided: true, normalTexture: { index: tNor }, pbrMetallicRoughness: { baseColorTexture: { index: tDif }, metallicRoughnessTexture: { index: tArm } } })
  json.materials.push({ name: 'coffee', pbrMetallicRoughness: { baseColorFactor: [0.085, 0.042, 0.018, 1], metallicFactor: 0, roughnessFactor: 0.07 } })

  let innerR = 0
  for (const nodeName of [SAUCER_NODE, CUP_NODE]) {
    const node = src.nodes.find((n) => n.name === nodeName)
    const prim = src.meshes[node.mesh].primitives[0]
    const out = { attributes: {}, material: 0, mode: 4 }
    for (const [sem, idx] of Object.entries(prim.attributes)) {
      const { a, bytes } = accessorBytes(idx)
      out.attributes[sem] = b.accessor(bytes, { componentType: a.componentType, type: a.type, count: a.count, min: a.min, max: a.max }, 34962)
      if (nodeName === CUP_NODE && sem === 'POSITION') {
        // inner wall radius at the coffee height: nearest vertices to the axis within a thin height band
        const p = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
        innerR = Infinity
        for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 1] - COFFEE_Y) < 0.003) innerR = Math.min(innerR, Math.hypot(p[i], p[i + 2]))
      }
    }
    const { a, bytes } = accessorBytes(prim.indices)
    out.indices = b.accessor(bytes, { componentType: a.componentType, type: 'SCALAR', count: a.count }, 34963)
    json.meshes.push({ name: nodeName, primitives: [out] })
    json.nodes.push({ name: nodeName, mesh: json.meshes.length - 1 }) // both sit at the origin: the scan puts the cup in the saucer well
  }
  console.log('inner wall radius at coffee height:', innerR.toFixed(4), 'm')

  // Coffee surface: a disc just inside the inner wall.
  const R = Math.max(innerR - 0.0008, 0.02), SEG = 64
  const pos = [0, COFFEE_Y, 0], nor = [0, 1, 0], uv = [0.5, 0.5], idx = []
  for (let i = 0; i < SEG; i++) {
    const t = (i / SEG) * Math.PI * 2
    pos.push(Math.cos(t) * R, COFFEE_Y, Math.sin(t) * R); nor.push(0, 1, 0); uv.push(0.5 + Math.cos(t) / 2, 0.5 + Math.sin(t) / 2)
    idx.push(0, 1 + ((i + 1) % SEG), 1 + i) // counter-clockwise seen from +y
  }
  const { min, max } = extentsOf(pos)
  json.meshes.push({
    name: 'coffee',
    primitives: [{
      attributes: {
        POSITION: b.accessor(f32(pos), { componentType: 5126, type: 'VEC3', count: pos.length / 3, min, max }, 34962),
        NORMAL: b.accessor(f32(nor), { componentType: 5126, type: 'VEC3', count: nor.length / 3 }, 34962),
        TEXCOORD_0: b.accessor(f32(uv), { componentType: 5126, type: 'VEC2', count: uv.length / 2 }, 34962),
      },
      indices: b.accessor(u16(idx), { componentType: 5123, type: 'SCALAR', count: idx.length }, 34963),
      material: 1,
      mode: 4,
    }],
  })
  json.nodes.push({ name: 'coffee', mesh: json.meshes.length - 1 })
  json.scenes[0].nodes = json.nodes.map((_, i) => i)
  return b.glb(json)
}

// ---------- table.glb ----------
function buildTable() {
  const b = new Builder()
  const json = { asset: { version: '2.0', generator: 'p6-airspace build-teacup.mjs' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'table', mesh: 0 }], meshes: [], materials: [], textures: [], images: [], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }] }
  const img = (file) => { json.images.push({ bufferView: b.view(jpg(file)), mimeType: 'image/jpeg' }); json.textures.push({ source: json.images.length - 1, sampler: 0 }); return json.textures.length - 1 }
  const tDif = img(path.join(woodDir, 'wood_table_001_diff_1k.jpg'))
  const tArm = img(path.join(woodDir, 'wood_table_001_arm_1k.jpg'))
  json.materials.push({ name: 'wood', pbrMetallicRoughness: { baseColorTexture: { index: tDif }, metallicRoughnessTexture: { index: tArm } } })

  // Top face at y = 0 (the table plane) facing up, plus a side wall. Planar UVs: one texture tile per 0.4 m.
  const SEG = 96, pos = [], nor = [], uv = [], idx = []
  const top = (x, z) => { pos.push(x, 0, z); nor.push(0, 1, 0); uv.push(x / 0.4 + 0.5, z / 0.4 + 0.5) }
  top(0, 0)
  for (let i = 0; i < SEG; i++) { const t = (i / SEG) * Math.PI * 2; top(Math.cos(t) * TABLE_R, Math.sin(t) * TABLE_R) }
  for (let i = 0; i < SEG; i++) idx.push(0, 1 + ((i + 1) % SEG), 1 + i)
  const base = pos.length / 3
  for (let i = 0; i <= SEG; i++) {
    const t = (i / SEG) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t)
    pos.push(c * TABLE_R, 0, s * TABLE_R, c * TABLE_R, -TABLE_T, s * TABLE_R)
    nor.push(c, 0, s, c, 0, s)
    uv.push(i / SEG * 4, 0, i / SEG * 4, 0.1)
  }
  for (let i = 0; i < SEG; i++) { const k = base + i * 2; idx.push(k, k + 3, k + 1, k, k + 2, k + 3) }
  const { min, max } = extentsOf(pos)
  json.meshes.push({
    name: 'table',
    primitives: [{
      attributes: {
        POSITION: b.accessor(f32(pos), { componentType: 5126, type: 'VEC3', count: pos.length / 3, min, max }, 34962),
        NORMAL: b.accessor(f32(nor), { componentType: 5126, type: 'VEC3', count: nor.length / 3 }, 34962),
        TEXCOORD_0: b.accessor(f32(uv), { componentType: 5126, type: 'VEC2', count: uv.length / 2 }, 34962),
      },
      indices: b.accessor(u16(idx), { componentType: 5123, type: 'SCALAR', count: idx.length }, 34963),
      material: 0,
      mode: 4,
    }],
  })
  return b.glb(json)
}

fs.mkdirSync(outDir, { recursive: true })
for (const [name, buf] of [['teacup.glb', buildTeacup()], ['table.glb', buildTable()]]) {
  fs.writeFileSync(path.join(outDir, name), buf)
  console.log(name, (buf.length / 1024).toFixed(0), 'KB')
}
