import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const portalRoutes = new Set([
  '/sign-in', '/app/tests', '/app/assignments', '/app/revision', '/app/batch-progress', '/app/dashboard', '/app/account', '/app/classroom', '/app/calendar', '/app/attendance',
  '/app/notifications', '/app/admin', '/app/organizations',
]);

function classroomPages() {
  function install(server) {
    server.middlewares.use((req, res, next) => {
      if (req.method === 'GET' || req.method === 'HEAD') {
        const { pathname, search } = new URL(req.url, 'http://localhost');
        const path = pathname.replace(/\/+$/, '') || '/';
        const page = path === '/' ? '/landing.html' : portalRoutes.has(path) ? '/index.html' : undefined;
        if (page && req.headers.host === 'localhost:5173') {
          res.writeHead(307, { Location: 'http://127.0.0.1:5173' + pathname + search }).end();
          return;
        }
        if (page) req.url = page + search;
      }
      next();
    });
  }
  return { name: 'classroom-pages', configureServer: install, configurePreviewServer: install };
}

const api = 'http://127.0.0.1:18144';

export default defineConfig({
  appType: 'mpa',
  plugins: [react(), classroomPages()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': api, '/health': api },
  },
  preview: { port: 5173, strictPort: true },
  build: {
    assetsDir: 'portal-assets',
    rolldownOptions: {
      input: ['index.html', 'landing.html'].map(page => fileURLToPath(new URL(page, import.meta.url))),
    },
  },
});
