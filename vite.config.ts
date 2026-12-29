import {defineConfig} from 'vite'
export default defineConfig({
  root: 'frontend',
  server: {host: '127.0.0.1', port: 5189, strictPort: true},
  build: {target: 'safari16.4', cssTarget: 'safari16.4'},
})
