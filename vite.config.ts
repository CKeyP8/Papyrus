import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// Relative base ('./') ensures the PWA works identically on GitHub Pages
// regardless of repo name (e.g., https://ckeyp8.github.io/papyrus/ or custom domain).
export default defineConfig({
  worker: { format: 'es' },
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.png', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png'],
      manifest: {
        name: 'Papyrus',
        short_name: 'Papyrus',
        description: 'Calm, local-first iOS reader for EPUBs, PDFs, and adapted articles from X, Reddit, Medium & Hacker News.',
        theme_color: '#F7F4EE',
        background_color: '#F7F4EE',
        display: 'standalone',
        orientation: 'portrait',
        start_url: './',
        scope: './',
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable'
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,mjs,woff2}']
      }
    })
  ],
  optimizeDeps: {
    include: ['pdfjs-dist']
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1800
  }
});
