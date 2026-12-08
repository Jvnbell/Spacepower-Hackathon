import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteStaticCopy } from 'vite-plugin-static-copy'

const cesium = 'node_modules/cesium/Build/Cesium'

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
