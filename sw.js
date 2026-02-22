const CACHE_NAME = 'shield-v1';

// All files to cache for offline use
const ASSETS = [
  '/shield-app.html',
  '/index.html',
  'https://fonts.googleapis.com/css2?family=Syne:wght@400;600;700;800&family=JetBrains+Mono:wght@400;500;700&display=swap',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js',
  'https://cdn.jsdelivr.net/npm/emailjs-com@3/dist/email.min.js',
];

// ── Install: cache all assets ─────────────────────────────────────────
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      console.log('[SW] Caching app shell');
      // Cache local files strictly, external CDN best-effort
      return cache.addAll(['/shield-app.html', '/index.html']).then(() => {
        // CDN files — don't fail install if these are unavailable
        return Promise.allSettled(
          ASSETS.filter(a => a.startsWith('http')).map(url =>
            fetch(url).then(res => cache.put(url, res)).catch(() => {})
          )
        );
      });
    })
  );
  self.skipWaiting();
});

// ── Activate: clean old caches ────────────────────────────────────────
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// ── Fetch: serve from cache, fallback to network ─────────────────────
self.addEventListener('fetch', (e) => {
  const url = e.request.url;

  // Always go to network for Supabase API & EmailJS & Fast2SMS (live data)
  if (
    url.includes('supabase.co') ||
    url.includes('emailjs.com') ||
    url.includes('fast2sms.com') ||
    url.includes('nominatim.openstreetmap.org') ||
    url.includes('googleapis.com/maps')
  ) {
    e.respondWith(
      fetch(e.request).catch(() => {
        // Return a JSON error so app can handle gracefully
        return new Response(
          JSON.stringify({ error: 'offline', message: 'No internet connection' }),
          { headers: { 'Content-Type': 'application/json' } }
        );
      })
    );
    return;
  }

  // For everything else — cache first, then network
  e.respondWith(
    caches.match(e.request).then((cached) => {
      if (cached) {
        console.log('[SW] Serving from cache:', url);
        return cached;
      }
      // Not in cache — try network and cache the response
      return fetch(e.request).then((res) => {
        if (res && res.status === 200) {
          const resClone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(e.request, resClone));
        }
        return res;
      }).catch(() => {
        // Offline fallback for HTML pages
        if (e.request.destination === 'document') {
          return caches.match('/shield-app.html');
        }
      });
    })
  );
});

// ── Background Sync: queue SOS when offline, send when back online ────
self.addEventListener('sync', (e) => {
  if (e.tag === 'sos-sync') {
    e.waitUntil(syncPendingSOS());
  }
});

async function syncPendingSOS() {
  // Notify all clients that we're back online and syncing
  const clients = await self.clients.matchAll();
  clients.forEach(client => client.postMessage({ type: 'SYNC_SOS' }));
}
