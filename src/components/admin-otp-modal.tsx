import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, RefreshCw, ShieldCheck } from 'lucide-react'
import { Badge, Button, Modal, ModalFooter } from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import { fetchAdminOtps } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import type { AdminOtpItem } from '@/types'

interface AdminOtpModalProps {
  open: boolean
  onClose: () => void
}

function formatCountdown(
  expiresAt: string,
  nowMs: number,
  expiredLabel: string,
  expiresInMinTemplate: string
): { label: string; expired: boolean } {
  const diff = new Date(expiresAt).getTime() - nowMs
  if (Number.isNaN(diff) || diff <= 0) {
    return { label: expiredLabel, expired: true }
  }
  const totalSeconds = Math.floor(diff / 1000)
  const minutes = Math.max(1, Math.ceil(totalSeconds / 60))
  return {
    label: expiresInMinTemplate.replace('{minutes}', String(minutes)),
    expired: false,
  }
}

export function AdminOtpModal({ open, onClose }: AdminOtpModalProps) {
  const { user } = useAuth()
  const { messages, locale } = useI18n()
  const [otps, setOtps] = useState<AdminOtpItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const isAdmin = user?.role === 'admin'

  const loadOtps = useCallback(async () => {
    if (!isAdmin) return
    setLoading(true)
    setError('')
    try {
      const result = await fetchAdminOtps()
      setOtps(result.otps)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load verification codes.')
    } finally {
      setLoading(false)
    }
  }, [isAdmin])

  useEffect(() => {
    if (!open || !isAdmin) return
    void loadOtps()
  }, [open, isAdmin, loadOtps])

  useEffect(() => {
    if (!open) return
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [open])

  if (!isAdmin) return null

  const handleCopy = async (item: AdminOtpItem) => {
    try {
      await navigator.clipboard.writeText(item.code)
      setCopiedId(item.id)
      window.setTimeout(() => {
        setCopiedId((current) => (current === item.id ? null : current))
      }, 2000)
    } catch {
      setError('Could not copy to clipboard.')
    }
  }

  const activeOtps = otps.filter(
    (item) => !item.consumed_at && new Date(item.expires_at).getTime() > nowMs
  )
  const historyOtps = otps.filter(
    (item) => Boolean(item.consumed_at) || new Date(item.expires_at).getTime() <= nowMs
  )

  const renderItem = (item: AdminOtpItem, active: boolean) => {
    const countdown = formatCountdown(
      item.expires_at,
      nowMs,
      messages.auth.expiredStatus,
      messages.auth.expiresInMin
    )
    const statusLabel = item.consumed_at
      ? messages.auth.usedStatus
      : countdown.expired
        ? messages.auth.expiredStatus
        : messages.auth.pendingStatus
    const isCopied = copiedId === item.id

    return (
      <li
        key={item.id}
        className={cn(
          'min-w-0 rounded-card border border-subtle bg-surface p-3',
          !active && 'opacity-70'
        )}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="min-w-0 break-words text-sm font-medium text-fg">{item.name}</span>
              <Badge variant={active ? 'accent' : 'neutral'}>{statusLabel}</Badge>
              <Badge variant="neutral">{item.purpose}</Badge>
            </div>
            <div className="flex flex-col gap-0.5 text-xs text-muted sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-1.5">
              <span dir="ltr" className="w-fit font-mono text-fg">
                {item.phone}
              </span>
              <span aria-hidden className="hidden text-subtle sm:inline">
                &middot;
              </span>
              <span dir="ltr" title={item.email} className="min-w-0 truncate">
                {item.email}
              </span>
            </div>
            <p className="text-2xs text-subtle">
              {item.consumed_at
                ? new Date(item.consumed_at).toLocaleTimeString(
                    locale === 'ar' ? 'ar' : undefined,
                    { hour: '2-digit', minute: '2-digit' }
                  )
                : countdown.label}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-subtle pt-2.5 sm:justify-end sm:border-t-0 sm:pt-0">
            <span
              dir="ltr"
              data-testid={`admin-otp-code-${item.id}`}
              className="rounded-control border border-subtle bg-surface-raised px-2.5 py-1 font-mono text-lg font-bold tracking-[0.2em] text-fg tabular-nums"
            >
              {item.code}
            </span>
            <Button
              type="button"
              size="sm"
              variant={isCopied ? 'primary' : 'secondary'}
              onClick={() => void handleCopy(item)}
              aria-label={`${messages.common.copy} ${item.name}`}
            >
              {isCopied ? <Check /> : <Copy />}
              {isCopied ? messages.common.copied : messages.common.copy}
            </Button>
          </div>
        </div>
      </li>
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={messages.auth.adminOtps}
      description={messages.auth.adminOtpsDesc}
      size="md"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-muted">
            <ShieldCheck aria-hidden className="size-4 text-accent" />
            <span>
              {activeOtps.length} · {messages.auth.pendingStatus}
            </span>
          </div>
          <Button type="button" size="sm" variant="ghost" onClick={() => void loadOtps()} disabled={loading}>
            <RefreshCw className={cn(loading && 'animate-spin')} />
            {messages.common.refresh}
          </Button>
        </div>

        {error && (
          <p role="alert" className="rounded-control border border-danger bg-danger-soft px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}

        {!loading && otps.length === 0 && (
          <div className="rounded-card border border-dashed border-subtle bg-surface px-4 py-6 text-center text-xs text-subtle">
            {messages.auth.noOtpRequests}
          </div>
        )}

        {activeOtps.length > 0 && (
          <section aria-label={messages.auth.pendingStatus} className="space-y-2">
            <h2 className="text-2xs font-medium uppercase tracking-wide text-muted">
              {messages.auth.pendingStatus}
            </h2>
            <ul className="space-y-2">{activeOtps.map((item) => renderItem(item, true))}</ul>
          </section>
        )}

        {historyOtps.length > 0 && (
          <section aria-label={messages.auth.usedStatus} className="space-y-2">
            <h2 className="text-2xs font-medium uppercase tracking-wide text-subtle">
              {messages.auth.usedStatus} / {messages.auth.expiredStatus}
            </h2>
            <ul className="space-y-2">{historyOtps.map((item) => renderItem(item, false))}</ul>
          </section>
        )}
      </div>

      <ModalFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {messages.common.close}
        </Button>
      </ModalFooter>
    </Modal>
  )
}
