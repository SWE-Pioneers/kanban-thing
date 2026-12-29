import { useCallback, useEffect, useMemo, useState } from 'react'
import { format, formatDistanceToNow } from 'date-fns'
import { History, RefreshCw } from 'lucide-react'
import { Badge, Button, Sheet, Skeleton } from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'
import { fetchBoardHistory } from '@/lib/api-client'
import { boardPassword } from '@/lib/board-writes'
import { cn } from '@/lib/utils'
import type { BoardEvent, BoardEventAction, BoardEventEntityType } from '@/types'

interface HistoryDrawerProps {
  open: boolean
  onClose: () => void
  boardId: string
}

type EntityFilter = 'all' | BoardEventEntityType

const FILTER_KEYS: { value: EntityFilter; key: 'historyFilterAll' | 'historyFilterCards' | 'historyFilterColumns' | 'historyFilterBoard' | 'historyFilterMembers' }[] = [
  { value: 'all', key: 'historyFilterAll' },
  { value: 'card', key: 'historyFilterCards' },
  { value: 'column', key: 'historyFilterColumns' },
  { value: 'board', key: 'historyFilterBoard' },
  { value: 'member', key: 'historyFilterMembers' },
]

const PAGE_SIZE = 30

function actionBadgeVariant(action: BoardEventAction): 'accent' | 'danger' | 'neutral' {
  if (action === 'deleted' || action === 'member_removed') return 'danger'
  if (action === 'created' || action === 'moved' || action === 'member_added') return 'accent'
  return 'neutral'
}

function formatActionLabel(action: BoardEventAction): string {
  return action.replace(/_/g, ' ')
}

export function HistoryDrawer({ open, onClose, boardId }: HistoryDrawerProps) {
  const { locale, messages, dateLocale } = useI18n()
  const isAr = locale === 'ar'
  const [events, setEvents] = useState<BoardEvent[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<EntityFilter>('all')

  const loadInitial = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetchBoardHistory(boardId, {
        limit: PAGE_SIZE,
        password: boardPassword(boardId),
      })
      setEvents(res.events)
      setHasMore(res.hasMore)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load board history.')
    } finally {
      setLoading(false)
    }
  }, [boardId])

  useEffect(() => {
    if (!open) return
    void loadInitial()
  }, [open, loadInitial])

  const loadMore = async () => {
    const last = events[events.length - 1]
    if (!last || loadingMore) return
    setLoadingMore(true)
    setError(null)
    try {
      const res = await fetchBoardHistory(boardId, {
        limit: PAGE_SIZE,
        before: last.created_at,
        password: boardPassword(boardId),
      })
      setEvents((prev) => {
        const seen = new Set(prev.map((item) => item.id))
        return [...prev, ...res.events.filter((item) => !seen.has(item.id))]
      })
      setHasMore(res.hasMore)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load more history.')
    } finally {
      setLoadingMore(false)
    }
  }

  const visibleEvents = useMemo(
    () => (filter === 'all' ? events : events.filter((event) => event.entity_type === filter)),
    [events, filter]
  )

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={messages.views.historyTitle}
      side="right"
      className="w-full sm:w-[26rem]"
    >
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div role="tablist" aria-label={messages.views.historyTitle} className="flex flex-wrap gap-1">
            {FILTER_KEYS.map((item) => {
              const active = filter === item.value
              return (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(item.value)}
                  className={cn(
                    'focus-ring rounded-tag border px-2 py-1 text-2xs font-medium transition-colors duration-fast',
                    active
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-subtle bg-surface-raised text-muted hover:text-fg'
                  )}
                >
                  {messages.views[item.key]}
                </button>
              )
            })}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void loadInitial()}
            disabled={loading}
            aria-label={messages.common.refresh}
          >
            <RefreshCw className={cn(loading && 'animate-spin')} />
          </Button>
        </div>

        {error && (
          <p role="alert" className="rounded-card border border-danger bg-danger-soft px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}

        {loading ? (
          <ul className="space-y-2">
            {[0, 1, 2, 3, 4].map((row) => (
              <li key={row} className="rounded-card border border-subtle bg-surface-raised p-3">
                <Skeleton className="h-3.5 w-32" />
                <Skeleton className="mt-2 h-4 w-full" />
              </li>
            ))}
          </ul>
        ) : visibleEvents.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-panel border border-dashed border-subtle px-4 py-10 text-center">
            <History aria-hidden className="mb-2 size-5 text-subtle" />
            <p className="text-sm font-medium text-fg">{messages.views.historyEmpty}</p>
            <p className="mt-1 text-xs text-muted">
              {isAr
                ? 'ستظهر التغييرات التي تطرأ على هذه اللوحة هنا مرتبةً زمنياً.'
                : 'Changes made to this board will appear here chronologically.'}
            </p>
          </div>
        ) : (
          <ol className="space-y-2">
            {visibleEvents.map((event) => {
              const timestamp = new Date(event.created_at)
              const exactTime = Number.isFinite(timestamp.getTime())
                ? format(timestamp, 'MMM d, yyyy HH:mm', { locale: dateLocale })
                : event.created_at
              const relativeTime = Number.isFinite(timestamp.getTime())
                ? formatDistanceToNow(timestamp, { addSuffix: true, locale: dateLocale })
                : ''

              return (
                <li
                  key={event.id}
                  className="rounded-card border border-subtle bg-surface-raised px-3 py-2.5"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-medium text-fg">
                      {event.actor_name || (isAr ? 'ضيف' : 'Guest')}
                    </span>
                    <Badge variant={actionBadgeVariant(event.action)}>
                      {formatActionLabel(event.action)}
                    </Badge>
                    <Badge variant="neutral">{event.entity_type}</Badge>
                  </div>

                  <p className="mt-1.5 text-sm text-muted">{event.summary}</p>

                  <div className="mt-1.5 flex items-center justify-between gap-2 text-2xs font-mono tabular-nums text-subtle">
                    <time dateTime={event.created_at} title={exactTime}>
                      {relativeTime}
                    </time>
                    <span>{exactTime}</span>
                  </div>
                </li>
              )
            })}
          </ol>
        )}

        {hasMore && !loading && (
          <div className="pt-1 text-center">
            <Button
              variant="secondary"
              size="sm"
              className="w-full"
              onClick={() => void loadMore()}
              disabled={loadingMore}
            >
              {loadingMore ? `${messages.common.loading}…` : messages.views.historyLoadMore}
            </Button>
          </div>
        )}
      </div>
    </Sheet>
  )
}
