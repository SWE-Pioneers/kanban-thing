interface CacheEntry<T> {
  data: T
  updatedAt: number
}

const MAX_ENTRIES = 100

const cache = new Map<string, CacheEntry<unknown>>()
const inflight = new Map<string, Promise<unknown>>()

function evictOverflow(): void {
  while (cache.size > MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value
    if (oldestKey === undefined) break
    cache.delete(oldestKey)
  }
}

/**
 * Reads a cached value by key and reports whether it is still fresh within `maxAgeMs`.
 * Accessing an entry refreshes its LRU position.
 */
export function getCached<T>(
  key: string,
  maxAgeMs?: number
): { data: T; fresh: boolean } | null {
  const entry = cache.get(key)
  if (!entry) return null

  // Touch for LRU ordering
  cache.delete(key)
  cache.set(key, entry)

  const ageMs = Date.now() - entry.updatedAt
  const fresh =
    maxAgeMs === undefined ? true : maxAgeMs > 0 && ageMs <= maxAgeMs

  return { data: entry.data as T, fresh }
}

/**
 * Stores a value with the current timestamp and enforces the LRU capacity cap.
 */
export function setCached<T>(key: string, data: T): void {
  if (cache.has(key)) {
    cache.delete(key)
  }
  cache.set(key, { data, updatedAt: Date.now() })
  evictOverflow()
}

/**
 * Deduplicates concurrent in-flight fetches for the same key and caches resolved results.
 * When `force` is false/omitted and a fresh entry exists within `ttlMs`, returns it immediately.
 */
export function dedupeFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  options?: { ttlMs?: number; force?: boolean }
): Promise<T> {
  const ttlMs = options?.ttlMs ?? 0
  const force = options?.force === true

  if (!force) {
    if (ttlMs > 0) {
      const cached = getCached<T>(key, ttlMs)
      if (cached && cached.fresh) {
        return Promise.resolve(cached.data)
      }
    }

    const existing = inflight.get(key)
    if (existing) {
      return existing as Promise<T>
    }
  }

  const promise = fetcher()
    .then((data) => {
      if (inflight.get(key) === promise) {
        inflight.delete(key)
        setCached(key, data)
      }
      return data
    })
    .catch((error) => {
      if (inflight.get(key) === promise) {
        inflight.delete(key)
      }
      throw error
    })

  inflight.set(key, promise)
  return promise
}

/**
 * Invalidates every cached entry and in-flight fetch whose key starts with `prefix`.
 */
export function invalidateCache(prefix: string): void {
  for (const key of Array.from(cache.keys())) {
    if (key.startsWith(prefix)) {
      cache.delete(key)
    }
  }
  for (const key of Array.from(inflight.keys())) {
    if (key.startsWith(prefix)) {
      inflight.delete(key)
    }
  }
}

/**
 * Clears all cached entries and in-flight references (e.g. on logout or in tests).
 */
export function clearClientCache(): void {
  cache.clear()
  inflight.clear()
}
