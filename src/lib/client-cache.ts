interface CacheEntry<T> {
  data: T
  updatedAt: number
}

export interface CacheReadOptions {
  /** Whether to fall back to sessionStorage on an in-memory miss. Defaults to true. */
  persist?: boolean
}

export interface CacheWriteOptions {
  /** Whether to mirror this entry to sessionStorage for instant reloads. Defaults to true. */
  persist?: boolean
}

export interface DedupeFetchOptions {
  ttlMs?: number
  force?: boolean
  /** Whether to mirror this entry to sessionStorage. Defaults to true. */
  persist?: boolean
}

const MAX_MEMORY_ENTRIES = 100
const MAX_PERSISTED_ENTRIES = 30
const MAX_PERSISTED_CHARS = 200_000
const MAX_PERSISTED_AGE_MS = 15 * 60_000
const STORAGE_PREFIX = 'wingkanban.swr.v1:'

/** Keys starting with these prefixes stay strictly in memory (never written to sessionStorage). */
const MEMORY_ONLY_PREFIXES = ['admin-otps']

const cache = new Map<string, CacheEntry<unknown>>()
const inflight = new Map<string, Promise<unknown>>()

function isMemoryOnlyKey(key: string): boolean {
  return MEMORY_ONLY_PREFIXES.some((prefix) => key.startsWith(prefix))
}

function getSessionStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null
    return window.sessionStorage
  } catch {
    return null
  }
}

function evictMemoryOverflow(): void {
  while (cache.size > MAX_MEMORY_ENTRIES) {
    const oldestKey = cache.keys().next().value
    if (oldestKey === undefined) break
    cache.delete(oldestKey)
  }
}

function listPersistedEntries(storage: Storage): Array<{ storageKey: string; updatedAt: number }> {
  const entries: Array<{ storageKey: string; updatedAt: number }> = []
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const storageKey = storage.key(i)
      if (!storageKey || !storageKey.startsWith(STORAGE_PREFIX)) continue
      const raw = storage.getItem(storageKey)
      if (!raw) {
        entries.push({ storageKey, updatedAt: 0 })
        continue
      }
      try {
        const parsed = JSON.parse(raw) as Partial<CacheEntry<unknown>> | null
        const updatedAt =
          parsed && typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
            ? parsed.updatedAt
            : 0
        entries.push({ storageKey, updatedAt })
      } catch {
        entries.push({ storageKey, updatedAt: 0 })
      }
    }
  } catch {
    // Ignore storage enumeration errors
  }
  return entries
}

function prunePersistedStorage(storage: Storage, targetMaxEntries: number): void {
  const entries = listPersistedEntries(storage)
  if (entries.length <= targetMaxEntries) return

  entries.sort((a, b) => a.updatedAt - b.updatedAt)
  const removeCount = entries.length - targetMaxEntries
  for (let i = 0; i < removeCount; i += 1) {
    try {
      storage.removeItem(entries[i].storageKey)
    } catch {
      // Ignore removal errors
    }
  }
}

function readFromSessionStorage<T>(key: string): CacheEntry<T> | null {
  if (isMemoryOnlyKey(key)) return null
  const storage = getSessionStorage()
  if (!storage) return null

  const storageKey = `${STORAGE_PREFIX}${key}`
  try {
    const raw = storage.getItem(storageKey)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CacheEntry<T>> | null
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.updatedAt !== 'number' ||
      !Number.isFinite(parsed.updatedAt) ||
      !('data' in parsed)
    ) {
      storage.removeItem(storageKey)
      return null
    }
    if (Date.now() - parsed.updatedAt > MAX_PERSISTED_AGE_MS) {
      storage.removeItem(storageKey)
      return null
    }
    return { data: parsed.data as T, updatedAt: parsed.updatedAt }
  } catch {
    try {
      storage.removeItem(storageKey)
    } catch {
      // Ignore cleanup error
    }
    return null
  }
}

