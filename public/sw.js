/* global self, caches, URL, fetch */
const CACHE_NAME = 'wingkanban-shell-v2'
const MAX_ASSET_CACHE_ENTRIES = 60
const SHELL_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/favicon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/brand/wing-badge.png',
]

async function trimAssetCache(cache, maxEntries = MAX_ASSET_CACHE_ENTRIES) {
  const keys = await cache.keys()
  const assetKeys = keys.filter((req) => new URL(req.url).pathname.startsWith('/assets/'))
  if (assetKeys.length <= maxEntries) return
  const excess = assetKeys.length - maxEntries
  await Promise.all(assetKeys.slice(0, excess).map((req) => cache.delete(req)))
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (
    url.pathname === '/api' ||
    url.pathname.startsWith('/api/') ||
    url.pathname === '/mcp' ||
    url.pathname.startsWith('/mcp/') ||
    url.pathname.startsWith('/cdn-cgi/')
  ) {
    return
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/') || caches.match('/index.html'))
    )
    return
  }

  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/fonts/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/brand/')
  ) {
    const isHashedAsset = url.pathname.startsWith('/assets/')
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((res) => {
            if (res.ok) {
              const copy = res.clone()
              event.waitUntil(
                caches.open(CACHE_NAME).then(async (cache) => {
                  await cache.put(request, copy)
                  if (isHashedAsset) {
                    await trimAssetCache(cache, MAX_ASSET_CACHE_ENTRIES)
                  }
                })
              )
            }
            return res
          })
      )
    )
  }
})
