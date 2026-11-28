// Photo overlay: drop in a photo with one or more cups in it. Every cup is found automatically, with its
// rim (cupDetect.ts), and becomes an airport of your choice; that airport's traffic flies over the cup,
// live or replayed from any of the last 14 days (trafficControl.ts), with the opening as the airport. Same 3D aircraft models, liveries and geo mapping
// as the preview page; the photo is the backdrop.
//
// Open http://localhost:5306/photo.html while `npm run dev` runs. URL options:
//   ?img=/photos/mine.jpg   load a photo from public/ instead of picking one
//   ?airports=SFO,OAK       airports for the cups, left to right (default SFO, OAK, SJC, ...)
//   ?mode=live|replay  ?day=recent|YYYY-MM-DD  ?speed=120  ?size=1  ?spread=1 (1: the airport's ground traffic fills the opening)  ?alt=3  ?debug (draw the fitted rims)
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import '@pico/theme/pico.css'
import './stage.css'
import { toLocalMetres, trackToYaw } from './geo.ts'
import { TrafficControl } from './trafficControl.ts'
import { buildPlane, loadFamilies, planeLength } from './planeFactory.ts'
import type { TypeInfo } from './aircraftTypes.ts'
import { aircraftKind } from './aircraftKind.ts'
import { altBand } from './aircraft.ts'
import type { CupView } from './photoCal.ts'
import { ellipseToView, type Ellipse } from './rimFit.ts'
import { cupAt, detectCups, preloadDetector, type FoundCup } from './cupDetect.ts'
import { airportByCode, defaultAirportFor, type Airport } from './airports.ts'
import { cupLabel, pickerOpen, type CupLabel } from './cupUi.ts'
import type { Flight } from './types.ts'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const params = new URLSearchParams(location.search)
const TRAIL_MS = 300_000 // time of trail behind each aircraft
const TRAIL_STEP_MS = 10_000
const MAX_TRAIL = Math.ceil(TRAIL_MS / TRAIL_STEP_MS) + 2
const MAX_CUPS = 8
// Each airport is scaled so the area its ground traffic covers fills this much of the cup's opening (at
// spread 1), centred on it: parked and taxiing aircraft sit inside the cup, and every path keeps the same scale.
const FILL = 0.85
const FT = 0.3048
// Away from its cup an airport's traffic fades out (from FADE_FROM to FADE_TO opening-radii from the centre):
// at true scale, approach paths run many cup-widths away, across the photo and the other cups.
const FADE_FROM = 1.8
const FADE_TO = 3.2
const A320_IN_RADII = 0.13 // an A320 is this many opening-radii long at plane size 1; other types by real length

// The photo element is made here, not in photo.html: it has no source until the user picks a photo.
const photo = Object.assign(document.createElement('img'), { id: 'photo', alt: 'Your photo, with live air traffic drawn over the cups' })
$('frame').prepend(photo)
const glCanvas = $<HTMLCanvasElement>('gl')
const marksCanvas = $<HTMLCanvasElement>('marks')
const hit = $<HTMLDivElement>('hit')
const labels = $<HTMLDivElement>('labels')
const statusEl = $<HTMLParagraphElement>('status')
const ui = { size: $<HTMLInputElement>('size'), spread: $<HTMLInputElement>('spread'), alt: $<HTMLInputElement>('alt'), rot: $<HTMLInputElement>('rot') }
for (const k of ['size', 'spread', 'alt'] as const) {
  const p = params.get(k)
  if (p) ui[k].value = p
}
const trailsOn = $<HTMLInputElement>('trails')
const groundOn = $<HTMLInputElement>('ground')
const pref = {
  get: (k: string) => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } },
}
if (pref.get('p6-trails') === '0') trailsOn.checked = false
if (params.get('trails') === '0') trailsOn.checked = false
groundOn.checked = pref.get('p6-ground') !== '0' // on by default: ground traffic sits inside the cup
if (params.has('ground')) groundOn.checked = params.get('ground') !== '0'
trailsOn.addEventListener('change', () => pref.set('p6-trails', trailsOn.checked ? '1' : '0'))
groundOn.addEventListener('change', () => pref.set('p6-ground', groundOn.checked ? '1' : '0'))
const setStatus = (html: string) => { statusEl.innerHTML = html }
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

