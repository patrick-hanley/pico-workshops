// Photo overlay: take any photo that contains a coffee cup, mark the cup's opening with three clicks,
// and replay the last 24 h of SFO traffic over it with the cup's opening as the airport.
// Same 3D aircraft models, geo mapping and replay data as the headset scene; the photo is the backdrop.
//
// Open http://localhost:5306/photo.html while `npm run dev` runs. URL options:
//   ?img=/photos/mine.jpg   load a photo from public/ instead of picking one
//   ?cal=x1,y1,x2,y2,x3,y3  skip marking: three rim points as fractions (0..1) of the photo
//   ?hours=24  ?size=1.2  ?spread=1  ?alt=6  ?speed=300
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { toDiorama, trackToYaw } from './geo.ts'
import { decodeFrame, flightsAt, frameIndexAt } from './replay.ts'
import { buildPlane, loadFamilies, planeLength } from './planeFactory.ts'
import type { TypeInfo } from './aircraftTypes.ts'
import { aircraftKind } from './aircraftKind.ts'
import { altBand } from './aircraft.ts'
import { CUP_OPENING_RADIUS_M, cupView, type CupView, type Pt } from './photoCal.ts'
import type { Flight, ReplayFrame } from './types.ts'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const params = new URLSearchParams(location.search)
const HOURS = Math.min(24, Math.max(1, Number(params.get('hours') ?? 24)))
const MAX_GAP_MS = 60_000
const TRAIL_MS = 300_000 // sim time of trail behind each aircraft
const TRAIL_STEP_MS = 10_000
const MAX_TRAIL = Math.ceil(TRAIL_MS / TRAIL_STEP_MS) + 2

const photo = $<HTMLImageElement>('photo')
const glCanvas = $<HTMLCanvasElement>('gl')
const calCanvas = $<HTMLCanvasElement>('cal')
const ui = { size: $<HTMLInputElement>('size'), spread: $<HTMLInputElement>('spread'), alt: $<HTMLInputElement>('alt'), rot: $<HTMLInputElement>('rot') }
for (const [k, v] of [['size', 'size'], ['spread', 'spread'], ['alt', 'alt']] as const) {
  const p = params.get(v)
  if (p) ui[k].value = p
}
const trailsOn = $<HTMLInputElement>('trails')
try { if (localStorage.getItem('p6-trails') === '0') trailsOn.checked = false } catch { /* private mode */ }
trailsOn.addEventListener('change', () => { try { localStorage.setItem('p6-trails', trailsOn.checked ? '1' : '0') } catch { /* ignore */ } })
if (params.get('trails') === '0') trailsOn.checked = false
const groundOn = $<HTMLInputElement>('ground')
try { if (localStorage.getItem('p6-ground') === '1') groundOn.checked = true } catch { /* private mode */ }
if (params.has('ground')) groundOn.checked = params.get('ground') !== '0'
groundOn.addEventListener('change', () => { try { localStorage.setItem('p6-ground', groundOn.checked ? '1' : '0') } catch { /* ignore */ } })
const speedSel = $<HTMLSelectElement>('speed')
if (params.has('speed') && Number.isFinite(Number(params.get('speed')))) { // snap ?speed= to the nearest offered speed (max 200x)
  const want = Number(params.get('speed'))
  const opts = [...speedSel.options].map((x) => Number(x.value))
  speedSel.value = String(opts.reduce((best, v) => (Math.abs(v - want) < Math.abs(best - want) ? v : best)))
}

// ---------------------------------------------------------------- three.js scene
const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, alpha: true, antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.setClearColor(0x000000, 0)
const scene = new THREE.Scene()
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture
const sun = new THREE.DirectionalLight(0xfff1dc, 2)
sun.position.set(300, 800, 400)
scene.add(sun)
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 20000)
const root = new THREE.Group() // rolled about the view axis so the rim ellipse matches the photo
const world = new THREE.Group() // turned about the vertical axis by "Rotate map"
root.add(world)
scene.add(root)

const families = await loadFamilies()

// ---------------------------------------------------------------- photo + calibration
let view: CupView | null = null
let rim: THREE.LineLoop | null = null
let marks: Pt[] = [] // fractions of the displayed photo, 0..1
let storeKey = ''
const store = {
  get: () => { try { return localStorage.getItem(storeKey) } catch { return null } },
  set: (v: string) => { try { localStorage.setItem(storeKey, v) } catch { /* private mode */ } },
}

const W = () => photo.clientWidth
const H = () => photo.clientHeight

