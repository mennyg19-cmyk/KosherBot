import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * There is no service worker on purpose. The app is useless without the host, so offline support
 * would buy nothing, and a worker is one more place where messages or frames could be kept.
 */
export default defineConfig({
  plugins: [react()],
  build: { modulePreload: { polyfill: false }, assetsInlineLimit: 0 },
});