// ---------------------------------------------------------------- three.js scene
const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, alpha: true, antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.setClearColor(0x000000, 0)
renderer.autoClear = false
const scene = new THREE.Scene()
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture
const sun = new THREE.DirectionalLight(0xfff1dc, 2)
sun.position.set(300, 800, 400)
scene.add(sun)
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 20000)
const families = await loadFamilies()
preloadDetector()

// ---------------------------------------------------------------- cups
interface Plane { obj: THREE.Object3D; info: TypeInfo; halfHeight: number; line: THREE.Line; pts: { lat: number; lon: number; altFt: number; t: number }[]; pos: Float32Array; col: Float32Array }
interface Cup {
  id: number
  found: FoundCup           // rim and bottom, photo fractions
  airport: Airport
  root: THREE.Group         // rolled about the view axis so the rim ellipse matches the photo
  world: THREE.Group        // turned about the vertical axis by "Turn the map"
  planes: Map<string, Plane>
  view: CupView | null      // in displayed-photo pixels
  label: CupLabel
  shown: number             // aircraft drawn last frame
  fit: { e: number; n: number; r: number } | null // ground footprint in use (eased), metres
}
let cups: Cup[] = []
let nextId = 1
let photoKey = ''

const W = () => photo.clientWidth
const H = () => photo.clientHeight

function cupView(c: Cup): CupView {
  const e = c.found.ellipse, w = W(), h = H()
  return ellipseToView({ cx: e.cx * w, cy: e.cy * h, a: e.a * w, b: e.b * w, roll: e.roll })
}

function makeCup(found: FoundCup, airport: Airport): Cup {
  const root = new THREE.Group()
  const world = new THREE.Group()
  root.add(world)
  scene.add(root)
  const cup: Cup = {
    id: nextId++, found, airport, root, world, planes: new Map(), view: null, shown: -1, fit: null,
    label: cupLabel(airport, { change: (a) => changeAirport(cup, a), remove: () => removeCup(cup) }),
  }
  labels.append(cup.label.el)
  return cup
}

function changeAirport(c: Cup, a: Airport) {
  c.airport = a
  c.fit = null
  for (const hex of [...c.planes.keys()]) dropPlane(c, hex)
  c.shown = -1
  c.label.setAirport(a)
  placeLabels()
  saveCups()
  traffic.airportsChanged()
}

// Labels go under their cup unless that covers another cup or label; then above it, then wherever
// overlaps least. Rectangles in displayed-photo pixels.
type Rect = { x0: number; y0: number; x1: number; y1: number }
const overlapArea = (p: Rect, q: Rect) => Math.max(0, Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0)) * Math.max(0, Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0))
function cupRect(c: Cup): Rect {
  const e = c.found.ellipse, w = W(), h = H()
  return { x0: (e.cx - e.a) * w, x1: (e.cx + e.a) * w, y0: e.cy * h - e.b * w, y1: Math.max(c.found.bottom * h, e.cy * h + e.b * w) }
}
function placeLabels() {
  const w = W(), h = H()
  const placed: Rect[] = []
  for (const c of [...cups].sort((p, q) => q.found.ellipse.cy - p.found.ellipse.cy)) { // nearest cups first
    const lw = c.label.el.offsetWidth || 220, lh = c.label.el.offsetHeight || 44
    const cx = Math.min(w - lw / 2 - 4, Math.max(lw / 2 + 4, c.found.ellipse.cx * w))
    const own = cupRect(c)
    const others = [...cups.filter((o) => o !== c).map(cupRect), ...placed]
    const candidates = [own.y1 + 10, own.y0 - lh - 10, own.y1 - lh - 4].map((y) => Math.min(h - lh - 4, Math.max(4, y)))
    let best = candidates[0], bestCost = Infinity
    for (const [i, y] of candidates.entries()) {
      const r = { x0: cx - lw / 2, x1: cx + lw / 2, y0: y, y1: y + lh }
      const cost = others.reduce((s, o) => s + overlapArea(r, o), 0) + overlapArea(r, own) * 0.5 + i // ties keep "under"
      if (cost < bestCost) { best = y; bestCost = cost }
    }
    placed.push({ x0: cx - lw / 2, x1: cx + lw / 2, y0: best, y1: best + lh })
    c.label.el.style.left = `${cx}px`
    c.label.el.style.top = `${best}px`
  }
}

