import { useCallback, useEffect, useRef, useState } from 'react'
import { formatDistanceToNow } from 'date-fns'
import { Bell, BellOff, Check, MessageSquareReply, MoreHorizontal } from 'lucide-react'
import {
  ActionSheet,
  type ActionSheetItem,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
} from '@/components/ui'
import type { NoteDraft } from '@/components/notes-view'
import { useLongPress } from '@/hooks/use-long-press'
import {
  fetchBoardNotifications,
  markBoardNotificationsRead,
  markNotificationRead,
} from '@/lib/api-client'
import { dedupeFetch, getCached, invalidateCache, setCached } from '@/lib/client-cache'
import { useAuth } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import { cn } from '@/lib/utils'
import type { BoardNotification } from '@/types'

interface NotificationsBellProps {
  boardId: string
  refreshKey?: number
  canReplyWithNote?: boolean
  onReplyWithNote?: (draft: NoteDraft) => void
  onNotificationsCleared?: () => void
  onError?: (message: string) => void
}

function formatNotifTime(iso: string, dateLocale: ReturnType<typeof useI18n>['dateLocale']): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return formatDistanceToNow(date, { addSuffix: true, locale: dateLocale })
}

function NotificationRow({
  notif,
  busy,
  canReplyWithNote,
  onReply,
  onClear,
  onLongPress,
}: {
  notif: BoardNotification
  busy: boolean
  canReplyWithNote: boolean
  onReply?: () => void
  onClear: () => void
  onLongPress: () => void
}) {
  const { messages, dateLocale } = useI18n()
  const isUnread = !notif.read_at
  const hasActions = Boolean((canReplyWithNote && onReply) || isUnread)
  const longPressHandlers = useLongPress({
    onLongPress,
    disabled: !hasActions || busy,
  })

  return (
    <div
      {...longPressHandlers}
      className={cn(
        'flex items-start gap-2 px-3 py-2.5 text-start text-xs transition-colors duration-fast',
        isUnread ? 'bg-surface' : 'bg-surface-raised'
      )}
    >
      <span
        aria-label={isUnread ? messages.navbar.notifications : undefined}
        className={cn(
          'mt-1.5 size-2 shrink-0 rounded-full',
          isUnread ? 'bg-red-500' : 'bg-transparent'
        )}
      />
      <div className="min-w-0 flex-1">
        <p
          dir="auto"
          className={cn(
            'break-words text-xs leading-snug',
            isUnread ? 'font-medium text-fg' : 'text-muted'
          )}
        >
          <bdi dir="auto">{notif.message}</bdi>
        </p>
        <p className="mt-0.5 text-2xs text-subtle">
          <bdi dir="auto">{notif.actor_name}</bdi> · {formatNotifTime(notif.created_at, dateLocale)}
        </p>
      </div>

      {hasActions && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              label={messages.navbar.notifications}
              size="sm"
              icon={<MoreHorizontal />}
              disabled={busy}
              className="hidden sm:inline-flex"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" collisionPadding={8}>
            {canReplyWithNote && onReply && (
              <DropdownMenuItem onSelect={onReply}>
                <MessageSquareReply />
                {messages.navbar.replyWithNote}
              </DropdownMenuItem>
            )}
            {isUnread && (
              <DropdownMenuItem onSelect={onClear}>
                <Check />
                {messages.navbar.clearNotification}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

const NOTIFS_POLL_INTERVAL_MS = 90_000
const NOTIFS_OPEN_STALE_MS = 10_000
const NOTIFS_VISIBILITY_STALE_MS = 30_000

export function NotificationsBell({
  boardId,
  refreshKey = 0,
  canReplyWithNote = true,
  onReplyWithNote,
  onNotificationsCleared,
  onError,
}: NotificationsBellProps) {
  const { user } = useAuth()
  const { messages } = useI18n()
  const cacheKey = `notifs:${boardId}`
  const [open, setOpen] = useState(false)
  const [notifications, setNotifications] = useState<BoardNotification[]>(
    () => getCached<BoardNotification[]>(cacheKey)?.data ?? []
  )
  const [loading, setLoading] = useState(false)
  const [clearingAll, setClearingAll] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [sheetNotif, setSheetNotif] = useState<BoardNotification | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const prevRefreshKeyRef = useRef(refreshKey)

  const loadNotifications = useCallback(
    async (opts?: { force?: boolean; ttlMs?: number }) => {
      if (!user) {
        setNotifications([])
        return
      }
      const ttlMs = opts?.ttlMs ?? NOTIFS_OPEN_STALE_MS
      const cached = getCached<BoardNotification[]>(cacheKey, ttlMs)
      if (cached) {
        setNotifications(cached.data)
      }
      if (!opts?.force && cached?.fresh) {
        return
      }
      if (!cached) {
        setLoading(true)
      }
      try {
        const list = await dedupeFetch(
          cacheKey,
          async () => (await fetchBoardNotifications(boardId)).notifications,
          { ttlMs, force: opts?.force }
        )
        setNotifications(list)
      } catch {
        // Non-fatal notification fetch error
      } finally {
        setLoading(false)
      }
    },
    [boardId, cacheKey, user]
  )

  useEffect(() => {
    if (!user) return
    const refreshChanged = refreshKey !== prevRefreshKeyRef.current
    prevRefreshKeyRef.current = refreshKey

    void loadNotifications(
      refreshChanged ? { force: true } : { ttlMs: NOTIFS_OPEN_STALE_MS }
    )

    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void loadNotifications({ force: true })
    }, NOTIFS_POLL_INTERVAL_MS)

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return
      const cached = getCached<BoardNotification[]>(cacheKey, NOTIFS_VISIBILITY_STALE_MS)
      if (!cached || !cached.fresh) {
        void loadNotifications({ force: true })
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [user, boardId, cacheKey, refreshKey, loadNotifications])

  useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      if (containerRef.current?.contains(target)) return
      if (target.closest('[data-radix-popper-content-wrapper]')) return
      setOpen(false)
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }

    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  if (!user) return null

  const unreadCount = notifications.filter((n) => !n.read_at).length

  const handleToggle = () => {
    const nextOpen = !open
    setOpen(nextOpen)
    if (nextOpen) {
      void loadNotifications({ ttlMs: NOTIFS_OPEN_STALE_MS })
    }
  }

  const handleClearAll = async () => {
    if (clearingAll || unreadCount === 0) return
    setClearingAll(true)
    try {
      await markBoardNotificationsRead(boardId)
      const now = new Date().toISOString()
      setNotifications((prev) => {
        const next = prev.map((n) => (n.read_at ? n : { ...n, read_at: now }))
        setCached(cacheKey, next)
        return next
      })
      invalidateCache('switcher')
      onNotificationsCleared?.()
    } catch {
      onError?.('Could not clear board notifications.')
    } finally {
      setClearingAll(false)
    }
  }

  const handleClearOne = async (notif: BoardNotification) => {
    if (busyId === notif.id) return
    setBusyId(notif.id)
    try {
      await markNotificationRead(boardId, notif.id)
      const now = new Date().toISOString()
      setNotifications((prev) => {
        const next = prev.map((item) =>
          item.id === notif.id ? { ...item, read_at: now } : item
        )
        setCached(cacheKey, next)
        return next
      })
      invalidateCache('switcher')
      onNotificationsCleared?.()
    } catch {
      onError?.('Could not clear notification.')
    } finally {
      setBusyId(null)
    }
  }

  const handleReplyWithNote = (notif: BoardNotification) => {
    setOpen(false)
    onReplyWithNote?.({
      cardId: notif.source_type === 'card' ? notif.source_id : null,
      title: `Reply to ${notif.actor_name}`,
      addressedNotificationId: notif.id,
      taggedUserId: notif.actor_id ?? undefined,
    })
  }

  return (
    <div ref={containerRef} className="relative">
      <div className="relative inline-flex">
        <IconButton
          label={
            unreadCount > 0
              ? `${messages.navbar.notifications} (${unreadCount})`
              : messages.navbar.notifications
          }
          size="sm"
          icon={<Bell />}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={handleToggle}
        />
        {unreadCount > 0 && (
          <span
            data-testid="notifications-bell-badge"
            className="pointer-events-none absolute -end-0.5 -top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold leading-none text-white tabular-nums"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </div>

      {open && (
        <div
          role="dialog"
          aria-label={messages.navbar.notifications}
          className="fixed inset-x-3 top-16 z-50 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-panel border border-subtle bg-surface-raised shadow-popover sm:absolute sm:inset-x-auto sm:end-0 sm:top-full sm:mt-1.5 sm:w-80"
        >
          <div className="flex items-center justify-between border-b border-subtle px-3 py-2">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-fg">{messages.navbar.notifications}</span>
              {unreadCount > 0 && (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white tabular-nums">
                  {unreadCount}
                </span>
              )}
            </div>
            {unreadCount > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-2xs"
                disabled={clearingAll}
                onClick={() => void handleClearAll()}
              >
                <BellOff className="size-3" />
                {messages.navbar.clearAll}
              </Button>
            )}
          </div>

          <div className="max-h-80 divide-y divide-subtle overflow-y-auto scrollbar-thin">
            {loading && notifications.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-subtle">{messages.common.loading}</p>
            ) : notifications.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-subtle">
                {messages.navbar.noNotifications}
              </p>
            ) : (
              notifications.map((notif) => (
                <NotificationRow
                  key={notif.id}
                  notif={notif}
                  busy={busyId === notif.id}
                  canReplyWithNote={canReplyWithNote}
                  onReply={onReplyWithNote ? () => handleReplyWithNote(notif) : undefined}
                  onClear={() => void handleClearOne(notif)}
                  onLongPress={() => setSheetNotif(notif)}
                />
              ))
            )}
          </div>
        </div>
      )}

      {sheetNotif && (
        <ActionSheet
          open={sheetNotif !== null}
          onClose={() => setSheetNotif(null)}
          title={sheetNotif.actor_name}
          description={sheetNotif.message}
          items={[
            ...(canReplyWithNote && onReplyWithNote
              ? ([
                  {
                    label: messages.navbar.replyWithNote,
                    icon: <MessageSquareReply className="size-4" />,
                    onSelect: () => handleReplyWithNote(sheetNotif),
                  },
                ] satisfies ActionSheetItem[])
              : []),
            ...(!sheetNotif.read_at
              ? ([
                  {
                    label: messages.navbar.clearNotification,
                    icon: <Check className="size-4" />,
                    onSelect: () => void handleClearOne(sheetNotif),
                  },
                ] satisfies ActionSheetItem[])
              : []),
          ]}
        />
      )}
    </div>
  )
}
