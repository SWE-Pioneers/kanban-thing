import { Languages } from 'lucide-react'
import { Button } from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'

export function LanguageToggle({ className }: { className?: string }) {
  const { locale, messages, toggleLocale } = useI18n()
  const switchHint =
    locale === 'ar' ? messages.common.switchToEnglish : messages.common.switchToArabic

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={toggleLocale}
      title={switchHint}
      aria-label={`${messages.common.languageLabel} (${switchHint})`}
      className={className}
    >
      <Languages aria-hidden className="size-3.5" />
      <span className="font-medium">{messages.common.languageLabel}</span>
    </Button>
  )
}
