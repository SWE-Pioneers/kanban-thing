'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { format, subDays } from 'date-fns'
import { ArrowRight, GitCommit, Pencil, StickyNote, Trash2, User } from 'lucide-react'

import { useI18n } from '@/contexts/locale-context'
import { createClient } from '@/lib/api-client'
import { BACKLOG_NAME } from '@/lib/backlog'
import { readBoard } from '@/lib/board-writes'
import { DEFAULT_CARD_FILTERS, filterCards, type CardFilters } from '@/lib/card-filters'
import { dedupeFetch, getCached, invalidateCache } from '@/lib/client-cache'
import { formatDueDate, isDueSoon } from '@/lib/date-utils'
import { Badge, Button, Modal, Select, Skeleton } from '@/components/ui'
import { cn } from '@/lib/utils'
import type { BoardEvent, BoardEventAction, BoardEventEntityType, CardHistory } from '@/types'

interface TimelineCard {
  id: string
  title: string
  description: string | null
  color: string | null
  due_date: string | null
  column_id: string
  created_at: string
  created_by_name?: string | null
  column_name: string
  card_history: CardHistory[]
  events: BoardEvent[]
}

interface Entry {
  id: string
  timestamp: string
  label: string
  actorName: string | null
  action: BoardEventAction | 'moved' | 'created'
  entityType: BoardEventEntityType
  diff: Record<string, unknown> | null
}

type Range = '7' | '30' | '90' | 'all'
type SortBy = 'updated' | 'created'

interface TimelineViewProps {
  boardId: string
  filters?: CardFilters
  realtimeVersion?: number
}

const VISIBLE_ENTRIES = 4
const TICK_MS = 60000
const TIMELINE_CACHE_TTL_MS = 30_000

const entriesOf = (card: TimelineCard, cardCreatedLabel: string): Entry[] => {
  if (card.events.length > 0) {
    return card.events
      .map((event): Entry => ({
        id: event.id,
        timestamp: event.created_at,
        label: event.summary,
        actorName: event.actor_name?.trim() || null,
        action: event.action,
        entityType: event.entity_type,
        diff: event.diff,
      }))
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
  }

  const fallback: Entry[] = [
    ...card.card_history.map((history): Entry => ({
      id: history.id,
      timestamp: history.timestamp,
      label: `Moved from ${history.from_column} to ${history.to_column}`,
      actorName: null,
      action: 'moved',
      entityType: 'card',
      diff: { from_column: history.from_column, to_column: history.to_column },
    })),
    {
      id: `${card.id}-created`,
      timestamp: card.created_at,
      label: cardCreatedLabel,
      actorName: card.created_by_name?.trim() || null,
      action: 'created',
      entityType: 'card',
      diff: null,
    },
  ]

  return fallback.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  )
}

const lastActivityOf = (card: TimelineCard) =>
  Math.max(
    new Date(card.created_at).getTime(),
    ...card.events.map((event) => new Date(event.created_at).getTime()),
    ...card.card_history.map((history) => new Date(history.timestamp).getTime())
  )

function diffChipsOf(diff: Record<string, unknown> | null): string[] {
  if (!diff) return []
  const chips: string[] = []

  const fromColumn = typeof diff.from_column === 'string' ? diff.from_column.trim() : ''
  const toColumn = typeof diff.to_column === 'string' ? diff.to_column.trim() : ''
  if (fromColumn && toColumn) {
    chips.push(`${fromColumn} → ${toColumn}`)
  }

  const rawChanged = Array.isArray(diff.changedFields)
    ? diff.changedFields
    : Array.isArray(diff.changed_fields)
      ? diff.changed_fields
      : []
  for (const field of rawChanged) {
    if (typeof field === 'string' && field.trim()) {
      chips.push(field.trim())
    }
  }

  return chips
}

function entryIcon(entry: Entry) {
  if (entry.entityType === 'note') return StickyNote
  if (entry.action === 'created') return GitCommit
  if (entry.action === 'deleted') return Trash2
  if (entry.action === 'updated' || entry.action === 'renamed') return Pencil
  return ArrowRight
}

function EntryRow({ entry }: { entry: Entry }) {
  const { dateLocale } = useI18n()
  const Icon = entryIcon(entry)
  const chips = diffChipsOf(entry.diff)
  const parsedTime = new Date(entry.timestamp)
  const formattedTime = Number.isNaN(parsedTime.getTime())
    ? ''
    : format(parsedTime, 'MMM d, yyyy HH:mm', { locale: dateLocale })

  return (
    <li className="flex items-start gap-2">
      <Icon
        aria-hidden
        className={cn(
          'mt-0.5 size-3 shrink-0 text-subtle',
          Icon === ArrowRight && 'rtl:rotate-180'
        )}
      />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {formattedTime && (
            <time
              dateTime={entry.timestamp}
              className="shrink-0 font-mono text-2xs tabular-nums text-subtle"
            >
              {formattedTime}
            </time>
          )}
          {entry.actorName && (
            <Badge variant="neutral" className="py-0.5">
              <User aria-hidden className="size-2.5" />
              <span>{entry.actorName}</span>
            </Badge>
          )}
          <span className="min-w-0 text-xs text-muted">{entry.label}</span>
        </div>
        {chips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {chips.map((chip) => (
              <Badge key={chip} variant="accent" className="font-mono text-2xs">
                {chip}
              </Badge>
            ))}
          </div>
        )}
      </div>
    </li>
  )
}