function layout() {
  const w = W(), h = H()
  if (!w || !h) return
  glCanvas.style.width = `${w}px`
  glCanvas.style.height = `${h}px`
  renderer.setSize(w, h, false)
  calCanvas.width = w
  calCanvas.height = h
  applyView()
  drawMarks()
}

function applyView() {
  if (marks.length < 3) { view = null; return }
  const w = W(), h = H()
  view = cupView({ x: marks[0].x * w, y: marks[0].y * h }, { x: marks[1].x * w, y: marks[1].y * h }, { x: marks[2].x * w, y: marks[2].y * h })
  if (!view) { marks = []; return }
  const D = 5000
  camera.left = -view.cx
  camera.right = w - view.cx
  camera.top = view.cy
  camera.bottom = view.cy - h
  camera.position.set(0, Math.sin(view.elev) * D, Math.cos(view.elev) * D)
  camera.up.set(0, 1, 0)
  camera.lookAt(0, 0, 0)
  camera.updateProjectionMatrix()
  root.quaternion.setFromAxisAngle(new THREE.Vector3(0, -Math.sin(view.elev), -Math.cos(view.elev)), view.roll)
  if (params.has('debug')) { // 3D rim circle: must coincide with the cyan 2D ellipse
    if (rim) root.remove(rim)
    rim = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 90 }, (_, i) => new THREE.Vector3(Math.cos((i / 90) * 6.2832) * view!.a, 0, Math.sin((i / 90) * 6.2832) * view!.a))), new THREE.LineBasicMaterial({ color: 0x00ff40, toneMapped: false }))
    root.add(rim)
  }
}

function drawMarks() {
  const c = calCanvas.getContext('2d')!
  c.clearRect(0, 0, calCanvas.width, calCanvas.height)
  const w = W(), h = H()
  if (view) { // show the fitted rim ellipse briefly while placing, then keep a faint ring
    c.save()
    c.translate(view.cx, view.cy)
    c.rotate(view.roll)
    c.strokeStyle = calibrating || params.has('debug') ? 'rgba(120,220,255,.95)' : 'rgba(120,220,255,.0)'
    c.lineWidth = params.has('debug') ? 1 : 2
    if (params.has('debug')) c.setLineDash([7, 7])
    c.beginPath()
    c.ellipse(0, 0, view.a, view.b, 0, 0, Math.PI * 2)
    c.stroke()
    c.restore()
  }
  if (calibrating || params.has('debug')) marks.forEach((m, i) => {
    c.fillStyle = '#7cdcff'
    c.beginPath()
    c.arc(m.x * w, m.y * h, 5, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#fff'
    c.font = '13px system-ui'
    c.fillText(['left rim', 'right rim', 'near rim'][i], m.x * w + 9, m.y * h - 7)
  })
}

let calibrating = false
function startCalibration() {
  calibrating = true
  marks = []
  view = null
  calCanvas.style.pointerEvents = 'auto'
  $('panel').classList.add('hidden')
  setSub('Click the LEFT edge of the cup opening, then the RIGHT edge, then a point on the NEAR edge of the rim.')
  drawMarks()
}
function finishCalibration() {
  calibrating = false
  calCanvas.style.pointerEvents = 'none'
  store.set(JSON.stringify(marks))
  $('panel').classList.remove('hidden')
  setSub(statusText())
  applyView()
  drawMarks()
}
calCanvas.addEventListener('click', (e) => {
  if (!calibrating) return
  const r = calCanvas.getBoundingClientRect()
  marks.push({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height })
  if (marks.length === 3) {
    applyView()
    if (view) finishCalibration()
    else { setSub('Those three points were too close together. Try again.'); marks = []; drawMarks() }
  } else drawMarks()
})
$('recal').addEventListener('click', startCalibration)

function loadPhoto(src: string, key: string) {
  storeKey = `p6-photo-cal:${key}`
  photo.onload = () => {
    $('drop').classList.add('hidden')
    layout()
    const fromUrl = params.get('cal')?.split(',').map(Number)
    const saved = store.get()
    if (fromUrl?.length === 6 && fromUrl.every(Number.isFinite)) marks = [0, 2, 4].map((i) => ({ x: fromUrl[i], y: fromUrl[i + 1] }))
    else if (saved) { try { marks = JSON.parse(saved) } catch { marks = [] } }
    if (marks.length === 3) finishCalibration()
    else startCalibration()
    void ensureReplay()
  }
  photo.src = src
}
$<HTMLInputElement>('file').addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (f) loadPhoto(URL.createObjectURL(f), `${f.name}:${f.size}`)
})
addEventListener('dragover', (e) => e.preventDefault())
addEventListener('drop', (e) => {
  e.preventDefault()
  const f = e.dataTransfer?.files?.[0]
  if (f?.type.startsWith('image/')) loadPhoto(URL.createObjectURL(f), `${f.name}:${f.size}`)
})
addEventListener('resize', layout)
if (params.get('img')) loadPhoto(params.get('img')!, params.get('img')!)

