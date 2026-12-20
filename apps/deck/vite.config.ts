import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const DAEMON = 'localhost:7420';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['apple-touch-icon.png'],
      manifest: {
        name: 'ControllerDeck',
        short_name: 'Deck',
        description: 'Programmable stream deck for your PC',
        start_url: '/',
        scope: '/',
        display: 'fullscreen',
        orientation: 'portrait',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,webmanifest}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/ws/],
      },
    }),
  ],
  server: {
    // `pnpm --filter deck dev`: proxy the socket to the daemon, presenting the daemon's own
    // Host/Origin so the allow-list accepts it.
    proxy: {
      '/ws': {
        target: `ws://${DAEMON}`,
        ws: true,
        configure: (proxy) => {
          proxy.on('proxyReqWs', (req) => {
            req.setHeader('host', DAEMON);
            req.setHeader('origin', `http://${DAEMON}`);
          });
        },
      },
    },
  },
});
