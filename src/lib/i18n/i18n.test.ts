import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { en } from './en'
import { ar } from './ar'
import {
  applyLocaleToDocument,
  detectInitialLocale,
  LOCALE_STORAGE_KEY,
} from './index'
import { LocaleProvider } from '@/contexts/locale-context'
import ViewSwitcher from '@/components/view-switcher'
import { LanguageToggle } from '@/components/language-toggle'
import { columnKeyboardTargetId } from '@/components/board/dnd'

type LeafMap = Record<string, string | readonly string[]>

function flattenMessages(obj: unknown, prefix = ''): LeafMap {
  const result: LeafMap = {}
  if (!obj || typeof obj !== 'object') return result

  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    const fullKey = prefix ? `${prefix}.${key}` : key
    if (Array.isArray(value)) {
      result[fullKey] = value
    } else if (value && typeof value === 'object') {
      Object.assign(result, flattenMessages(value, fullKey))
    } else if (typeof value === 'string') {
      result[fullKey] = value
    }
  }
  return result
}

function extractPlaceholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
}

describe('i18n dictionaries & RTL behavior', () => {
  const originalLang = navigator.language

  beforeEach(() => {
    window.localStorage.clear()
    document.documentElement.removeAttribute('lang')
    document.documentElement.removeAttribute('dir')
    document.documentElement.removeAttribute('data-locale')
    Object.defineProperty(window.navigator, 'language', {
      configurable: true,
      value: 'en-US',
    })
  })

  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    Object.defineProperty(window.navigator, 'language', {
      configurable: true,
      value: originalLang,
    })
  })

  it('has 100% key parity and {placeholder} parity between en and ar', () => {
    const enLeaves = flattenMessages(en)
    const arLeaves = flattenMessages(ar)

    const enKeys = Object.keys(enLeaves).sort()
    const arKeys = Object.keys(arLeaves).sort()

    expect(arKeys).toEqual(enKeys)

    for (const key of enKeys) {
      const enVal = enLeaves[key]
      const arVal = arLeaves[key]

      if (Array.isArray(enVal)) {
        expect(Array.isArray(arVal)).toBe(true)
        expect((arVal as readonly string[]).length).toBe(enVal.length)
      } else {
        expect(typeof enVal).toBe('string')
        expect(typeof arVal).toBe('string')
        expect((arVal as string).trim().length).toBeGreaterThan(0)
        expect(extractPlaceholders(arVal as string)).toEqual(
          extractPlaceholders(enVal as string)
        )
      }
    }
  })

  it('detectInitialLocale detects ar-LY, en-US, and respects localStorage override', () => {
    Object.defineProperty(window.navigator, 'language', {
      configurable: true,
      value: 'ar-LY',
    })
    expect(detectInitialLocale()).toBe('ar')

    Object.defineProperty(window.navigator, 'language', {
      configurable: true,
      value: 'en-US',
    })
    expect(detectInitialLocale()).toBe('en')

    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'ar')
    expect(detectInitialLocale()).toBe('ar')

    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'en')
    Object.defineProperty(window.navigator, 'language', {
      configurable: true,
      value: 'ar-LY',
    })
    expect(detectInitialLocale()).toBe('en')
  })

  it('applyLocaleToDocument sets lang, dir, and data-locale attributes', () => {
    applyLocaleToDocument('ar')
    expect(document.documentElement.getAttribute('lang')).toBe('ar')
    expect(document.documentElement.getAttribute('dir')).toBe('rtl')
    expect(document.documentElement.getAttribute('data-locale')).toBe('ar')

    applyLocaleToDocument('en')
    expect(document.documentElement.getAttribute('lang')).toBe('en')
    expect(document.documentElement.getAttribute('dir')).toBe('ltr')
    expect(document.documentElement.getAttribute('data-locale')).toBe('en')
  })

  it('columnKeyboardTargetId flips ArrowLeft (+1) and ArrowRight (-1) in RTL', () => {
    const columns = ['todo', 'doing', 'done']

    expect(columnKeyboardTargetId(columns, 'doing', 'ArrowLeft', true)).toBe('done')
    expect(columnKeyboardTargetId(columns, 'doing', 'ArrowRight', true)).toBe('todo')
    expect(columnKeyboardTargetId(columns, 'done', 'ArrowLeft', true)).toBeNull()
    expect(columnKeyboardTargetId(columns, 'todo', 'ArrowRight', true)).toBeNull()
  })

  it('renders LocaleProvider + ViewSwitcher + LanguageToggle and switches to Arabic RTL', () => {
    const onViewChange = vi.fn()

    render(
      React.createElement(
        LocaleProvider,
        null,
        React.createElement(ViewSwitcher, {
          currentView: 'kanban',
          onViewChange,
          boardId: 'board-1',
        }),
        React.createElement(LanguageToggle, null)
      )
    )

    expect(document.documentElement.getAttribute('dir')).toBe('ltr')

    const toggleBtn = screen.getByRole('button', { name: 'عربي (Switch to Arabic)' })
    fireEvent.click(toggleBtn)

    expect(document.documentElement.getAttribute('dir')).toBe('rtl')
    expect(document.documentElement.getAttribute('lang')).toBe('ar')

    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
      'اللوحة',
      'التقويم',
      'الخط الزمني',
      'النبض',
      'الملاحظات',
    ])
  })
})
