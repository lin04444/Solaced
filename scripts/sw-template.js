// Service worker of the Solaced web app (generated from scripts/sw-template.js
// at build time). It only caches the application itself so that it starts
// offline; books and settings live in IndexedDB and never touch the network.
const VERSION = '__VERSION__'
const PRECACHE = __PRECACHE__

self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(PRECACHE)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('solaced-') && k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', event => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  // Pages: try the network first so updates arrive, fall back to the cached app.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then(res => {
          const copy = res.clone()
          caches.open(VERSION).then(c => c.put('./', copy))
          return res
        })
        .catch(() => caches.match('./', { ignoreSearch: true })),
    )
    return
  }

  // Everything else: cache first, then the network (and keep a copy).
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => {
      if (res.ok && res.type === 'basic') {
        const copy = res.clone()
        caches.open(VERSION).then(c => c.put(req, copy))
      }
      return res
    })),
  )
})
