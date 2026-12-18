import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'web',
  base: '/dsh-registry/',
  publicDir: false,
  plugins: [react()],
  build: { target: 'es2022' },
  server: { host: '127.0.0.1' },
})
