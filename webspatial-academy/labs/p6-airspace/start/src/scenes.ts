import { initScene } from '@webspatial/react-sdk'

// The diorama is a volume: a bounded 3D box. Register it in <SpatialBoot onReady>, never at module
// load: in SDK 2.0 initScene is a silent no-op until the runtime has booted.
export function registerScenes() {
  initScene(
    'airspace',
    (prev) => ({
      ...prev,
      defaultSize: { width: '0.4m', height: '0.4m', depth: '0.4m' },
    }),
    { type: 'volume' },
  )
}

export function openAirspace() {
  window.open(`${import.meta.env.BASE_URL}?scene=airspace`, 'airspace')
}

export function currentScene(): 'airspace' | 'main' {
  return new URLSearchParams(window.location.search).get('scene') === 'airspace' ? 'airspace' : 'main'
}
