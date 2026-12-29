import { format } from 'date-fns'
import { formatTemplate, getDateFnsLocale, getMessages } from '@/lib/i18n'

export const LIFESPAN_OPTIONS = [0, 14, 28, 60]
export const DEFAULT_LIFESPAN_DAYS = 0
export const EXPIRY_WARNING_HOURS = 24 * 7

export const lifespanOptionLabel = (days: number) => {
  const messages = getMessages()
  return days === 0
    ? messages.lifespan.permanent
    : formatTemplate(messages.lifespan.daysOption, { days })
}

export const formatExpiryDate = (date: Date) =>
  format(date, 'd MMMM yyyy', { locale: getDateFnsLocale() })

export const expiryDateFor = (days: number) =>
  days <= 0
    ? getMessages().lifespan.never
    : formatExpiryDate(new Date(Date.now() + days * 86400000))

export const daysUntil = (expiresAt: string) =>
  Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 86400000))

const wholeMinutes = (hoursLeft: number) => Math.max(1, Math.round(hoursLeft * 60))

export const countdownLabel = (hoursLeft: number) => {
  const messages = getMessages()
  if (hoursLeft < 1) {
    return formatTemplate(messages.lifespan.minutesLeft, {
      minutes: wholeMinutes(hoursLeft),
    })
  }
  const hours = Math.round(hoursLeft)
  if (hours < 24) {
    return formatTemplate(messages.lifespan.hoursLeft, { hours })
  }
  return `${formatTemplate(messages.lifespan.daysLeft, { days: Math.floor(hours / 24) })} ${formatTemplate(messages.lifespan.hoursLeft, { hours: hours % 24 })}`
}

export const expiryWarningText = (hoursLeft: number) => {
  const messages = getMessages()
  if (hoursLeft <= 0) return messages.lifespan.warningExpired
  if (hoursLeft < 1) {
    const minutes = wholeMinutes(hoursLeft)
    const unit = minutes === 1 ? messages.lifespan.minuteSingular : messages.lifespan.minutePlural
    return formatTemplate(messages.lifespan.warningMinutes, { count: minutes, unit })
  }
  const hours = Math.round(hoursLeft)
  const unit = hours === 1 ? messages.lifespan.hourSingular : messages.lifespan.hourPlural
  return formatTemplate(messages.lifespan.warningHours, { count: hours, unit })
}
