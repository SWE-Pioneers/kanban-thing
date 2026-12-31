'use client'

import { useEffect, useMemo, useState } from 'react'
import { differenceInDays, format, formatDistanceToNow } from 'date-fns'
import { ArrowRight, Check, Copy } from 'lucide-react'

import { useI18n } from '@/contexts/locale-context'
import { createClient } from '@/lib/api-client'
import { readBoard } from '@/lib/board-writes'
import { DEFAULT_CARD_FILTERS, filterCards, type CardFilters } from '@/lib/card-filters'
import { dedupeFetch, getCached } from '@/lib/client-cache'
import { dueDateToDay, formatDueDate } from '@/lib/date-utils'
import { Badge, Button, Skeleton } from '@/components/ui'

const STUCK_DAYS = 7
const WINDOW_DAYS = 7
const TICK_MS = 60000
const DIGEST_ROWS = 10
const BACKLOG_NAME = 'Backlog'
const PULSE_CACHE_TTL_MS = 30_000

interface PulseSnapshot {
  columns: PulseColumn[]
  cards: PulseCard[]
}

interface Move {
  from_column: string
  to_column: string
  timestamp: string
}

interface PulseColumn {
  id: string
  name: string
  position: number
}

interface PulseCard {
  id: string
  title: string
  description: string | null
  color: string | null
  due_date: string | null
  created_at: string
  column_id: string
  card_history: Move[]
}

interface StuckRow {
  id: string
  title: string
  column: string
  days: number
}

interface LateRow {
  id: string
  title: string
  due_date: string
}

interface MovedRow {
  id: string
  title: string
  from: string
  to: string
  timestamp: string
}

interface LandedRow {
  id: string
  title: string
  timestamp: string
}

interface PulseViewProps {
  boardId: string
  filters?: CardFilters
}

const lastColumnChange = (card: PulseCard) =>
  card.card_history.length === 0
    ? new Date(card.created_at).getTime()
    : Math.max(...card.card_history.map(move => new Date(move.timestamp).getTime()))

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

function digestSection(title: string, rows: string[]) {
  if (rows.length === 0) return ''
  const shown = rows.slice(0, DIGEST_ROWS).map(row => `- ${row}`)
  if (rows.length > DIGEST_ROWS) shown.push(`- and ${rows.length - DIGEST_ROWS} more`)
  return `\n\n${title}\n${shown.join('\n')}`
}

function Section({ title, count, children }: {
  title: string
  count: number
  children: React.ReactNode
}) {
  if (count === 0) return null
  return (
    <section aria-label={title} className="mt-4">
      <h2 className="mb-1.5 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted">
        {title}{' '}
        <span className="text-2xs font-mono tabular-nums text-subtle">{count}</span>
      </h2>
      <ul className="flex flex-col gap-1.5">{children}</ul>
    </section>
  )
}

function Row({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border border-subtle bg-surface-raised px-2.5 py-2">
      <p className="min-w-0 flex-1 text-sm text-fg">{title}</p>
      {children}
    </li>
  )
}

function PulseSkeleton() {
  return (
    <div>
      <Skeleton className="h-5 w-72" />
      <div className="mt-4 flex flex-col gap-1.5">
        <Skeleton className="h-4 w-24" />
        {[0, 1, 2, 3].map(row => (
          <Skeleton key={row} className="h-9 w-full rounded-card" />
        ))}
      </div>
    </div>
  )
}

