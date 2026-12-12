// Offline shell: the app opens even with no internet; entries queue until online.
const CACHE = 'bolkhata-v17';
const SHELL = ['/', '/index.html', '/styles.css', '/app.js', '/parser.js', '/answers.js', '/stockparse.js', '/auth.js', '/icon.svg', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/') || url.pathname.startsWith('/audio/')) return;
  // Never cache other sites, or any address with a query (e.g. the Google sign-in return "/?code=…").
  if (url.origin !== self.location.origin || url.search) return;
  // network first (fresh code), cache as fallback (offline)
  e.respondWith(
    fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html')))
  );
});
