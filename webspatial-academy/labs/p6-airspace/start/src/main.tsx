import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { SpatialBoot } from '@webspatial/react-sdk'
import '@pico/theme/pico.css'
import './app.css'
import { ControlPanel } from './ControlPanel'
import { AirspaceScene } from './AirspaceScene'
import { currentScene, registerScenes } from './scenes'
import { RuntimeBadge } from './RuntimeBadge'
import { installSpatialRetry } from './spatialRetry'

if (/WebSpatial\//.test(navigator.userAgent)) {
  document.documentElement.classList.add('is-spatial')
}
document.documentElement.dataset.scene = currentScene()

// A slow cold start can time out spatial element creation; reload once if it does.
installSpatialRetry()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* registerScenes runs in onReady, NOT at module load: in SDK 2.0 initScene is a silent
        no-op until the spatial runtime has booted. */}
    <SpatialBoot onReady={registerScenes} onError={(err) => console.error('WebSpatial boot failed', err)}>
      {currentScene() === 'airspace' ? <AirspaceScene /> : <ControlPanel />}
    </SpatialBoot>
    <RuntimeBadge />
  </StrictMode>,
)
