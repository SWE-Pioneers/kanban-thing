'use client'

import { useEffect, useRef } from 'react'
import { boardPassword } from '@/lib/board-writes'

const PING_INTERVAL_MS = 25_000
const DEBOUNCE_MS = 120
const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10000]

export interface UseBoardRealtimeOptions {
  boardId: string | null
  enabled: boolean
  onBoardUpdated: () => void
}

export function useBoardRealtime({
  boardId,
  enabled,
  onBoardUpdated,
}: UseBoardRealtimeOptions) {
  const onBoardUpdatedRef = useRef(onBoardUpdated)
  onBoardUpdatedRef.current = onBoardUpdated

  useEffect(() => {
    if (!enabled || !boardId || typeof window === 'undefined') return

    let disposed = false
    let ws: WebSocket | null = null
    let pingTimer: ReturnType<typeof setInterval> | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    let attempt = 0

    const clearPing = () => {
      if (pingTimer !== null) {
        clearInterval(pingTimer)
        pingTimer = null
      }
    }

    const clearReconnect = () => {
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
    }

    const clearDebounce = () => {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer)
        debounceTimer = null
      }
    }

    const scheduleUpdate = () => {
      clearDebounce()
      debounceTimer = setTimeout(() => {
        debounceTimer = null
        if (!disposed) {
          onBoardUpdatedRef.current()
        }
      }, DEBOUNCE_MS)
    }

    const buildWsUrl = () => {
      const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      const base = `${wsProtocol}//${window.location.host}/api/boards/${encodeURIComponent(boardId)}/ws`
      const pwd = boardPassword(boardId)
      return pwd ? `${base}?password=${encodeURIComponent(pwd)}` : base
    }

    const scheduleReconnect = () => {
      if (disposed) return
      clearReconnect()
      const delay = RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)]
      attempt += 1
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        connect()
      }, delay)
    }

    const connect = () => {
      if (disposed) return
      clearPing()

      let socket: WebSocket
      try {
        socket = new WebSocket(buildWsUrl())
      } catch {
        scheduleReconnect()
        return
      }

      ws = socket

      socket.onopen = () => {
        if (disposed) {
          socket.close()
          return
        }
        attempt = 0
        clearPing()
        pingTimer = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send('ping')
          }
        }, PING_INTERVAL_MS)
      }

      socket.onmessage = (event) => {
        if (disposed || typeof event.data !== 'string') return
        try {
          const parsed = JSON.parse(event.data) as { type?: unknown } | null
          if (parsed && typeof parsed === 'object' && parsed.type === 'board_updated') {
            scheduleUpdate()
          }
        } catch {
          // Ignore non-JSON frames such as pong
        }
      }

      socket.onerror = () => {
        // onclose handles reconnect
      }

      socket.onclose = () => {
        clearPing()
        if (ws === socket) {
          ws = null
        }
        if (!disposed) {
          scheduleReconnect()
        }
      }
    }

    const handleFocus = () => {
      if (!disposed) {
        onBoardUpdatedRef.current()
      }
    }

    const handleVisibilityChange = () => {
      if (!disposed && document.visibilityState === 'visible') {
        onBoardUpdatedRef.current()
      }
    }

    connect()
    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      disposed = true
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      clearPing()
      clearReconnect()
      clearDebounce()
      if (ws) {
        ws.onopen = null
        ws.onmessage = null
        ws.onerror = null
        ws.onclose = null
        ws.close()
        ws = null
      }
    }
  }, [boardId, enabled])
}
