import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '@/contexts/locale-context'
import { PwaUpdateBanner } from './pwa-update-banner'

describe('PwaUpdateBanner', () => {
  it('shows update prompt when service worker controllerchange fires after initial load', () => {
    const listeners = new Map<string, Set<() => void>>()
    const mockSw = {
      controller: {} as ServiceWorker,
      addEventListener: (type: string, fn: () => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type)!.add(fn)
      },
      removeEventListener: (type: string, fn: () => void) => {
        listeners.get(type)?.delete(fn)
      },
      getRegistration: vi.fn().mockResolvedValue(undefined),
    }

    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: mockSw,
    })

    render(
      <LocaleProvider>
        <PwaUpdateBanner />
      </LocaleProvider>
    )

    expect(screen.queryByText('Update available')).toBeNull()

    act(() => {
      for (const fn of listeners.get('controllerchange') ?? []) {
        fn()
      }
    })

    expect(screen.getByText('Update available')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reload to update' })).toBeTruthy()
  })
})
