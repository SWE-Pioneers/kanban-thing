import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { useI18n } from '@/contexts/locale-context'
import { cn } from '@/lib/utils'
import { formatCardLinkDisplay } from '@shared/links'

interface LinkCopyButtonProps {
  url: string
  label: string
  compact?: boolean
  className?: string
}

export function LinkCopyButton({
  url,
  label,
  compact = false,
  className,
}: LinkCopyButtonProps) {
  const { messages } = useI18n()
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)
  const destination = formatCardLinkDisplay(url)

  useEffect(() => {
    setCopied(false)
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [url])

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    []
  )

  const handleCopy = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    void navigator.clipboard?.writeText(destination)
    setCopied(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setCopied(false)
      timerRef.current = null
    }, 1800)
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      onPointerDown={(e) => e.stopPropagation()}
      aria-label={copied ? `${messages.common.copied}: ${label}` : `${messages.common.copy}: ${label}`}
      title={copied ? messages.common.copied : `${messages.common.copy}: ${destination}`}
      className={cn(
        'focus-ring inline-flex shrink-0 items-center justify-center rounded-tag text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-fg',
        compact ? 'size-5' : 'size-7 rounded-control border border-subtle bg-surface hover:border-strong',
        copied && 'text-accent',
        className
      )}
    >
      {copied ? (
        <Check aria-hidden className={compact ? 'size-2.5' : 'size-3.5'} />
      ) : (
        <Copy aria-hidden className={compact ? 'size-2.5' : 'size-3.5'} />
      )}
    </button>
  )
}
