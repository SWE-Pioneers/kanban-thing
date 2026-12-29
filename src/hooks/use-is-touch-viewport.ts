import { useEffect, useState } from 'react'

const TOUCH_VIEWPORT_QUERY = '(max-width: 639px), (pointer: coarse)'

export function useIsTouchViewport(): boolean {
  const [isTouch, setIsTouch] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia(TOUCH_VIEWPORT_QUERY).matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia(TOUCH_VIEWPORT_QUERY)
    const update = () => setIsTouch(media.matches)
    update()

    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', update)
      return () => media.removeEventListener('change', update)
    }

    media.addListener(update)
    return () => media.removeListener(update)
  }, [])

  return isTouch
}