function dropPlane(c: Cup, hex: string) {
  const p = c.planes.get(hex)!
  c.world.remove(p.obj, p.line)
  p.line.geometry.dispose()
  ;(p.line.material as THREE.Material).dispose()
  c.planes.delete(hex)
}

function removeCup(c: Cup) {
  for (const hex of [...c.planes.keys()]) dropPlane(c, hex)
  scene.remove(c.root)
  c.label.el.remove()
  cups = cups.filter((x) => x !== c)
  placeLabels()
  saveCups()
  if (!cups.length) setStatus('No cups. <strong>Click a cup</strong> in the photo to add it.')
}

function clearCups() {
  for (const c of [...cups]) {
    for (const hex of [...c.planes.keys()]) dropPlane(c, hex)
    scene.remove(c.root)
    c.label.el.remove()
  }
  cups = []
}

function addCup(found: FoundCup, airport?: Airport) {
  if (cups.length >= MAX_CUPS) { setStatus(`That is ${MAX_CUPS} cups, the most this page draws at once.`); return null }
  const taken = cups.map((c) => c.airport.iata)
  const c = makeCup(found, airport ?? defaultAirportFor(cups.length, taken))
  cups.push(c)
  layout()
  return c
}

// Persist per photo: the rims and the airport of each cup.
const storeKey = () => `p6-photo-cups:${photoKey}`
function saveCups() {
  if (!photoKey) return
  pref.set(storeKey(), JSON.stringify({ v: 2, cups: cups.map((c) => ({ ...c.found, airport: c.airport.iata })) }))
}
function loadSaved(): (FoundCup & { airport: string })[] | null {
  try {
    const raw = JSON.parse(pref.get(storeKey()) ?? 'null') as { v?: number; cups?: (FoundCup & { airport: string })[] } | null
    return raw?.v === 2 && Array.isArray(raw.cups) ? raw.cups : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- layout and rim marks
function layout() {
  const w = W(), h = H()
  if (!w || !h) return
  glCanvas.style.width = `${w}px`
  glCanvas.style.height = `${h}px`
  renderer.setSize(w, h, false)
  marksCanvas.width = w * devicePixelRatio
  marksCanvas.height = h * devicePixelRatio
  marksCanvas.style.width = `${w}px`
  marksCanvas.style.height = `${h}px`
  for (const c of cups) c.view = cupView(c)
  placeLabels()
  drawMarks()
}

let flashUntil = 0
function drawMarks() {
  const g = marksCanvas.getContext('2d')!
  g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
  g.clearRect(0, 0, W(), H())
  const debug = params.has('debug')
  const k = debug ? 1 : Math.max(0, Math.min(1, (flashUntil - performance.now()) / 600))
  if (!k) return
  for (const c of cups) {
    const v = c.view
    if (!v) continue
    g.save()
    g.translate(v.cx, v.cy)
    g.rotate(v.roll)
    g.strokeStyle = `rgba(163,147,255,${0.95 * k})`
    g.lineWidth = 2
    g.beginPath()
    g.ellipse(0, 0, v.a, v.b, 0, 0, Math.PI * 2)
    g.stroke()
    g.restore()
  }
}
const flashRims = () => { flashUntil = performance.now() + 1800 }

// ---------------------------------------------------------------- finding cups
let detecting = false
let detectRun = 0 // a newer photo or "Find cups again" makes older detection results stale
async function findCups(useSaved: boolean) {
  const run = ++detectRun
  clearCups()
  const fromUrl = (params.get('airports') ?? '').split(',').map((c) => airportByCode(c)).filter((a): a is Airport => !!a)
  const saved = useSaved ? loadSaved() : null
  if (saved?.length) {
    for (const s of saved) addCup(s, airportByCode(s.airport))
    afterCupsChanged()
    return
  }
  detecting = true
  $<HTMLButtonElement>('redetect').disabled = true
  setStatus('Looking for cups…')
  try {
    const found = await detectCups(photo)
    if (run !== detectRun) return
    // Cups clicked in by hand while the detector ran stay; skip detections of the same cups.
    const fresh = found.filter((f) => !cups.some((c) => Math.abs(c.found.ellipse.cx - f.ellipse.cx) < Math.max(c.found.ellipse.a, f.ellipse.a)))
    fresh.forEach((f, i) => addCup(f, fromUrl[i]))
    if (!cups.length) setStatus('No cups found. <strong>Click a cup</strong> in the photo to add it.')
    else if (found.length > MAX_CUPS) setStatus(`Found ${found.length} cups; showing the first ${MAX_CUPS}.`)
    else setStatus('')
  } catch (err) {
    if (run !== detectRun) return
    setStatus(`The cup finder could not load (${esc(err instanceof Error ? err.message : String(err))}). <strong>Click a cup</strong> to add it by hand.`)
  } finally {
    if (run === detectRun) {
      detecting = false
      $<HTMLButtonElement>('redetect').disabled = false
    }
  }
  if (run === detectRun) afterCupsChanged()
}

function afterCupsChanged() {
  saveCups()
  layout()
  flashRims()
  traffic.airportsChanged()
}

hit.addEventListener('click', (e) => {
  const r = hit.getBoundingClientRect()
  const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height
  // A click on a cup we already have does nothing (except show the rims).
  const w = W(), h = H()
  const onCup = cups.some((c) => {
    const el = c.found.ellipse
    return Math.abs(fx * w - el.cx * w) < el.a * w * 1.1 && fy * h > el.cy * h - el.b * w * 1.2 && fy * h < c.found.bottom * h
  })
  flashRims()
  if (onCup) return
  const found = cupAt(photo, fx, fy)
  if (!found) { setStatus('No cup rim found there. Try clicking the middle of the cup.'); return }
  if (!addCup(found, airportByCode((params.get('airports') ?? '').split(',')[cups.length]) ?? undefined)) return
  setStatus(detecting ? 'Looking for cups…' : '')
  afterCupsChanged()
})
$('redetect').addEventListener('click', () => void findCups(false))
$('new-photo').addEventListener('click', () => $<HTMLInputElement>('file').click())

// ---------------------------------------------------------------- photo
function loadPhoto(src: string, key: string) {
  photoKey = key
  photo.onload = () => {
    $('drop').classList.add('hidden')
    $('frame').classList.remove('hidden')
    hit.classList.remove('hidden')
    $('panel').classList.remove('hidden')
    layout()
    void findCups(true)
  }
  photo.onerror = () => setStatus('That file could not be opened as an image.')
  photo.src = src
}
$<HTMLInputElement>('file').addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (f) loadPhoto(URL.createObjectURL(f), `${f.name}:${f.size}`)
})
addEventListener('dragover', (e) => { e.preventDefault(); $('drop').classList.add('over') })
addEventListener('dragleave', () => $('drop').classList.remove('over'))
addEventListener('drop', (e) => {
  e.preventDefault()
  $('drop').classList.remove('over')
  const f = e.dataTransfer?.files?.[0]
  if (f?.type.startsWith('image/')) loadPhoto(URL.createObjectURL(f), `${f.name}:${f.size}`)
})
addEventListener('resize', layout)
if (params.get('img')) loadPhoto(params.get('img')!, params.get('img')!)

