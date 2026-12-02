import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'LexiFlip — Private PDF to EPUB Converter & Reader',
        short_name: 'LexiFlip',
        description:
          '100% client-side PDF to EPUB 3 converter and reader for e-readers with local OCR and E-Ink image optimization.',
        theme_color: '#1E3A2F',
        background_color: '#FAF9F6',
        display: 'standalone',
        start_url: '/',
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,wasm}'],
        maximumFileSizeToCacheInBytes: 15 * 1024 * 1024,
      },
    }),
  ],
  optimizeDeps: {
    exclude: ['@firecrawl/anydoc-wasm'],
  },
  worker: {
    format: 'es',
  },
});
