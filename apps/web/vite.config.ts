import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

const server = process.env['SERVER_URL'] ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [react()],
  // Lit le code source de packages/shared, sans étape de compilation.
  resolve: { conditions: ['@slayers-remains/source', ...defaultClientConditions] },
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    // Le navigateur ne parle qu'à une seule adresse, comme en production.
    proxy: {
      '/api': { target: server },
      '/colyseus': {
        target: server,
        ws: true,
        rewrite: (path) => path.replace(/^\/colyseus/, ''),
      },
    },
  },
});
