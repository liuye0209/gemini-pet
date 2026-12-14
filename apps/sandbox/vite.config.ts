import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const packsRoot = path.join(repoRoot, 'packs');

const MIME: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

/** Serve workspace-root /packs/* during dev and copy into dist/packs on build. */
function serveWorkspacePacks(): Plugin {
  return {
    name: 'serve-workspace-packs',
    configureServer(server) {
      server.middlewares.use('/packs', (req, res, next) => {
        const cleanUrl = (req.url ?? '').split('?')[0];
        const target = path.resolve(packsRoot, '.' + cleanUrl);
        if (!target.startsWith(packsRoot) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
          return next();
        }
        const ext = path.extname(target).toLowerCase();
        res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
        fs.createReadStream(target).pipe(res);
      });
    },
    closeBundle() {
      const dest = path.resolve(__dirname, 'dist/packs');
      if (fs.existsSync(packsRoot)) {
        fs.cpSync(packsRoot, dest, { recursive: true });
      }
    },
  };
}

export default defineConfig({
  root: __dirname,
  resolve: {
    alias: [
      { find: '@gemini-pet/ui/tokens.css', replacement: path.join(repoRoot, 'packages/ui/src/tokens.css') },
      { find: '@gemini-pet/ui', replacement: path.join(repoRoot, 'packages/ui/src/index.ts') },
      { find: '@gemini-pet/core', replacement: path.join(repoRoot, 'packages/core/src/index.ts') },
    ],
  },
  server: {
    port: 5173,
    strictPort: false,
  },
  plugins: [serveWorkspacePacks()],
});
