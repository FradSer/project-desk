import {defineConfig} from 'vite'
export default defineConfig({
  root: 'frontend',
  server: {host: '127.0.0.1', port: 5189, strictPort: true},
  plugins: [
    {
      name: 'sample-model-requests',
      apply: 'serve',
      // Only the browser sample uses CORS. Packaged builds keep the desktop's self-only policy.
      transformIndexHtml: (html) =>
        html.replace(
          "connect-src 'self'",
          "connect-src 'self' https: http://localhost:* http://127.0.0.1:* http://[::1]:*",
        ),
    },
  ],
  build: {target: 'safari16.4', cssTarget: 'safari16.4'},
})
