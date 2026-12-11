// Hanya menangani Memories. Tidak membaca/menghapus cache situs lain pada domain ini.
const ROOT = new URL('./', self.location.href)
const PREFIX = 'memories-shell-'
const CACHE = `${PREFIX}__BUILD_VERSION__`

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    await cache.add(ROOT.href)
    const manifest = await fetch(new URL('precache.json', ROOT), { cache: 'no-store' })
    const files = await manifest.json()
    await cache.addAll(['favicon.svg', ...files].map((path) => new URL(path, ROOT).href))
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter((key) => key.startsWith(PREFIX) && key !== CACHE).map((key) => caches.delete(key)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== ROOT.origin || !url.pathname.startsWith(ROOT.pathname)) return
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(async () => (await caches.match(ROOT.href)) || Response.error()))
    return
  }
  const path = url.pathname.slice(ROOT.pathname.length)
  if (path.startsWith('assets/') || path === 'favicon.svg') {
    event.respondWith((async () => {
      const cached = await caches.match(req)
      if (cached) return cached
      const response = await fetch(req)
      if (response.ok) {
        const cache = await caches.open(CACHE)
        await cache.put(req, response.clone())
      }
      return response
    })())
  }
})
