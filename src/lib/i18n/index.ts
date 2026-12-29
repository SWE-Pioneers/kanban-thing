import { ar as dateAr, enUS as dateEn } from 'date-fns/locale'
import { ar } from './ar'
import { en, type Messages } from './en'

export type Locale = 'en' | 'ar'
export type { Messages }

export const LOCALE_STORAGE_KEY = 'kanbanthing.locale'

export const DICTIONARIES: Record<Locale, Messages> = { en, ar }

export function detectInitialLocale(): Locale {
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY)
      if (stored === 'ar' || stored === 'en') return stored
    } catch {
      /* ignore storage errors */
    }
    const lang = window.navigator?.language?.toLowerCase() ?? ''
    if (lang.startsWith('ar')) return 'ar'
  }
  if (typeof document !== 'undefined') {
    const docLang = document.documentElement.getAttribute('lang')?.toLowerCase()
    if (docLang === 'ar') return 'ar'
  }
  return 'en'
}

export function getActiveLocale(): Locale {
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.getAttribute('data-locale')
    if (attr === 'ar' || attr === 'en') return attr
  }
  return detectInitialLocale()
}

export function applyLocaleToDocument(locale: Locale) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.setAttribute('lang', locale)
  root.setAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr')
  root.setAttribute('data-locale', locale)
}

export function getDateFnsLocale(locale: Locale = getActiveLocale()) {
  return locale === 'ar' ? dateAr : dateEn
}

export function formatTemplate(
  template: string,
  vars?: Record<string, string | number>
): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (match, key) =>
    key in vars ? String(vars[key]) : match
  )
}

export function getMessages(locale: Locale = getActiveLocale()): Messages {
  return DICTIONARIES[locale]
}