// ---------------------------------------------------------------- traffic: live, or replay of any recent day
const traffic = new TrafficControl({
  panel: $('traffic'),
  airports: () => cups.map((c) => c.airport),
  store: 'p6-photo-traffic',
  defaults: {
    mode: params.get('mode') === 'live' ? 'live' : 'replay',
    day: params.get('day') ?? undefined,
    speed: params.has('speed') ? Number(params.get('speed')) : undefined,
  },
  onSeek: () => { for (const c of cups) for (const p of c.planes.values()) p.pts.length = 0 },
})

// ---------------------------------------------------------------- drawing aircraft
function makePlane(c: Cup, f: Flight): Plane {
  const built = buildPlane(families, f)
  const geo = new THREE.BufferGeometry()
  const pos = new Float32Array(MAX_TRAIL * 3)
  const col = new Float32Array(MAX_TRAIL * 4) // RGBA: trails fade by transparency (the canvas is see-through)
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4))
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }))
  line.frustumCulled = false
  c.world.add(built.obj, line)
  return { obj: built.obj, info: built.info, halfHeight: built.halfHeight, line, pts: [], pos, col }
}

function updateCup(c: Cup, now: number) {
  const view = c.view
  if (!view) return
  const size = Number(ui.size.value)
  const alt = Number(ui.alt.value)
  // px per real metre: the ground footprint fills the opening; altitude uses the same scale, stretched.
  const fp = traffic.footprint(c.airport)
  const want = { e: fp.east, n: fp.north, r: fp.radius }
  if (!c.fit) c.fit = want
  else for (const key of ['e', 'n', 'r'] as const) c.fit[key] += (want[key] - c.fit[key]) * 0.05 // ease to a better measurement
  const k = ((FILL * view.a) / c.fit.r) * Number(ui.spread.value)
  c.world.rotation.y = (Number(ui.rot.value) * Math.PI) / 180
  const place = (lat: number, lon: number, altFt: number) => {
    const m = toLocalMetres(lat, lon, c.airport)
    return new THREE.Vector3((m.east - c.fit!.e) * k, altFt * FT * k * alt, -(m.north - c.fit!.n) * k)
  }
  const rim = view.a * 0.97
  // This airport's ground traffic (within 1.6x its footprint) stays inside the opening, aircraft included.
  // Ground traffic further out belongs to another airport (SFO's 30 nm takes in OAK and SJC): left in place,
  // it fades out with everything else that far away.
  const intoCup = (q: THREE.Vector3, len: number) => {
    const d = Math.hypot(q.x, q.z), max = Math.max(0, rim - len / 2)
    if (d > max && d < view.a * FILL * 1.6) { q.x *= max / d; q.z *= max / d }
    return q
  }
  const fade = (q: THREE.Vector3) => Math.min(1, Math.max(0, (FADE_TO - Math.hypot(q.x, q.z) / view.a) / (FADE_TO - FADE_FROM)))
  const flights = traffic.flights(c.airport.icao).filter((f) => (groundOn.checked || !f.onGround) && aircraftKind(f.type, f.category) !== 'vehicle')
  const seen = new Set<string>()
  for (const f of flights) {
    let p = c.planes.get(f.hex)
    if (!p) { p = makePlane(c, f); c.planes.set(f.hex, p) }
    seen.add(f.hex)
    // True relative sizes: an A320 is A320_IN_RADII opening-radii long at size 1, other types by real length.
    const len = Math.max(planeLength(p.info, A320_IN_RADII * view.a * size), 0.025 * view.a)
    const at = place(f.lat, f.lon, f.altFt)
    if (f.onGround) intoCup(at, len)
    const near = fade(at)
    p.obj.visible = near > 0
    p.obj.scale.setScalar(len * near)
    p.obj.position.set(at.x, at.y + p.halfHeight * len * near, at.z)
    p.obj.rotation.y = trackToYaw(f.trackDeg)
    const last = p.pts.at(-1)
    if (!last || Math.abs(now - last.t) >= TRAIL_STEP_MS) {
      if (last && (now < last.t || now - last.t > 3 * 60_000)) p.pts.length = 0 // seek or loop: start fresh
      p.pts.push({ lat: f.lat, lon: f.lon, altFt: f.altFt, t: now })
      while (p.pts.length > 1 && now - p.pts[0].t > TRAIL_MS) p.pts.shift()
    }
    const colr = new THREE.Color(altBand(f).color)
    const n = p.pts.length + 1
    for (let i = 0; i < n; i++) {
      const q = i < p.pts.length ? place(p.pts[i].lat, p.pts[i].lon, p.pts[i].altFt) : at
      if (i < p.pts.length && p.pts[i].altFt === 0 && f.onGround) intoCup(q, len)
      const k = ((i + 1) / n) * fade(q) // oldest dimmest, and fading away from the cup
      p.pos.set([q.x, q.y, q.z], i * 3)
      p.col.set([colr.r, colr.g, colr.b, k], i * 4)
    }
    p.line.visible = trailsOn.checked
    const g = p.line.geometry
    g.setDrawRange(0, n)
    g.attributes.position.needsUpdate = true
    g.attributes.color.needsUpdate = true
  }
  for (const hex of [...c.planes.keys()]) if (!seen.has(hex)) dropPlane(c, hex)
  c.shown = seen.size
  c.label.setMeta(`${seen.size ? `${seen.size} aircraft${groundOn.checked ? '' : ' in flight'}` : 'no aircraft'} · ${traffic.localClock(c.airport)}`)
}

