import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LocaleProvider } from '@/contexts/locale-context'
import { PwaInstallBanner } from './pwa-install-banner'

describe('PwaInstallBanner', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('shows install prompt when beforeinstallprompt fires and triggers prompt on click', async () => {
    const promptMock = vi.fn().mockResolvedValue(undefined)
    const userChoice = Promise.resolve({ outcome: 'accepted' as const, platform: 'web' })

    render(
      <LocaleProvider>
        <PwaInstallBanner />
      </LocaleProvider>
    )

    expect(screen.queryByRole('button', { name: /Install app/i })).toBeNull()

    const event = new Event('beforeinstallprompt') as Event & {
      prompt: () => Promise<void>
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
    }
    event.prompt = promptMock
    event.userChoice = userChoice
    window.dispatchEvent(event)

    const installBtn = await screen.findByRole('button', { name: /Install app/i })
    fireEvent.click(installBtn)

    await waitFor(() => {
      expect(promptMock).toHaveBeenCalledTimes(1)
    })
  })

  it('stays hidden after user dismisses it', async () => {
    render(
      <LocaleProvider>
        <PwaInstallBanner />
      </LocaleProvider>
    )

    const event = new Event('beforeinstallprompt') as Event & {
      prompt: () => Promise<void>
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
    }
    event.prompt = vi.fn().mockResolvedValue(undefined)
    event.userChoice = Promise.resolve({ outcome: 'dismissed', platform: 'web' })
    window.dispatchEvent(event)

    const dismissBtn = await screen.findByRole('button', { name: /Dismiss install prompt/i })
    fireEvent.click(dismissBtn)

    expect(screen.queryByRole('button', { name: /Install app/i })).toBeNull()
    expect(window.localStorage.getItem('wingkanban_pwa_install_dismissed')).toBe('1')
  })
})