function writeToSessionStorage<T>(key: string, entry: CacheEntry<T>): void {
  if (isMemoryOnlyKey(key)) return
  const storage = getSessionStorage()
  if (!storage) return

  let serialized: string
  try {
    serialized = JSON.stringify(entry)
  } catch {
    return
  }

  if (serialized.length > MAX_PERSISTED_CHARS) return

  const storageKey = `${STORAGE_PREFIX}${key}`
  try {
    storage.setItem(storageKey, serialized)
    prunePersistedStorage(storage, MAX_PERSISTED_ENTRIES)
  } catch {
    // QuotaExceededError or private mode: prune oldest half and retry once
    try {
      const currentCount = listPersistedEntries(storage).length
      prunePersistedStorage(storage, Math.max(0, Math.floor(currentCount / 2)))
      storage.setItem(storageKey, serialized)
    } catch {
      // Non-fatal: in-memory cache still works
    }
  }
}

/**
 * Reads a cached value by key (in-memory first, falling back to sessionStorage when enabled)
 * and reports whether it is still fresh within `maxAgeMs`.
 */
export function getCached<T>(
  key: string,
  maxAgeMs?: number,
  options?: CacheReadOptions
): { data: T; fresh: boolean } | null {
  let entry = cache.get(key) as CacheEntry<T> | undefined

  if (!entry && options?.persist !== false) {
    const persisted = readFromSessionStorage<T>(key)
    if (persisted) {
      entry = persisted
      cache.set(key, persisted)
      evictMemoryOverflow()
    }
  }

  if (!entry) return null

  // Touch for LRU ordering
  cache.delete(key)
  cache.set(key, entry)

  const ageMs = Date.now() - entry.updatedAt
  const fresh = maxAgeMs === undefined ? true : maxAgeMs > 0 && ageMs <= maxAgeMs

  return { data: entry.data, fresh }
}

/**
 * Stores a value with the current timestamp in memory and (by default) in sessionStorage.
 */
export function setCached<T>(key: string, data: T, options?: CacheWriteOptions): void {
  const entry: CacheEntry<T> = { data, updatedAt: Date.now() }
  if (cache.has(key)) {
    cache.delete(key)
  }
  cache.set(key, entry)
  evictMemoryOverflow()

  if (options?.persist !== false) {
    writeToSessionStorage(key, entry)
  }
}

/**
 * Deduplicates concurrent in-flight fetches for the same key and caches resolved results.
 * When `force` is false/omitted and a fresh entry exists within `ttlMs`, returns it immediately.
 */
export function dedupeFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  options?: DedupeFetchOptions
): Promise<T> {
  const ttlMs = options?.ttlMs ?? 0
  const force = options?.force === true
  const persist = options?.persist

  if (!force) {
    if (ttlMs > 0) {
      const cached = getCached<T>(key, ttlMs, { persist })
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
        setCached(key, data, { persist })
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
 * Invalidates every cached entry (in memory and sessionStorage) and in-flight fetch whose key starts with `prefix`.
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

  const storage = getSessionStorage()
  if (!storage) return
  const fullPrefix = `${STORAGE_PREFIX}${prefix}`
  try {
    const toRemove: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i)
      if (k && k.startsWith(fullPrefix)) {
        toRemove.push(k)
      }
    }
    for (const k of toRemove) {
      storage.removeItem(k)
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Clears all cached entries (in memory and sessionStorage) and in-flight references.
 * Must be called on logout or session expiry.
 */
export function clearClientCache(): void {
  cache.clear()
  inflight.clear()

  const storage = getSessionStorage()
  if (!storage) return
  try {
    const toRemove: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i)
      if (k && k.startsWith(STORAGE_PREFIX)) {
        toRemove.push(k)
      }
    }
    for (const k of toRemove) {
      storage.removeItem(k)
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Clears only the in-memory layer (leaving sessionStorage intact). Exposed for unit testing
 * reload hydration behavior.
 */
export function resetMemoryCacheForTest(): void {
  cache.clear()
  inflight.clear()
}
