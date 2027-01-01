import { useEffect, useState } from 'react'
import { RefreshCw, X } from 'lucide-react'
import { Button } from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'

const SW_UPDATE_POLL_MS = 10 * 60_000

/**
 * Listens for Service Worker updates (on mount, visibilitychange, and periodic polling)
 * and prompts the user to reload when a newer PWA version is activated.
 */
export function PwaUpdateBanner() {
  const { messages } = useI18n()
  const [updateReady, setUpdateReady] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return

    const sw = navigator.serviceWorker
    const hadController = Boolean(sw.controller)

    const onControllerChange = () => {
      if (hadController) {
        setUpdateReady(true)
        setDismissed(false)
      }
    }

    sw.addEventListener('controllerchange', onControllerChange)

    let activeReg: ServiceWorkerRegistration | undefined
    const watchRegistration = (reg: ServiceWorkerRegistration | undefined) => {
      if (!reg) return
      activeReg = reg
      if (reg.waiting && sw.controller) {
        setUpdateReady(true)
      }
      reg.addEventListener('updatefound', () => {
        const installing = reg.installing
        if (!installing) return
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && sw.controller) {
            setUpdateReady(true)
            setDismissed(false)
          }
        })
      })
    }

    void sw.getRegistration().then(watchRegistration).catch(() => {})

    const checkForUpdate = () => {
      if (document.visibilityState === 'visible') {
        void (activeReg ? Promise.resolve(activeReg) : sw.getRegistration())
          .then((reg) => reg?.update())
          .catch(() => {})
      }
    }

    document.addEventListener('visibilitychange', checkForUpdate)
    const interval = window.setInterval(checkForUpdate, SW_UPDATE_POLL_MS)

    return () => {
      sw.removeEventListener('controllerchange', onControllerChange)
      document.removeEventListener('visibilitychange', checkForUpdate)
      window.clearInterval(interval)
    }
  }, [])

  if (!updateReady || dismissed) {
    return null
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-md items-center gap-3 rounded-panel border border-accent/40 bg-surface-raised p-3 shadow-lg sm:inset-x-auto sm:end-4 sm:bottom-4"
    >
      <div className="flex size-9 shrink-0 items-center justify-center rounded-control bg-accent-soft text-accent">
        <RefreshCw aria-hidden className="size-4" />
      </div>

      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-fg">{messages.pwa.updateTitle}</p>
        <p className="mt-0.5 text-[11px] text-muted">{messages.pwa.updateSubtitle}</p>
      </div>

      <Button
        type="button"
        variant="primary"
        size="sm"
        onClick={() => window.location.reload()}
      >
        {messages.pwa.updateButton}
      </Button>

      <button
        type="button"
        aria-label={messages.pwa.dismissUpdateLabel}
        onClick={() => setDismissed(true)}
        className="focus-ring rounded-control p-1 text-subtle transition-colors hover:bg-surface-hover hover:text-fg"
      >
        <X aria-hidden className="size-4" />
      </button>
    </div>
  )
}
