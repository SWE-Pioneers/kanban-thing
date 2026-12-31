import { useCallback, useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/api-client'
import {
  boardPassword,
  forgetBoardPassword,
  rememberBoardPassword,
  type WriteResult,
} from '@/lib/board-writes'
import { getCached, invalidateCache, setCached } from '@/lib/client-cache'

const BOARD_AUTH_CACHE_TTL_MS = 5 * 60_000

interface CachedBoardAuth {
  requiresPassword: boolean
  authenticated: boolean
}

function fingerprintPassword(value: string): string {
  if (!value) return 'nopwd'
  // Non-reversible FNV-1a 32-bit digest so raw board passwords never appear in sessionStorage keys
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return `pwd:${(hash >>> 0).toString(16)}`
}

function authCacheKey(boardId: string, authKey: string | null | undefined, storedPwd: string): string {
  return `board-auth:${boardId}:${authKey ?? 'anon'}:${fingerprintPassword(storedPwd)}`
}

function readCachedBoardAuth(
  boardId: string | null,
  authKey: string | null | undefined
): CachedBoardAuth | null {
  if (!boardId) return null
  const stored = boardPassword(boardId)
  const hit = getCached<CachedBoardAuth>(authCacheKey(boardId, authKey, stored), BOARD_AUTH_CACHE_TTL_MS)
  return hit?.fresh ? hit.data : null
}

export function useBoardAuth(boardId: string | null, authKey?: string | null) {
  const initialCached = readCachedBoardAuth(boardId, authKey)
  const [isAuthenticated, setIsAuthenticated] = useState(() => initialCached?.authenticated ?? false)
  const [isLoading, setIsLoading] = useState(() => (boardId ? initialCached === null : false))
  const [checkFailed, setCheckFailed] = useState(false)
  const [requiresPassword, setRequiresPassword] = useState<boolean | null>(
    () => initialCached?.requiresPassword ?? (boardId ? null : false)
  )
  const client = useMemo(createClient, [])

  useEffect(() => {
    let cancelled = false

    const checkAuth = async () => {
      if (!boardId) {
        setRequiresPassword(false)
        setIsLoading(false)
        return
      }

      const stored = boardPassword(boardId)
      const cacheKey = authCacheKey(boardId, authKey, stored)
      const cached = getCached<CachedBoardAuth>(cacheKey, BOARD_AUTH_CACHE_TTL_MS)
      if (cached && cached.fresh) {
        setRequiresPassword(cached.data.requiresPassword)
        setIsAuthenticated(cached.data.authenticated)
        setCheckFailed(false)
        setIsLoading(false)
        return
      }

      setIsLoading(true)
      setCheckFailed(false)

      try {
        const { data: needsPassword, error } = await client.rpc('board_requires_password', {
          board_id_param: boardId,
        })
        if (cancelled) return

        if (error) {
          console.error('Error checking board auth:', error)
          setRequiresPassword(null)
          setCheckFailed(true)
          setIsAuthenticated(false)
          setIsLoading(false)
          return
        }

        // null means the board does not exist or is forbidden/passwordless: let board_read report
        // not-found or forbidden instead of showing a password form nobody can unlock.
        if (needsPassword !== true) {
          forgetBoardPassword(boardId)
          setCached<CachedBoardAuth>(authCacheKey(boardId, authKey, ''), {
            requiresPassword: false,
            authenticated: true,
          })
          setRequiresPassword(false)
          setIsAuthenticated(true)
          setIsLoading(false)
          return
        }

        setRequiresPassword(true)
        if (!stored) {
          setCached<CachedBoardAuth>(cacheKey, {
            requiresPassword: true,
            authenticated: false,
          })
          setIsAuthenticated(false)
          setIsLoading(false)
          return
        }

        const { data: status } = await client.rpc('board_check_password', {
          board_id_param: boardId,
          password_attempt: stored,
        })
        if (cancelled) return

        if (status === 'wrong_password') {
          forgetBoardPassword(boardId)
          invalidateCache(`board-auth:${boardId}:`)
        } else if (status === 'ok') {
          setCached<CachedBoardAuth>(cacheKey, {
            requiresPassword: true,
            authenticated: true,
          })
        }
        setIsAuthenticated(status === 'ok')
      } catch (error) {
        if (cancelled) return
        console.error('Error checking board auth:', error)
        setRequiresPassword(null)
        setIsAuthenticated(false)
      }

      setIsLoading(false)
    }

    checkAuth()
    return () => {
      cancelled = true
    }
  }, [boardId, authKey, client])

  const unlock = useCallback(
    async (password: string): Promise<WriteResult> => {
      if (!boardId) return 'not_found'

      const { data, error } = await client.rpc('board_check_password', {
        board_id_param: boardId,
        password_attempt: password,
      })
      if (error) throw error

      const status = data as WriteResult
      if (status === 'ok') {
        rememberBoardPassword(boardId, password)
        setCached<CachedBoardAuth>(authCacheKey(boardId, authKey, password), {
          requiresPassword: true,
          authenticated: true,
        })
        setRequiresPassword(true)
        setIsAuthenticated(true)
      }
      return status
    },
    [authKey, boardId, client]
  )

  const lock = useCallback(() => {
    if (boardId) {
      forgetBoardPassword(boardId)
      invalidateCache(`board-auth:${boardId}:`)
    }
    setCheckFailed(false)
    setIsAuthenticated(false)
  }, [boardId])

  const setPasswordRequired = useCallback(
    (required: boolean) => {
      if (boardId) {
        invalidateCache(`board-auth:${boardId}:`)
      }
      setRequiresPassword(required)
    },
    [boardId]
  )

  return {
    isAuthenticated,
    isLoading,
    checkFailed,
    requiresPassword,
    unlock,
    lock,
    setPasswordRequired,
  }
}
