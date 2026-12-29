import { useCallback, useEffect, useRef } from 'react'

export interface UseLongPressOptions {
  onLongPress: () => void
  disabled?: boolean
  delay?: number
}

export interface LongPressHandlers {
  onTouchStart: (e: React.TouchEvent) => void
  onTouchMove: (e: React.TouchEvent) => void
  onTouchEnd: () => void
  onTouchCancel: () => void
  onContextMenu: (e: React.MouseEvent) => void
  onClickCapture: (e: React.MouseEvent) => void
}

const MOVE_THRESHOLD_PX = 8

export function useLongPress({
  onLongPress,
  disabled = false,
  delay = 450,
}: UseLongPressOptions): LongPressHandlers {
  const timerRef = useRef<number | null>(null)
  const resetClickTimerRef = useRef<number | null>(null)
  const startPointRef = useRef<{ x: number; y: number } | null>(null)
  const touchActiveRef = useRef(false)
  const triggeredRef = useRef(false)
  const onLongPressRef = useRef(onLongPress)
  onLongPressRef.current = onLongPress

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const clearResetClickTimer = useCallback(() => {
    if (resetClickTimerRef.current !== null) {
      window.clearTimeout(resetClickTimerRef.current)
      resetClickTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      clearTimer()
      clearResetClickTimer()
    }
  }, [clearTimer, clearResetClickTimer])

  const onTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (disabled || e.touches.length !== 1) return

      clearTimer()
      clearResetClickTimer()
      triggeredRef.current = false
      touchActiveRef.current = true

      const touch = e.touches[0]
      startPointRef.current = { x: touch.clientX, y: touch.clientY }

      timerRef.current = window.setTimeout(() => {
        timerRef.current = null
        triggeredRef.current = true
        touchActiveRef.current = false
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(12)
          } catch {
            // Ignore vibration failures in restricted contexts
          }
        }
        onLongPressRef.current()
        resetClickTimerRef.current = window.setTimeout(() => {
          triggeredRef.current = false
          resetClickTimerRef.current = null
        }, 400)
      }, delay)
    },
    [clearResetClickTimer, clearTimer, delay, disabled]
  )

  const onTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (timerRef.current === null || !startPointRef.current || e.touches.length === 0) return
      const touch = e.touches[0]
      const dx = touch.clientX - startPointRef.current.x
      const dy = touch.clientY - startPointRef.current.y
      if (Math.hypot(dx, dy) > MOVE_THRESHOLD_PX) {
        clearTimer()
        touchActiveRef.current = false
      }
    },
    [clearTimer]
  )

  const endTouch = useCallback(() => {
    clearTimer()
    touchActiveRef.current = false
    startPointRef.current = null
  }, [clearTimer])

  const onContextMenu = useCallback((e: React.MouseEvent) => {
    if (touchActiveRef.current || triggeredRef.current) {
      e.preventDefault()
    }
  }, [])

  const onClickCapture = useCallback(
    (e: React.MouseEvent) => {
      if (!triggeredRef.current) return
      e.preventDefault()
      e.stopPropagation()
      triggeredRef.current = false
      clearResetClickTimer()
    },
    [clearResetClickTimer]
  )

  return {
    onTouchStart,
    onTouchMove,
    onTouchEnd: endTouch,
    onTouchCancel: endTouch,
    onContextMenu,
    onClickCapture,
  }
}
