// How a cup's rim in a photo becomes the camera used to draw traffic over it. The rim itself is found
// by rimFit.ts (ellipseToView turns the fitted ellipse into a CupView). Image coordinates: pixels, y down.
export interface CupView {
  cx: number      // centre of the opening in the image (the airport)
  cy: number
  a: number       // half the long axis, px: the opening's radius as it appears across the photo
  b: number       // half the short axis, px
  roll: number    // angle of the long axis, radians, clockwise on screen (y down)
  elev: number    // camera elevation above the rim plane, radians (90 deg = straight down)
}

// Real cup opening radius in the models (teacup.glb at HomeScene's scale 0.55): world metres in the
// diorama frame are converted to image pixels by multiplying with a / CUP_OPENING_RADIUS_M.
export const CUP_OPENING_RADIUS_M = 0.0487 * 0.55
