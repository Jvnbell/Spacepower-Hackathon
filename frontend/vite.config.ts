import { createRequire } from 'node:module'
import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteStaticCopy } from 'vite-plugin-static-copy'

// npm workspaces hoist cesium to the repo root, so resolve it instead of assuming ./node_modules.
const cesium = path.join(path.dirname(createRequire(import.meta.url).resolve('cesium')), 'Build/Cesium')

export default defineConfig({
  define: { CESIUM_BASE_URL: JSON.stringify('/cesium') },
  plugins: [
    react(),
    viteStaticCopy({
      targets: ['ThirdParty', 'Workers', 'Assets', 'Widgets'].map((d) => ({ src: `${cesium}/${d}`, dest: 'cesium' })),
    }),
  ],
  worker: { format: 'es' },
  server: { proxy: { '/api': 'http://localhost:8000' } },
})
