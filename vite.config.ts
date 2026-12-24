import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// Locks script execution to the app's own bundle so injected markup can't run code.
// connect-src stays open because users can point the app at any AI endpoint they own
// (including local Ollama over http). Build-only: the dev server needs inline scripts for HMR.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  // Living avatar clips play from blob: URLs made from IndexedDB.
  "media-src 'self' blob: data:",
  "connect-src https: wss: http://localhost:* http://127.0.0.1:* ws://localhost:*",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'"
].join('; ');

function injectCsp(): Plugin {
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return {
        html,
        tags: [{
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
          injectTo: 'head-prepend'
        }]
      };
    }
  };
}

// The eval's dev server serves the code it started with. Without this, saving a file mid-run
// reloads every open eval page and the running scenario dies ("Execution context was destroyed").
// EVAL_FROZEN is the server's port, and each has its own cache of bundled packages: two servers on one
// cache rebuild it under each other, and a page ends up with two copies of React.
// Read through globalThis: this config is type-checked without Node's types.
const frozen = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.EVAL_FROZEN;

export default defineConfig({
  // The eval modules load only by dynamic import, so their dependencies are scanned up front too.
  ...(frozen ? {
    cacheDir: `node_modules/.vite-checks/${frozen}`,
    server: { watch: null, hmr: false },
    optimizeDeps: { entries: ['index.html', 'src/eval/*.ts'] }
  } : {}),
  plugins: [
    injectCsp(),
    tailwindcss(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon-32.png', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: 'Small Worlds AI',
        short_name: 'Small Worlds',
        description: 'Longform AI roleplay: worlds, cast that holds a line, and seasons that remember.',
        theme_color: '#f4f4f5',
        background_color: '#f4f4f5',
        display: 'standalone',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Play is kept too, big as its drawing library is. Fetched later, it could belong to another
        // version, or be refused: a host behind a sign-in answers with its sign-in page once that runs out.
        // API calls must never be cached; only same-origin app shell is.
        navigateFallbackDenylist: [/^\/api/]
      }
    })
  ]
});
