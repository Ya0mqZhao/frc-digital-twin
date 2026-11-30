import { defineConfig } from 'vite'

export default defineConfig({
  // relative asset paths so the build works at any subpath (e.g. GitHub Pages project sites)
  base: './',
  server: { host: '0.0.0.0', port: 3000 },
  build: { outDir: 'dist', chunkSizeWarningLimit: 900 },
})
