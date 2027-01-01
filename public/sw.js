/* global self, caches, URL, fetch, clients */
const CACHE_NAME = 'wingkanban-shell-v8'
const MAX_ASSET_CACHE_ENTRIES = 60
const SHELL_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/favicon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/brand/wing-badge.png',
]

/**
 * Prevents SPA fallback `200 OK text/html` responses (e.g. during a deploy window)
 * from ever being cached or served for JS/CSS/font/image asset requests.
 */
function isValidAssetResponse(pathname, res) {
  if (!res || !res.ok || res.type === 'opaque') return false
  const contentType = (res.headers.get('content-type') || '').toLowerCase()
  if (contentType.includes('text/html')) return false
  if (pathname.endsWith('.js') || pathname.endsWith('.mjs')) {
    return contentType.includes('javascript') || contentType.includes('ecmascript')
  }
  if (pathname.endsWith('.css')) {
    return contentType.includes('text/css')
  }
  return true
}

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
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request)
        if (cached) {
          if (isValidAssetResponse(url.pathname, cached)) {
            return cached
          }
          // Self-heal any corrupted/HTML entry immediately
          await cache.delete(request)
        }

        const res = await fetch(request)
        if (isValidAssetResponse(url.pathname, res)) {
          const copy = res.clone()
          event.waitUntil(
            cache.put(request, copy).then(() => {
              if (isHashedAsset) {
                return trimAssetCache(cache, MAX_ASSET_CACHE_ENTRIES)
              }
            })
          )
        }
        return res
      })
    )
  }
})

self.addEventListener('push', (event) => {
  if (!event.data) return
  let data = {}
  try {
    data = event.data.json()
  } catch {
    data = { title: 'WingKanban', body: event.data.text() }
  }
  const title = data.title || 'WingKanban'
  const options = {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: data.tag || 'wingkanban-notification',
    data: { url: data.url || '/' },
  }
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const targetUrl = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      const targetFull = new URL(targetUrl, self.location.origin).href
      for (const client of windowClients) {
        if (client.url === targetFull && 'focus' in client) {
          return client.focus()
        }
      }
      for (const client of windowClients) {
        if ('focus' in client && 'navigate' in client) {
          return client.navigate(targetFull).then((c) => (c ? c.focus() : undefined))
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetFull)
      }
    })
  )
})
