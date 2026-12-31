'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { IconButton } from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'
import { cn } from '@/lib/utils'

export interface HorizontalScrollState {
  canScrollLeft: boolean
  canScrollRight: boolean
}

export function getHorizontalScrollState(
  element: Pick<HTMLElement, 'clientWidth' | 'scrollLeft' | 'scrollWidth'>,
  isRtl = false
): HorizontalScrollState {
  const maxScrollLeft = Math.max(0, element.scrollWidth - element.clientWidth)
  const offset = isRtl ? Math.abs(element.scrollLeft) : element.scrollLeft

  return {
    canScrollLeft: offset > 1,
    canScrollRight: offset < maxScrollLeft - 1,
  }
}

interface HorizontalScrollAreaProps {
  'aria-label': string
  children: ReactNode
  className?: string
  viewportClassName?: string
}

export function HorizontalScrollArea({
  'aria-label': ariaLabel,
  children,
  className,
  viewportClassName,
}: HorizontalScrollAreaProps) {
  const { isRtl, messages } = useI18n()
  const viewportRef = useRef<HTMLDivElement>(null)
  const [scrollState, setScrollState] = useState<HorizontalScrollState>({
    canScrollLeft: false,
    canScrollRight: false,
  })
  const hintId = `${useId().replace(/:/g, '')}-horizontal-scroll-hint`

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return

    const updateScrollState = () => setScrollState(getHorizontalScrollState(viewport, isRtl))
    updateScrollState()
    viewport.addEventListener('scroll', updateScrollState, { passive: true })

    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateScrollState)
    resizeObserver?.observe(viewport)

    const mutationObserver =
      typeof MutationObserver === 'undefined' ? null : new MutationObserver(updateScrollState)
    mutationObserver?.observe(viewport, { childList: true, subtree: true })

    return () => {
      viewport.removeEventListener('scroll', updateScrollState)
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
    }
  }, [isRtl])

  const scrollBy = (direction: -1 | 1) => {
    const viewport = viewportRef.current
    if (!viewport) return

    const sign = isRtl ? -direction : direction
    viewport.scrollBy({
      left: sign * Math.max(viewport.clientWidth * 0.8, 280),
      behavior: 'smooth',
    })
  }

  const { canScrollLeft, canScrollRight } = scrollState
  const hasNavigation = canScrollLeft || canScrollRight

  return (
    <div className={cn('relative min-h-0 min-w-0 flex-1', className)}>
      <div
        ref={viewportRef}
        data-horizontal-scroll
        role="region"
        aria-label={ariaLabel}
        aria-describedby={hintId}
        tabIndex={0}
        className={cn(
          'h-full min-w-0 snap-x snap-proximity overflow-x-auto overscroll-x-contain scrollbar-thin sm:snap-none',
          viewportClassName
        )}
      >
        {children}
      </div>

      <p id={hintId} className="sr-only">
        Scroll horizontally to see all columns. You can also use the previous and next controls
        when they are available.
      </p>

      {canScrollRight && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 end-0 w-16 bg-gradient-to-l rtl:bg-gradient-to-r from-canvas to-transparent"
        />
      )}

      {hasNavigation && (
        <div
          role="group"
          aria-label="Horizontal board navigation"
          className="pointer-events-none absolute inset-x-2 bottom-2 z-10 flex items-end justify-between sm:inset-x-3 sm:bottom-3"
        >
          {canScrollLeft ? (
            <IconButton
              label={messages.board.scrollLeft}
              size="sm"
              variant="secondary"
              className="pointer-events-auto border border-subtle bg-surface-raised/95 shadow-popover"
              icon={<ArrowLeft className="rtl:rotate-180" />}
              onClick={() => scrollBy(-1)}
            />
          ) : (
            <span aria-hidden />
          )}

          {canScrollRight ? (
            <div className="pointer-events-auto flex items-center gap-1 rounded-control border border-subtle bg-surface-raised/95 p-0.5 shadow-popover sm:p-1">
              <span className="hidden px-1.5 text-2xs font-medium text-muted max-sm:inline">
                {messages.board.moreColumns}
              </span>
              <IconButton
                label={messages.board.scrollRight}
                size="sm"
                variant="secondary"
                icon={<ArrowRight className="rtl:rotate-180" />}
                onClick={() => scrollBy(1)}
              />
            </div>
          ) : (
            <span aria-hidden />
          )}
        </div>
      )}
    </div>
  )
}