export default function PulseView({
  boardId,
  filters = DEFAULT_CARD_FILTERS,
}: PulseViewProps) {
  const { locale, messages, dateLocale } = useI18n()
  const isAr = locale === 'ar'
  const cacheKey = `pulse:${boardId}`
  const initialCached = getCached<PulseSnapshot>(cacheKey, PULSE_CACHE_TTL_MS)
  const [columns, setColumns] = useState<PulseColumn[]>(() => initialCached?.data.columns ?? [])
  const [cards, setCards] = useState<PulseCard[]>(() => initialCached?.data.cards ?? [])
  const [loading, setLoading] = useState(() => !initialCached)
  const [failed, setFailed] = useState(false)
  const [copied, setCopied] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      const cached = getCached<PulseSnapshot>(cacheKey, PULSE_CACHE_TTL_MS)
      if (cached) {
        setColumns(cached.data.columns)
        setCards(cached.data.cards)
        setLoading(false)
        setFailed(false)
        if (cached.fresh) {
          return
        }
      } else {
        setLoading(true)
      }
      setFailed(false)

      let snapshot: PulseSnapshot
      try {
        snapshot = await dedupeFetch(
          cacheKey,
          async () => {
            const board = await readBoard(createClient(), boardId, true)
            if (board.status !== 'ok') {
              throw new Error(`Failed to read board activity (${board.status})`)
            }

            const movesByCard = new Map<string, Move[]>()
            for (const entry of board.card_history) {
              movesByCard.set(entry.card_id, [...(movesByCard.get(entry.card_id) ?? []), entry])
            }

            return {
              columns: board.columns,
              cards: board.cards.map(card => ({
                id: card.id,
                title: card.title,
                description: card.description,
                color: card.color,
                due_date: card.due_date,
                created_at: card.created_at,
                column_id: card.column_id,
                card_history: movesByCard.get(card.id) ?? [],
              })),
            }
          },
          { ttlMs: PULSE_CACHE_TTL_MS }
        )
      } catch (error) {
        console.error('Failed to load card activity', error)
        if (cancelled) return
        if (!cached) {
          setFailed(true)
        }
        setLoading(false)
        return
      }

      if (cancelled) return
      setColumns(snapshot.columns)
      setCards(snapshot.cards)
      setLoading(false)
    }

    load()
    return () => {
      cancelled = true
    }
  }, [boardId, cacheKey])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  const pulse = useMemo(() => {
    const visibleCards = filterCards(cards, filters, new Date(now))
    const windowStart = now - WINDOW_DAYS * 86400000
    const backlogIds = new Set(
      columns.filter(column => column.name === BACKLOG_NAME).map(column => column.id)
    )
    const ordered = columns.filter(column => !backlogIds.has(column.id))
    // "Right-most" is only meaningful once a board has somewhere for work to land.
    const finalColumn = ordered.length >= 2 ? ordered[ordered.length - 1] : null
    const nameOf = new Map(columns.map(column => [column.id, column.name]))
    const today = format(now, 'yyyy-MM-dd')

    const stuck: StuckRow[] = visibleCards
      .filter(card => !backlogIds.has(card.column_id) && card.column_id !== finalColumn?.id)
      .map(card => ({
        id: card.id,
        title: card.title,
        column: nameOf.get(card.column_id) ?? '',
        days: differenceInDays(now, lastColumnChange(card)),
      }))
      .filter(row => row.days >= STUCK_DAYS)
      .sort((a, b) => b.days - a.days)

    const late: LateRow[] = visibleCards
      .filter(card => card.due_date && dueDateToDay(card.due_date) < today)
      .map(card => ({ id: card.id, title: card.title, due_date: card.due_date! }))
      .sort((a, b) => a.due_date.localeCompare(b.due_date))

    const recentMoves = visibleCards.flatMap(card =>
      card.card_history
        .filter(move => new Date(move.timestamp).getTime() >= windowStart)
        .map(move => ({ card, move }))
    )

    const moved: MovedRow[] = recentMoves
      .map(({ card, move }) => ({
        id: `${card.id}-${move.timestamp}`,
        title: card.title,
        from: move.from_column,
        to: move.to_column,
        timestamp: move.timestamp,
      }))
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))

    const landed: LandedRow[] = finalColumn
      ? visibleCards
          .filter(
            card =>
              card.column_id === finalColumn.id &&
              card.card_history.length > 0 &&
              lastColumnChange(card) >= windowStart
          )
          .map(card => ({
            id: card.id,
            title: card.title,
            timestamp: new Date(lastColumnChange(card)).toISOString(),
          }))
          .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      : []

    const summary = isAr
      ? `${visibleCards.length} بطاقة. ${stuck.length} متوقفة، ${late.length} متأخرة، ${moved.length} نُقلت هذا الأسبوع.`
      : `${plural(visibleCards.length, 'card')}. ${stuck.length} stuck, ${late.length} late, ${moved.length} moved this week.`

    return { summary, stuck, late, moved, landed }
  }, [cards, columns, filters, isAr, now])

  const relativeTime = (timestamp: string) =>
    formatDistanceToNow(new Date(timestamp), { addSuffix: true, locale: dateLocale })

  const copySummary = async () => {
    const digest =
      pulse.summary +
      digestSection(
        messages.views.pulseStuck,
        pulse.stuck.map(row =>
          isAr
            ? `${row.title} (في ${row.column} منذ ${row.days} يوم)`
            : `${row.title} (in ${row.column} for ${plural(row.days, 'day')})`
        )
      ) +
      digestSection(
        messages.views.pulseOverdue,
        pulse.late.map(row =>
          isAr
            ? `${row.title} (الاستحقاق ${formatDueDate(row.due_date)})`
            : `${row.title} (due ${formatDueDate(row.due_date)})`
        )
      ) +
      digestSection(
        messages.views.pulseMovedThisWeek,
        pulse.moved.map(
          row => `${row.title}: ${row.from} -> ${row.to}, ${relativeTime(row.timestamp)}`
        )
      ) +
      digestSection(
        messages.views.pulseLandedDone,
        pulse.landed.map(row => `${row.title} (${relativeTime(row.timestamp)})`)
      )

    try {
      await navigator.clipboard.writeText(digest)
      setCopied(true)
    } catch (error) {
      console.error('Failed to copy pulse summary:', error)
    }
  }

  if (loading) return <PulseSkeleton />

  if (failed) {
    return (
      <p className="rounded-card border border-dashed border-subtle py-6 text-center text-xs text-subtle">
        {isAr ? 'تعذّر قراءة نشاط هذه اللوحة.' : "Could not read this board's activity."}
      </p>
    )
  }

  if (cards.length === 0) {
    return (
      <p className="rounded-card border border-dashed border-subtle py-6 text-center text-xs text-subtle">
        {isAr ? 'لا توجد بطاقات على هذه اللوحة بعد.' : 'No cards on this board yet.'}
      </p>
    )
  }

  return (
    <div>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-md text-fg">{pulse.summary}</p>
          <p className="mt-0.5 text-xs text-subtle">
            {isAr
              ? 'محتسبة من تنقلات الأعمدة فقط. تعديلات البطاقات غير مشمولة.'
              : 'Counted from column moves only. Card edits are not tracked.'}
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={copySummary} aria-live="polite">
          {copied ? <Check /> : <Copy />}
          {copied ? messages.views.pulseDigestCopied : messages.views.pulseCopyDigest}
        </Button>
      </div>

      {pulse.stuck.length === 0 &&
        pulse.late.length === 0 &&
        pulse.moved.length === 0 &&
        pulse.landed.length === 0 && (
          <p className="mt-4 rounded-card border border-dashed border-subtle py-6 text-center text-xs text-subtle">
            {messages.views.pulseAllClear}
          </p>
        )}

      <Section title={messages.views.pulseStuck} count={pulse.stuck.length}>
        {pulse.stuck.map(row => (
          <Row key={row.id} title={row.title}>
            <span className="shrink-0 text-2xs text-subtle">
              {isAr ? (
                <>
                  في {row.column} منذ <span className="font-mono tabular-nums">{row.days}</span> يوم
                </>
              ) : (
                <>
                  in {row.column} for <span className="font-mono tabular-nums">{row.days}</span> days
                </>
              )}
            </span>
          </Row>
        ))}
      </Section>

      <Section title={isAr ? messages.views.pulseOverdue : 'Late'} count={pulse.late.length}>
        {pulse.late.map(row => (
          <Row key={row.id} title={row.title}>
            <Badge variant="danger">{formatDueDate(row.due_date)}</Badge>
          </Row>
        ))}
      </Section>

      <Section title={messages.views.pulseMovedThisWeek} count={pulse.moved.length}>
        {pulse.moved.map(row => (
          <Row key={row.id} title={row.title}>
            <span className="flex shrink-0 items-center gap-1 text-2xs text-subtle">
              {row.from}
              <ArrowRight aria-hidden className="size-3 rtl:rotate-180" />
              <span className="sr-only">{isAr ? 'إلى' : 'to'}</span>
              {row.to}
            </span>
            <time
              dateTime={row.timestamp}
              className="shrink-0 text-2xs font-mono tabular-nums text-subtle"
            >
              {relativeTime(row.timestamp)}
            </time>
          </Row>
        ))}
      </Section>

      <Section title={messages.views.pulseLandedDone} count={pulse.landed.length}>
        {pulse.landed.map(row => (
          <Row key={row.id} title={row.title}>
            <time
              dateTime={row.timestamp}
              className="shrink-0 text-2xs font-mono tabular-nums text-subtle"
            >
              {relativeTime(row.timestamp)}
            </time>
          </Row>
        ))}
      </Section>
    </div>
  )
}
