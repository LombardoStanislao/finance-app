import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['logo.png', 'pwa-192x192.png', 'pwa-512x512.png'],
      manifest: {
        name: 'Personal Finance Tracker',
        short_name: 'Finance',
        description: 'Track your expenses, assets, and savings buckets',
        theme_color: '#0a0a0a',
        background_color: '#0a0a0a',
        display: 'standalone',
        orientation: 'portrait',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
        // Runtime caching rimosso: le API Supabase con dati finanziari
        // non devono MAI essere servite dalla cache del Service Worker.
        // Il NetworkFirst poteva servire snapshot fino a 7 giorni vecchie
        // in caso di rete lenta/assente, amplificando il bug del troncamento.
      },
      devOptions: {
        enabled: true,
      },
    }),
  ],
})