// ---------------------------------------------------------------- replay data
let frames: ReplayFrame[] = []
let loadState: 'idle' | 'loading' | 'ready' | 'error' = 'idle'
let loadError = ''
let simTime = 0
let playing = true

async function ensureReplay() {
  if (loadState !== 'idle') return
  loadState = 'loading'
  const t0 = Date.now()
  const tick = window.setInterval(() => setSub(`Loading the last ${HOURS} h of traffic… ${Math.round((Date.now() - t0) / 1000)} s (the first time this downloads about ${HOURS * 34} MB from adsb.lol, then it is cached)`), 1000)
  try {
    const res = await fetch(`/history?hours=${HOURS}&step=${HOURS > 6 ? 30 : 10}&ground=1`)
    if (!res.ok) throw new Error(`history HTTP ${res.status}: ${await res.text()}`)
    const text = await res.text()
    frames = text.split('\n').flatMap((l) => { const f = l ? decodeFrame(l) : null; return f ? [f] : [] })
    if (!frames.length) throw new Error('no traffic history available')
    const partial = res.headers.get('x-history-errors')
    simTime = frames[0].t
    loadState = 'ready'
    $('range').textContent = `${new Date(frames[0].t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })} → ${new Date(frames.at(-1)!.t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`
    setSub(statusText() + (partial ? ` · some slices failed: ${partial}` : ''))
  } catch (err) {
    loadState = 'error'
    loadError = err instanceof Error ? err.message : String(err)
    setSub(`Could not load traffic: ${loadError}`)
  } finally {
    window.clearInterval(tick)
  }
}

function advance(time: number, dtMs: number): number {
  const end = frames.at(-1)!.t
  let t = time + dtMs
  if (t >= end) return frames[0].t // loop
  const i = frameIndexAt(frames, t)
  const next = frames[i + 1]
  if (i >= 0 && next && next.t - frames[i].t > MAX_GAP_MS) t = Math.max(t, next.t) // skip recording gaps
  return t
}

// ---------------------------------------------------------------- drawing aircraft
interface Plane { obj: THREE.Object3D; info: TypeInfo; halfHeight: number; line: THREE.Line; pts: { lat: number; lon: number; altFt: number; t: number }[]; pos: Float32Array; col: Float32Array }
const planes = new Map<string, Plane>()

function makePlane(f: Flight): Plane {
  const built = buildPlane(families, f)
  const obj = built.obj
  const geo = new THREE.BufferGeometry()
  const pos = new Float32Array(MAX_TRAIL * 3)
  const col = new Float32Array(MAX_TRAIL * 3)
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }))
  line.frustumCulled = false
  world.add(obj, line)
  return { obj, info: built.info, halfHeight: built.halfHeight, line, pts: [], pos, col }
}
function dropPlane(hex: string) {
  const p = planes.get(hex)!
  world.remove(p.obj, p.line)
  p.line.geometry.dispose()
  planes.delete(hex)
}
function clearTrails() { for (const p of planes.values()) p.pts.length = 0 }

