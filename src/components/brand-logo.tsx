import { cn } from '@/lib/utils'
import { useI18n } from '@/contexts/locale-context'

export function BrandLogo({
  size = 'sm',
  className,
}: {
  size?: 'sm' | 'lg'
  className?: string
}) {
  const { messages } = useI18n()
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <img
        src="/brand/wing-badge.png"
        alt="WingCo"
        className={cn(
          'shrink-0 rounded-tag object-cover shadow-sm',
          size === 'lg' ? 'size-9' : 'size-5'
        )}
      />
      <span
        className={cn(
          'font-semibold tracking-tight text-fg',
          size === 'lg' ? 'text-xl' : 'text-sm'
        )}
      >
        {messages.common.brand}
      </span>
    </span>
  )
}
