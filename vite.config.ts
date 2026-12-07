import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The React app lives in client/. In dev, Vite proxies /api to the Express server so the browser
// sees one origin (same as production, where Express serves the built files itself).
export default defineConfig({
  root: 'client',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3001' },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