function update() {
  if (!view) return
  const pxPerM = view.a / CUP_OPENING_RADIUS_M
  const size = Number(ui.size.value)
  const spread = Number(ui.spread.value)
  const alt = Number(ui.alt.value)
  world.rotation.y = (Number(ui.rot.value) * Math.PI) / 180
  const place = (lat: number, lon: number, altFt: number) => {
    const d = toDiorama(lat, lon, altFt, alt)
    return new THREE.Vector3(d.x * spread * pxPerM, d.y * pxPerM, d.z * spread * pxPerM)
  }
  const flights: Flight[] = loadState === 'ready' ? flightsAt(frames, simTime, MAX_GAP_MS).filter((f) => (groundOn.checked || !f.onGround) && aircraftKind(f.type, f.category) !== 'vehicle') : []
  const seen = new Set<string>()
  for (const f of flights) {
    let p = planes.get(f.hex)
    if (!p) { p = makePlane(f); planes.set(f.hex, p) }
    seen.add(f.hex)
    // True relative sizes: an A320 is 0.36 cup-radii long at size 1, every other type scales by its real length.
    const len = Math.max(planeLength(p.info, 0.36 * view.a * size), 0.05 * view.a)
    const at = place(f.lat, f.lon, f.altFt)
    p.obj.scale.setScalar(len)
    p.obj.position.set(at.x, at.y + p.halfHeight * len, at.z)
    p.obj.rotation.y = trackToYaw(f.trackDeg)
    // trail
    const last = p.pts.at(-1)
    if (!last || Math.abs(simTime - last.t) >= TRAIL_STEP_MS) {
      if (last && (simTime < last.t || simTime - last.t > 3 * 60_000)) p.pts.length = 0 // seek or loop: start fresh
      p.pts.push({ lat: f.lat, lon: f.lon, altFt: f.altFt, t: simTime })
      while (p.pts.length > 1 && simTime - p.pts[0].t > TRAIL_MS) p.pts.shift()
    }
    const colr = new THREE.Color(altBand(f).color)
    const n = p.pts.length + 1
    for (let i = 0; i < n; i++) {
      const q = i < p.pts.length ? place(p.pts[i].lat, p.pts[i].lon, p.pts[i].altFt) : at
      const k = (i + 1) / n // oldest dimmest
      p.pos.set([q.x, q.y, q.z], i * 3)
      p.col.set([colr.r * k, colr.g * k, colr.b * k], i * 3)
    }
    p.line.visible = trailsOn.checked
    const g = p.line.geometry
    g.setDrawRange(0, n)
    g.attributes.position.needsUpdate = true
    g.attributes.color.needsUpdate = true
  }
  for (const hex of [...planes.keys()]) if (!seen.has(hex)) dropPlane(hex)

  if (loadState === 'ready') {
    $('clock').textContent = new Date(simTime).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    if (!scrubbing) $<HTMLInputElement>('scrub').value = String(Math.round(((simTime - frames[0].t) / (frames.at(-1)!.t - frames[0].t)) * 1000))
    const onGround = flights.filter((f) => f.onGround).length
    $('count').textContent = (groundOn.checked ? `${seen.size} aircraft within 30 nm of SFO (${onGround} on the ground)` : `${seen.size} aircraft in flight within 30 nm of SFO`) + ` · last ${HOURS} h`
  }
}
const statusText = () => (loadState === 'ready' ? '' : $('sub').textContent ?? '') // once loaded, the side panel shows the status
const setSub = (t: string) => { $('sub').textContent = t }

// ---------------------------------------------------------------- controls
let scrubbing = false
const scrub = $<HTMLInputElement>('scrub')
scrub.addEventListener('pointerdown', () => { scrubbing = true })
addEventListener('pointerup', () => { scrubbing = false })
scrub.addEventListener('input', () => {
  if (loadState !== 'ready') return
  simTime = frames[0].t + (Number(scrub.value) / 1000) * (frames.at(-1)!.t - frames[0].t)
  clearTrails()
})
const playBtn = $<HTMLButtonElement>('play')
const setPlaying = (p: boolean) => { playing = p; playBtn.textContent = p ? 'Pause' : 'Play' }
playBtn.addEventListener('click', () => setPlaying(!playing))
for (const [k, label] of [['size', 'v-size'], ['spread', 'v-spread'], ['alt', 'v-alt'], ['rot', 'v-rot']] as const) {
  const show = () => { $(label).textContent = `${ui[k].value}${k === 'rot' ? '°' : k === 'alt' ? '×' : ''}` }
  ui[k].addEventListener('input', show)
  show()
}
addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); setPlaying(!playing) }
  if (e.key.toLowerCase() === 'h') for (const id of ['panel', 'sub']) $(id).classList.toggle('hidden')
  if (e.key.toLowerCase() === 'r') startCalibration()
  if (e.key.toLowerCase() === 'g') { groundOn.checked = !groundOn.checked; groundOn.dispatchEvent(new Event('change')) }
  if (e.key.toLowerCase() === 't') { trailsOn.checked = !trailsOn.checked; trailsOn.dispatchEvent(new Event('change')) }
})

let prev = performance.now()
renderer.setAnimationLoop((now) => {
  const dt = Math.min(now - prev, 100)
  prev = now
  if (playing && loadState === 'ready' && !calibrating && !scrubbing) simTime = advance(simTime, dt * Number(speedSel.value))
  update()
  if (view) renderer.render(scene, camera)
})

// Test hook for the headless checks in tools/ (harmless in normal use).
;(window as unknown as Record<string, unknown>).__p6 = { renderer, scene, root, camera, getView: () => view, getRim: () => rim }
