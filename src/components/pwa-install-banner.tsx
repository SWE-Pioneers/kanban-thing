import { useEffect, useState } from 'react'
import { Download, Share, X } from 'lucide-react'
import { Button } from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'

const DISMISS_STORAGE_KEY = 'wingkanban_pwa_install_dismissed'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false
  const nav = window.navigator as Navigator & { standalone?: boolean }
  if (nav.standalone === true) return true
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(display-mode: standalone)').matches
  }
  return false
}

function isIosSafari(): boolean {
  if (typeof window === 'undefined') return false
  const ua = window.navigator.userAgent
  const isIos = /iPad|iPhone|iPod/i.test(ua)
  const isWebKit = /WebKit/i.test(ua)
  const isOtherIosBrowser = /CriOS|FxiOS|EdgiOS/i.test(ua)
  return isIos && isWebKit && !isOtherIosBrowser
}

function wasDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function markDismissed(): void {
  try {
    window.localStorage.setItem(DISMISS_STORAGE_KEY, '1')
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
}

/**
 * Subtle in-app PWA install prompt that captures Chrome/Edge `beforeinstallprompt`
 * or displays an iOS Safari "Add to Home Screen" hint when not yet installed.
 */
export function PwaInstallBanner() {
  const { messages } = useI18n()
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [showIosHint, setShowIosHint] = useState(false)
  const [dismissed, setDismissed] = useState(() => wasDismissed() || isStandaloneMode())

  useEffect(() => {
    if (dismissed || isStandaloneMode()) return

    if (isIosSafari()) {
      setShowIosHint(true)
      return
    }

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault()
      setDeferredPrompt(event as BeforeInstallPromptEvent)
    }

    const handleAppInstalled = () => {
      setDeferredPrompt(null)
      setShowIosHint(false)
      setDismissed(true)
    }

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
    window.addEventListener('appinstalled', handleAppInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
      window.removeEventListener('appinstalled', handleAppInstalled)
    }
  }, [dismissed])

  if (dismissed || (!deferredPrompt && !showIosHint)) {
    return null
  }

  const handleDismiss = () => {
    markDismissed()
    setDeferredPrompt(null)
    setShowIosHint(false)
    setDismissed(true)
  }

  const handleInstall = async () => {
    if (!deferredPrompt) return
    await deferredPrompt.prompt()
    const choice = await deferredPrompt.userChoice
    setDeferredPrompt(null)
    if (choice.outcome === 'accepted') {
      setDismissed(true)
    }
  }

  return (
    <aside
      aria-label={messages.pwa.installTitle}
      className="fixed bottom-4 end-4 z-40 w-[calc(100vw-2rem)] max-w-sm rounded-panel border border-subtle bg-surface-raised p-3.5 shadow-modal"
    >
      <div className="flex items-start gap-3">
        <img
          src="/brand/wing-badge.png"
          alt="WingCo"
          className="size-9 shrink-0 rounded-control object-cover shadow-sm"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-semibold text-fg">{messages.pwa.installTitle}</p>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label={messages.pwa.dismissLabel}
              className="focus-ring -me-1 -mt-1 rounded-control p-1 text-muted hover:bg-surface hover:text-fg"
            >
              <X className="size-4" />
            </button>
          </div>
          <p className="mt-0.5 text-xs text-muted">
            {showIosHint ? messages.pwa.iosHint : messages.pwa.installSubtitle}
          </p>
          {deferredPrompt ? (
            <div className="mt-2.5 flex items-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => void handleInstall()}
              >
                <Download className="size-3.5" />
                {messages.pwa.installButton}
              </Button>
            </div>
          ) : (
            <div className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-accent">
              <Share className="size-3.5" />
              <span>{messages.pwa.iosHint}</span>
            </div>
          )}
        </div>
      </div>
    </aside>
  )
}
