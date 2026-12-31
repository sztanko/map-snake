import { defineConfig } from 'vitest/config'

// Relative base: works at /map-snake/ on GitHub Pages and at / on any other host.
export default defineConfig({
  base: './',
  // Playing whole games on real cities takes a while on small CI machines.
  test: { testTimeout: 30000 },
  build: { target: 'es2023', chunkSizeWarningLimit: 1800 },
})
