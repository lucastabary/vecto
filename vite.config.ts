import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { type Plugin, defineConfig } from 'vite';

/**
 * Emit a service worker that precaches the whole build, so the installed app
 * works offline. The cache is named after the content: a new build installs next
 * to the old one and takes over at the next launch, never in the middle of a session.
 */
function serviceWorker(): Plugin {
  return {
    name: 'vecto-service-worker',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const publicFiles = readdirSync('public');
        const hash = createHash('sha256');
        for (const name of publicFiles) hash.update(name).update(readFileSync(`public/${name}`));
        for (const [name, file] of Object.entries(bundle)) {
          hash.update(name).update(file.type === 'chunk' ? file.code : file.source);
        }
        const cache = `vecto-${hash.digest('hex').slice(0, 12)}`;
        const files = ['./', ...publicFiles, ...Object.keys(bundle).filter((f) => f !== 'index.html')];
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `const CACHE = ${JSON.stringify(cache)};
const FILES = ${JSON.stringify(files)};
self.addEventListener('install', (e) => {
  // Bypass the HTTP cache: a stale index.html would point to files of the previous build.
  const requests = FILES.map((f) => new Request(f, { cache: 'reload' }));
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(requests)));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => k.startsWith('vecto-') && k !== CACHE).map((k) => caches.delete(k)),
  )));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  // Module scripts are CORS requests: a "Vary: Origin" response would never match them.
  const cached = caches.open(CACHE).then((c) => c.match(key, { ignoreVary: true }));
  e.respondWith(cached.then((hit) => hit ?? fetch(e.request)));
});
`,
        });
      },
    },
  };
}

export default defineConfig({
  base: './', // works from any path, such as a GitHub Pages project site
  plugins: [serviceWorker()],
  build: { target: 'safari16.4' },
});
