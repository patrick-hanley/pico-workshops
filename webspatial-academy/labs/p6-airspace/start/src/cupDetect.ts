// Finds the cups in a photo and fits each one's rim (browser only). Detection: MediaPipe's object
// detector (EfficientDet-Lite2, COCO classes), run on the user's machine; the photo never leaves it.
// Rim: rimFit.ts on an edge map of each cup's crop.
//
// Results are in photo fractions so they survive any display size: x / naturalWidth, y / naturalHeight,
// and the ellipse's a and b as fractions of naturalWidth.
import { edgeMap, estimatedBottom, fitRim, fitRimNear, toGray, type Box, type Ellipse } from './rimFit.ts'

export interface FoundCup {
  ellipse: Ellipse          // rim, photo fractions (see above)
  bottom: number            // y of the cup's bottom, fraction of naturalHeight (where its label goes)
  score: number             // detector confidence 0..1 (1 for a cup added by a click)
  label: string             // detector class: cup, wine glass, bowl, or "added"
}

// The task runtime is pinned to the installed package version; the model is Google's published file.
const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm'
const MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite2/float16/1/efficientdet_lite2.tflite'
const CLASSES = ['cup', 'wine glass', 'bowl']
const MIN_SCORE = 0.22
const FALLBACK_SCORE = 0.1 // used only when nothing reaches MIN_SCORE (cups held up, odd angles)
const MAX_CUPS = 8
const FIT_WIDTH = 200 // px: each cup's crop is resampled so its box is about this wide (rimFit's sweet spot)

type Detector = { detect(img: HTMLImageElement | HTMLCanvasElement): { detections: { boundingBox?: { originX: number; originY: number; width: number; height: number }; categories: { categoryName: string; score: number }[] }[] } }
let detector: Promise<Detector> | null = null

function loadDetector(): Promise<Detector> {
  detector ??= (async () => {
    const { FilesetResolver, ObjectDetector } = await import('@mediapipe/tasks-vision')
    const files = await FilesetResolver.forVisionTasks(WASM)
    const make = (delegate: 'GPU' | 'CPU') => ObjectDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: MODEL, delegate },
      runningMode: 'IMAGE',
      scoreThreshold: FALLBACK_SCORE,
      maxResults: 25,
      categoryAllowlist: CLASSES,
    })
    try {
      return await make('GPU')
    } catch {
      return await make('CPU')
    }
  })()
  detector.catch(() => { detector = null }) // let a later photo retry after a network error
  return detector
}

// Starts downloading the detector early (about 12 MB the first time, then cached by the browser).
export function preloadDetector(): void {
  void loadDetector().catch(() => {})
}

// Greyscale edge map of a region of the photo, resampled by `scale`.
function regionEdges(img: HTMLImageElement, x0: number, y0: number, w: number, h: number, scale: number) {
  const cw = Math.max(8, Math.round(w * scale)), ch = Math.max(8, Math.round(h * scale))
  const c = document.createElement('canvas')
  c.width = cw
  c.height = ch
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(img, x0, y0, w, h, 0, 0, cw, ch)
  return edgeMap(toGray(g.getImageData(0, 0, cw, ch).data, cw, ch), cw, ch)
}

// Rim of the cup in `box` (natural photo pixels), in photo fractions.
function fitInBox(img: HTMLImageElement, box: Box): { ellipse: Ellipse; quality: number } | null {
  const W = img.naturalWidth, H = img.naturalHeight
  const bw = box.x1 - box.x0, bh = box.y1 - box.y0
  const pad = 0.1 * Math.max(bw, bh)
  const x0 = Math.max(0, box.x0 - pad), y0 = Math.max(0, box.y0 - pad)
  const x1 = Math.min(W, box.x1 + pad), y1 = Math.min(H, box.y1 + pad)
  const scale = FIT_WIDTH / bw
  const m = regionEdges(img, x0, y0, x1 - x0, y1 - y0, scale)
  const fit = fitRim(m, { x0: (box.x0 - x0) * scale, y0: (box.y0 - y0) * scale, x1: (box.x1 - x0) * scale, y1: (box.y1 - y0) * scale })
  if (!fit) return null
  const e = fit.ellipse
  return {
    ellipse: { cx: (x0 + e.cx / scale) / W, cy: (y0 + e.cy / scale) / H, a: e.a / scale / W, b: e.b / scale / W, roll: e.roll },
    quality: fit.score,
  }
}