function CardTimeline({ card }: { card: TimelineCard }) {
  const { messages, dateLocale, format: formatMsg } = useI18n()
  const [showAll, setShowAll] = useState(false)
  const entries = entriesOf(card, messages.views.timelineCardCreated)
  const hidden = entries.length - VISIBLE_ENTRIES
  const creatorName = card.created_by_name?.trim() || null

  return (
    <li className="relative min-w-0 overflow-hidden rounded-card border border-subtle bg-surface-raised px-2.5 py-2 ps-3">
      {card.color && (
        <span
          aria-hidden
          className="absolute inset-y-1 start-0 w-[3px] rounded-full"
          style={{ backgroundColor: card.color }}
        />
      )}

      <div className="flex items-start gap-2">
        <p dir="auto" className="min-w-0 flex-1 break-words text-sm font-medium text-fg">
          {card.title}
        </p>
        <time className="shrink-0 font-mono text-2xs tabular-nums text-subtle">
          {format(lastActivityOf(card), 'MMM d', { locale: dateLocale })}
        </time>
      </div>

      {card.description && (
        <p dir="auto" className="mt-1 line-clamp-2 text-xs text-muted">
          {card.description}
        </p>
      )}

      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <Badge>
          {card.column_name === BACKLOG_NAME ? messages.board.backlog : card.column_name}
        </Badge>
        {card.due_date && (
          <Badge variant={isDueSoon(card.due_date) ? 'danger' : 'neutral'}>
            {formatDueDate(card.due_date)}
          </Badge>
        )}
        {creatorName && (
          <span className="inline-flex items-center gap-1 text-2xs text-subtle">
            <User aria-hidden className="size-3" />
            <span>{formatMsg(messages.board.createdBy, { name: creatorName })}</span>
          </span>
        )}
      </div>

      <ol className="mt-2 flex flex-col gap-1.5 border-t border-subtle pt-2">
        {entries.slice(0, VISIBLE_ENTRIES).map((entry) => (
          <EntryRow key={entry.id} entry={entry} />
        ))}
      </ol>

      {hidden > 0 && (
        <Button variant="ghost" size="sm" className="mt-1 px-1" onClick={() => setShowAll(true)}>
          {formatMsg(messages.views.timelineShowMore, { count: hidden })}
        </Button>
      )}

      <Modal open={showAll} onClose={() => setShowAll(false)} title={card.title}>
        <ol className="flex flex-col gap-1.5">
          {entries.map((entry) => (
            <EntryRow key={entry.id} entry={entry} />
          ))}
        </ol>
      </Modal>
    </li>
  )
}

function TimelineSkeleton() {
  return (
    <ul className="flex flex-col gap-2">
      {Array.from({ length: 5 }, (_, i) => (
        <li key={i} className="rounded-card border border-subtle bg-surface-raised px-2.5 py-2">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="mt-2 h-3 w-24" />
          <Skeleton className="mt-2.5 h-3 w-full" />
          <Skeleton className="mt-1.5 h-3 w-3/4" />
        </li>
      ))}
    </ul>
  )
}