// One camera per cup: each cup is drawn in its own pass, far cups first, so nearer cups' planes win.
function renderCups() {
  renderer.clear()
  const order = [...cups].sort((a, b) => a.found.ellipse.cy - b.found.ellipse.cy)
  const w = W(), h = H(), D = 5000
  for (const c of order) {
    const v = c.view
    if (!v) continue
    camera.left = -v.cx
    camera.right = w - v.cx
    camera.top = v.cy
    camera.bottom = v.cy - h
    camera.position.set(0, Math.sin(v.elev) * D, Math.cos(v.elev) * D)
    camera.up.set(0, 1, 0)
    camera.lookAt(0, 0, 0)
    camera.updateProjectionMatrix()
    c.root.quaternion.setFromAxisAngle(new THREE.Vector3(0, -Math.sin(v.elev), -Math.cos(v.elev)), v.roll)
    for (const o of cups) o.root.visible = o === c
    renderer.clearDepth()
    renderer.render(scene, camera)
  }
}

// ---------------------------------------------------------------- controls
for (const [k, label] of [['size', 'v-size'], ['spread', 'v-spread'], ['alt', 'v-alt'], ['rot', 'v-rot']] as const) {
  const show = () => { $(label).textContent = `${k === 'rot' ? ui[k].value : Number(ui[k].value).toFixed(k === 'alt' ? 0 : 2).replace(/\.?0+$/, '')}${k === 'rot' ? '°' : '×'}` }
  ui[k].addEventListener('input', show)
  show()
}
addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).closest('input[type="text"], select') || pickerOpen()) return
  const key = e.key.toLowerCase()
  if (e.code === 'Space' && !(e.target as HTMLElement).closest('button')) { e.preventDefault(); traffic.togglePlay() }
  else if (key === 'h') for (const id of ['panel', 'status', 'labels']) $(id).classList.toggle('hidden')
  else if (key === 'r' && photo.src) void findCups(false)
  else if (key === 'g') { groundOn.checked = !groundOn.checked; groundOn.dispatchEvent(new Event('change')) }
  else if (key === 't') { trailsOn.checked = !trailsOn.checked; trailsOn.dispatchEvent(new Event('change')) }
})

// ---------------------------------------------------------------- frame loop
let prev = performance.now()
let lastHud = 0
renderer.setAnimationLoop((nowPerf) => {
  const dt = Math.min(nowPerf - prev, 100)
  prev = nowPerf
  if (!cups.length) { renderer.clear(); drawMarks(); return }
  traffic.tick(dt)
  const now = traffic.now()
  for (const c of cups) updateCup(c, now)
  renderCups()
  if (flashUntil > performance.now() - 700 || params.has('debug')) drawMarks()
  if (nowPerf - lastHud > 250) {
    lastHud = nowPerf
    const total = cups.reduce((n, c) => n + Math.max(0, c.shown), 0)
    traffic.setCount(`${total} aircraft over ${cups.length} ${cups.length === 1 ? 'cup' : 'cups'}`)
  }
})

// Test hook for the headless checks in tools/ (harmless in normal use).
;(window as unknown as Record<string, unknown>).__p6 = {
  renderer, scene, camera,
  cups: () => cups.map((c) => ({ airport: c.airport.iata, ellipse: c.found.ellipse as Ellipse, bottom: c.found.bottom, shown: c.shown, view: c.view })),
  mode: () => traffic.mode,
  time: () => traffic.now(),
}
