/* Dirt Rally — auto-update service worker.
 *
 * Why this exists: once the game is installed as an app (Chrome "Install
 * app" / home-screen shortcut), the browser HTTP cache can keep serving an
 * old index.html for a long time, so new uploads to GitHub / the web server
 * never show up in the installed app even though a normal tab is fresh.
 *
 * Fix: this worker sits in front of every same-origin request and is
 * NETWORK-FIRST — it always asks the server for the newest file
 * (revalidating past the HTTP cache), and only falls back to its own cache
 * when the network fails, so the game still opens offline. A new upload is
 * therefore picked up on the next launch, no uninstall / clear-data dance.
 *
 * Release checklist: bump VERSION here, APP_VERSION in app.js, and the
 * ?v= tags + version line in index.html, all to the same number. The cache
 * name carries the version, so old caches are deleted on activate.
 *
 * This file must sit NEXT TO index.html (flat package layout) so its scope
 * covers the whole game. In the Muse preview the files live under assets/,
 * where a worker cannot control index.html, so app.js skips registration
 * there. Cross-origin requests (weather, street maps) are never touched.
 */
var VERSION = '1.2.0';
var CACHE = 'dirt-rally-v' + VERSION;
var CORE = [
  './',
  './index.html',
  './style.css?v=' + VERSION,
  './app.js?v=' + VERSION,
  './three.min.js',
  './manifest.webmanifest',
  './favicon.ico',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      /* Cache each file on its own so one missing file (e.g. an icon the
         host does not have) cannot fail the whole install. 'reload'
         bypasses the HTTP cache so we never precache a stale copy. */
      return Promise.all(CORE.map(function (u) {
        return c.add(new Request(u, { cache: 'reload' })).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        return k === CACHE ? null : caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (e) {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return; /* weather / maps: straight to network */
  e.respondWith(
    /* Network-first, revalidating past the HTTP cache: an updated upload
       wins immediately. Fresh copy is stored for offline use. */
    fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' }).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { return c.put(req, copy); }).catch(function () {});
      }
      return res;
    }).catch(function () {
      /* Offline: serve the last good copy we stored. */
      return caches.match(req, { ignoreSearch: true }).then(function (hit) {
        if (hit) return hit;
        if (req.mode === 'navigate') return caches.match('./index.html');
        return Response.error();
      });
    })
  );
});