export default function TimelineView({
  boardId,
  filters = DEFAULT_CARD_FILTERS,
  realtimeVersion = 0,
}: TimelineViewProps) {
  const { locale, messages } = useI18n()
  const isAr = locale === 'ar'
  const cacheKey = `timeline:${boardId}`
  const initialCached = getCached<TimelineCard[]>(cacheKey, TIMELINE_CACHE_TTL_MS)
  const [cards, setCards] = useState<TimelineCard[]>(() => initialCached?.data ?? [])
  const [loading, setLoading] = useState(() => !initialCached)
  const [failed, setFailed] = useState(false)
  const [range, setRange] = useState<Range>('30')
  const [sortBy, setSortBy] = useState<SortBy>('updated')
  const [now, setNow] = useState(() => Date.now())
  const hasLoadedRef = useRef(Boolean(initialCached))
  const lastRealtimeVersionRef = useRef(realtimeVersion)

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const hit = getCached<TimelineCard[]>(cacheKey, TIMELINE_CACHE_TTL_MS)
    hasLoadedRef.current = Boolean(hit)
    if (hit) {
      setCards(hit.data)
      setLoading(false)
      setFailed(false)
    }
  }, [cacheKey])

  useEffect(() => {
    let cancelled = false
    const realtimeChanged = realtimeVersion !== lastRealtimeVersionRef.current
    lastRealtimeVersionRef.current = realtimeVersion

    if (realtimeChanged) {
      invalidateCache(cacheKey)
    }

    const load = async () => {
      const cached = realtimeChanged
        ? null
        : getCached<TimelineCard[]>(cacheKey, TIMELINE_CACHE_TTL_MS)

      if (cached) {
        setCards(cached.data)
        setLoading(false)
        setFailed(false)
        hasLoadedRef.current = true
        if (cached.fresh) {
          return
        }
      } else if (!hasLoadedRef.current) {
        setLoading(true)
      }
      setFailed(false)

      let nextCards: TimelineCard[]
      try {
        nextCards = await dedupeFetch(
          cacheKey,
          async () => {
            const board = await readBoard(createClient(), boardId, true)
            if (board.status !== 'ok') {
              throw new Error(`Failed to read board timeline (${board.status})`)
            }

            const columnNames = new Map(board.columns.map((column) => [column.id, column.name]))
            const historyByCard = new Map<string, CardHistory[]>()
            for (const entry of board.card_history) {
              historyByCard.set(entry.card_id, [...(historyByCard.get(entry.card_id) ?? []), entry])
            }

            const eventsByCard = new Map<string, BoardEvent[]>()
            for (const event of board.events ?? []) {
              let targetCardId: string | null = null
              if (event.entity_type === 'card' && event.entity_id) {
                targetCardId = event.entity_id
              } else if (
                event.entity_type === 'note' &&
                event.diff &&
                typeof event.diff.card_id === 'string'
              ) {
                targetCardId = event.diff.card_id
              }

              if (targetCardId) {
                eventsByCard.set(targetCardId, [...(eventsByCard.get(targetCardId) ?? []), event])
              }
            }

            return board.cards.map((card) => ({
              id: card.id,
              title: card.title,
              description: card.description,
              color: card.color,
              due_date: card.due_date,
              column_id: card.column_id,
              created_at: card.created_at,
              created_by_name: card.created_by_name,
              column_name: columnNames.get(card.column_id) ?? '',
              card_history: historyByCard.get(card.id) ?? [],
              events: eventsByCard.get(card.id) ?? [],
            }))
          },
          { ttlMs: TIMELINE_CACHE_TTL_MS, force: realtimeChanged }
        )
      } catch (error) {
        console.error('Failed to load card history', error)
        if (cancelled) return
        if (!hasLoadedRef.current) {
          setCards([])
          setFailed(true)
        }
        setLoading(false)
        return
      }

      if (cancelled) return
      setCards(nextCards)
      hasLoadedRef.current = true
      setLoading(false)
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [boardId, cacheKey, realtimeVersion])

  const visible = useMemo(() => {
    const activity = (card: TimelineCard) =>
      sortBy === 'created' ? new Date(card.created_at).getTime() : lastActivityOf(card)
    const cutoff = range === 'all' ? 0 : subDays(now, Number(range)).getTime()

    return filterCards(cards, filters)
      .filter((card) => activity(card) >= cutoff)
      .sort((a, b) => activity(b) - activity(a))
  }, [cards, filters, range, sortBy, now])

  if (loading) return <TimelineSkeleton />

  if (failed) {
    return (
      <p className="rounded-card border border-dashed border-subtle py-6 text-center text-xs text-subtle">
        {isAr ? 'تعذّر قراءة سجل هذه اللوحة.' : "Could not read this board's history."}
      </p>
    )
  }

  return (
    <div className="min-w-0">
      <div className="mb-3 grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <div className="min-w-0 sm:w-auto">
          <Select
            aria-label={isAr ? 'النطاق الزمني' : 'Time range'}
            value={range}
            onChange={(event) => setRange(event.target.value as Range)}
          >
            <option value="7">{messages.views.timelineRange7}</option>
            <option value="30">{messages.views.timelineRange30}</option>
            <option value="90">{messages.views.timelineRange90}</option>
            <option value="all">{messages.views.timelineRangeAll}</option>
          </Select>
        </div>
        <div className="min-w-0 sm:w-auto">
          <Select
            aria-label={isAr ? 'الترتيب حسب' : 'Sort by'}
            value={sortBy}
            onChange={(event) => setSortBy(event.target.value as SortBy)}
          >
            <option value="updated">{messages.views.timelineSortUpdated}</option>
            <option value="created">{messages.views.timelineSortCreated}</option>
          </Select>
        </div>
        <span className="justify-self-end font-mono text-2xs tabular-nums text-subtle sm:ms-auto">
          {visible.length}
        </span>
      </div>

      {visible.length === 0 ? (
        <p className="rounded-card border border-dashed border-subtle py-6 text-center text-xs text-subtle">
          {messages.views.timelineEmpty}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {visible.map((card) => (
            <CardTimeline key={card.id} card={card} />
          ))}
        </ul>
      )}
    </div>
  )
}
