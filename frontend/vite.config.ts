import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const api = 'http://localhost:8000'
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': api, '/platform/v1': api, '/agent': api, '/downloads': api,
      '/ws': { target: api, ws: true },
    },
  },
  build: { chunkSizeWarningLimit: 6000 },
})
