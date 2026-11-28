import { defineConfig, searchForWorkspaceRoot, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { startRecorder, USER_AGENT } from './recorder.ts'
import { historyMiddleware, liveMiddleware } from './history.ts'

// The academy's shared PICO theme: pico-webspatial-academy/theme/pico.css
const theme = fileURLToPath(new URL('../../../theme/', import.meta.url))

// adsb.lol sends no CORS header, so the page calls /adsb/... and the dev server forwards it.
const adsbProxy = {
  '/adsb': {
    target: 'https://api.adsb.lol',
    changeOrigin: true,
    headers: { 'user-agent': USER_AGENT },
    rewrite: (p: string) => p.replace(/^\/adsb/, ''),
  },
}

// Replay and live: record traffic while the dev server runs (AIRSPACE_RECORD=0 turns it off) and serve
// /history (recorded) and /live (newest recorded frame per airport).
function airspaceHistory(): Plugin {
  return {
    name: 'airspace-history',
    configureServer(server) {
      if (process.env.AIRSPACE_RECORD !== '0') {
        const stop = startRecorder((m) => server.config.logger.info(m, { timestamp: true }))
        server.httpServer?.once('close', stop)
      }
      server.middlewares.use('/history', historyMiddleware)
      server.middlewares.use('/live', liveMiddleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use('/history', historyMiddleware)
      server.middlewares.use('/live', liveMiddleware)
    },
  }
}

export default defineConfig({
  plugins: [
    airspaceHistory(),
    // WebSpatial: route JSX through the SDK so plain tags accept enable-xr and
    // the --xr-* styles. tsconfig.json says the same thing for the type checker.
    react({ jsxImportSource: '@webspatial/react-sdk' }),
  ],
  resolve: {
    alias: { '@pico/theme': theme },
  },
  server: {
    port: 5306,
    strictPort: true,
    proxy: adsbProxy,
    // The theme sits outside this project, so let the dev server read it.
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), theme] },
  },
  preview: { proxy: adsbProxy },
  build: { rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), preview: fileURLToPath(new URL('./preview.html', import.meta.url)), photo: fileURLToPath(new URL('./photo.html', import.meta.url)) } } },
})
