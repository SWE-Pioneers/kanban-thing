'use client'

import { Badge } from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'
import { EXPIRY_WARNING_HOURS, countdownLabel } from '@/lib/board-lifespan'

export function BoardExpirationTimer({ hoursLeft }: { hoursLeft: number }) {
  const { messages } = useI18n()

  if (hoursLeft <= 0) return <Badge variant="danger">{messages.lifespan.expired}</Badge>

  return (
    <Badge variant={hoursLeft <= EXPIRY_WARNING_HOURS ? 'danger' : 'neutral'}>
      <span className="font-mono tabular-nums">{countdownLabel(hoursLeft)}</span>
    </Badge>
  )
}