const overlap = (p: Box, q: Box) => {
  const ix = Math.max(0, Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0)), iy = Math.max(0, Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0))
  const area = (b: Box) => (b.x1 - b.x0) * (b.y1 - b.y0)
  return (ix * iy) / Math.min(area(p), area(q))
}

// All cups in the photo, left to right.
export async function detectCups(img: HTMLImageElement): Promise<FoundCup[]> {
  const det = await loadDetector()
  const W = img.naturalWidth, H = img.naturalHeight
  const raw = det.detect(img).detections
    .flatMap((d) => (d.boundingBox ? [{ box: { x0: d.boundingBox.originX, y0: d.boundingBox.originY, x1: d.boundingBox.originX + d.boundingBox.width, y1: d.boundingBox.originY + d.boundingBox.height }, score: d.categories[0]?.score ?? 0, label: d.categories[0]?.categoryName ?? 'cup' }] : []))
    .filter((d) => d.box.x1 - d.box.x0 > W * 0.02 && d.box.y1 - d.box.y0 > H * 0.02)
    .sort((p, q) => q.score - p.score)
  const confident = raw.filter((d) => d.score >= MIN_SCORE)
  const candidates = confident.length ? confident : raw.slice(0, 4)
  // One cup per place: drop a weaker box that mostly sits inside a stronger one (a bowl around a cup...).
  const kept: typeof raw = []
  for (const d of candidates) if (!kept.some((k) => overlap(k.box, d.box) > 0.6)) kept.push(d)
  const cups: FoundCup[] = []
  for (const d of kept.slice(0, MAX_CUPS)) {
    const fit = fitInBox(img, d.box)
    if (fit) cups.push({ ellipse: fit.ellipse, bottom: d.box.y1 / H, score: d.score, label: d.label })
  }
  return cups.sort((p, q) => p.ellipse.cx - q.ellipse.cx)
}

// A cup the detector missed: the user clicked on it at (fx, fy), photo fractions.
export function cupAt(img: HTMLImageElement, fx: number, fy: number): FoundCup | null {
  const W = img.naturalWidth, H = img.naturalHeight
  // Work on a downscaled copy of the area around the click (up to 60 % of the photo's short side).
  const dim = Math.min(W, H)
  const half = dim * 0.62
  const x0 = Math.max(0, fx * W - half), y0 = Math.max(0, fy * H - half)
  const x1 = Math.min(W, fx * W + half), y1 = Math.min(H, fy * H + half)
  const scale = Math.min(1, 420 / (x1 - x0))
  const m = regionEdges(img, x0, y0, x1 - x0, y1 - y0, scale)
  // fitRimNear sizes its boxes from the map's short side; the map covers about 1.2x the photo's short side.
  const fit = fitRimNear(m, (fx * W - x0) * scale, (fy * H - y0) * scale)
  if (!fit) return null
  // Refit at full detail inside the box that won.
  const box = { x0: x0 + fit.box.x0 / scale, y0: y0 + fit.box.y0 / scale, x1: x0 + fit.box.x1 / scale, y1: y0 + fit.box.y1 / scale }
  const fine = fitInBox(img, box)
  const e = fine?.ellipse ?? { cx: (x0 + fit.ellipse.cx / scale) / W, cy: (y0 + fit.ellipse.cy / scale) / H, a: fit.ellipse.a / scale / W, b: fit.ellipse.b / scale / W, roll: fit.ellipse.roll }
  const bottomPx = estimatedBottom({ cx: e.cx * W, cy: e.cy * H, a: e.a * W, b: e.b * W, roll: e.roll })
  return { ellipse: e, bottom: Math.min(1, bottomPx / H), score: 1, label: 'added' }
}
