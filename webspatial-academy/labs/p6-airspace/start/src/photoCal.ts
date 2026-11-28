// Turns three clicks on the rim of a cup's opening into the camera used to draw traffic over a photo.
// Pure (no DOM), unit-tested in photoCal.test.ts. Image coordinates: pixels, y down.
//   p1, p2: the two ends of the opening's long axis (left and right edge of the rim)
//   p3:     a point on the rim on the side nearest the camera (any side works; only its distance
//           across the long axis is used)
export interface Pt { x: number; y: number }
export interface CupView {
  cx: number      // centre of the opening in the image (the airport)
  cy: number
  a: number       // half the long axis, px: the opening's radius as it appears across the photo
  b: number       // half the short axis, px
  roll: number    // angle of the long axis, radians, clockwise on screen (y down)
  elev: number    // camera elevation above the rim plane, radians (90 deg = straight down)
}

const MIN_ELEV = (8 * Math.PI) / 180
const MAX_ELEV = (88 * Math.PI) / 180

export function cupView(p1: Pt, p2: Pt, p3: Pt): CupView | null {
  const cx = (p1.x + p2.x) / 2
  const cy = (p1.y + p2.y) / 2
  const dx = p2.x - p1.x
  const dy = p2.y - p1.y
  const len = Math.hypot(dx, dy)
  if (len < 4) return null
  const a = len / 2
  const ux = dx / len
  const uy = dy / len
  // distance of p3 from the long axis, measured through the centre
  const b = Math.abs(-(p3.x - cx) * uy + (p3.y - cy) * ux)
  if (b < 1) return null
  const elev = Math.min(MAX_ELEV, Math.max(MIN_ELEV, Math.asin(Math.min(1, b / a))))
  return { cx, cy, a, b: a * Math.sin(elev), roll: Math.atan2(dy, dx), elev }
}

// Real cup opening radius in the models (teacup.glb at HomeScene's scale 0.55): world metres in the
// diorama frame are converted to image pixels by multiplying with a / CUP_OPENING_RADIUS_M.
export const CUP_OPENING_RADIUS_M = 0.0487 * 0.55
