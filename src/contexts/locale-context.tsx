import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  applyLocaleToDocument,
  detectInitialLocale,
  formatTemplate,
  getDateFnsLocale,
  getMessages,
  LOCALE_STORAGE_KEY,
  type Locale,
  type Messages,
} from '@/lib/i18n'

interface LocaleContextValue {
  locale: Locale
  dir: 'ltr' | 'rtl'
  isRtl: boolean
  messages: Messages
  dateLocale: ReturnType<typeof getDateFnsLocale>
  setLocale: (next: Locale) => void
  toggleLocale: () => void
  format: (template: string, vars?: Record<string, string | number>) => string
}

const LocaleContext = createContext<LocaleContextValue | null>(null)

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => detectInitialLocale())

  useEffect(() => {
    applyLocaleToDocument(locale)
  }, [locale])

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next)
    applyLocaleToDocument(next)
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next)
    } catch {
      /* ignore storage errors */
    }
  }, [])

  const toggleLocale = useCallback(() => {
    setLocale(locale === 'ar' ? 'en' : 'ar')
  }, [locale, setLocale])

  const value = useMemo<LocaleContextValue>(
    () => ({
      locale,
      dir: locale === 'ar' ? 'rtl' : 'ltr',
      isRtl: locale === 'ar',
      messages: getMessages(locale),
      dateLocale: getDateFnsLocale(locale),
      setLocale,
      toggleLocale,
      format: formatTemplate,
    }),
    [locale, setLocale, toggleLocale]
  )

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
}

export function useI18n(): LocaleContextValue {
  const ctx = useContext(LocaleContext)
  if (ctx) return ctx

  // Safe fallback for isolated unit tests that render components without LocaleProvider.
  const locale = detectInitialLocale()
  return {
    locale,
    dir: locale === 'ar' ? 'rtl' : 'ltr',
    isRtl: locale === 'ar',
    messages: getMessages(locale),
    dateLocale: getDateFnsLocale(locale),
    setLocale: () => {},
    toggleLocale: () => {},
    format: formatTemplate,
  }
}
