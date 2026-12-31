'use client'

import { useMemo, useState } from 'react'
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isBefore,
  isSameDay,
  isSameMonth,
  isToday,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from 'date-fns'
import { CalendarDays, ChevronLeft, ChevronRight, GripVertical, MoreHorizontal, Pencil, X } from 'lucide-react'

import DueDatePicker from '@/components/due-date-picker'
import { useI18n } from '@/contexts/locale-context'
import { useIsTouchViewport } from '@/hooks/use-is-touch-viewport'
import { useLongPress } from '@/hooks/use-long-press'
import { BACKLOG_NAME } from '@/lib/backlog'
import { dayToDueDate, dueDateToDay } from '@/lib/date-utils'
import { cn } from '@/lib/utils'
import {
  ActionSheet,
  type ActionSheetItem,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Modal,
} from '@/components/ui'
import type { Card, Column } from '@/types'

const WEEK_OPTIONS = { weekStartsOn: 1 } as const
const CARDS_PER_CELL = 3

const dayKey = (date: Date) => format(date, 'yyyy-MM-dd')

const weeksOfMonth = (month: Date) => {
  const days = eachDayOfInterval({
    start: startOfWeek(startOfMonth(month), WEEK_OPTIONS),
    end: endOfWeek(endOfMonth(month), WEEK_OPTIONS),
  })
  return Array.from({ length: days.length / 7 }, (_, week) => days.slice(week * 7, week * 7 + 7))
}

interface CardActions {
  onOpenCard: (card: Card) => void
  onPickDueDate: (card: Card) => void
  onClearDueDate: (card: Card) => void
}

function CardBody({ card, columnName }: { card: Card; columnName?: string }) {
  return (
    <div className="min-w-0 flex-1">
      {card.color && (
        <span
          aria-hidden
          className="absolute inset-y-1 start-0 w-[3px] rounded-full"
          style={{ backgroundColor: card.color }}
        />
      )}
      <span dir="auto" className="block line-clamp-2 text-xs text-fg">{card.title}</span>
      {columnName && <span className="mt-0.5 block truncate text-2xs text-subtle">{columnName}</span>}
    </div>
  )
}

function CardMenu({ card, actions }: { card: Card; actions: CardActions }) {
  const { locale, messages } = useI18n()
  return (
    // Drag listeners sit on the card face, so the menu has to keep its own events to itself.
    <span
      className="hidden sm:inline-flex"
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            label={locale === 'ar' ? `خيارات ${card.title}` : `Options for ${card.title}`}
            size="sm"
            icon={<MoreHorizontal />}
            className="hidden sm:inline-flex -me-0.5 shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => actions.onOpenCard(card)}>
            <Pencil />
            {messages.board.openCard}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions.onPickDueDate(card)}>
            <CalendarDays />
            {card.due_date ? messages.views.calendarChangeDueDate : messages.views.calendarSetDueDate}
          </DropdownMenuItem>
          {card.due_date && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onSelect={() => actions.onClearDueDate(card)}>
                <X />
                {messages.views.calendarRemoveDueDate}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}

function calendarCardSheetItems(
  card: Card,
  actions: CardActions,
  messages: ReturnType<typeof useI18n>['messages']
): ActionSheetItem[] {
  return [
    {
      label: messages.board.openCard,
      icon: <Pencil className="size-4" />,
      onSelect: () => actions.onOpenCard(card),
    },
    {
      label: card.due_date ? messages.views.calendarChangeDueDate : messages.views.calendarSetDueDate,
      icon: <CalendarDays className="size-4" />,
      onSelect: () => actions.onPickDueDate(card),
    },
    ...(card.due_date
      ? [
          {
            label: messages.views.calendarRemoveDueDate,
            icon: <X className="size-4" />,
            destructive: true,
            onSelect: () => actions.onClearDueDate(card),
          },
        ]
      : []),
  ]
}

function DraggableCard({
  card,
  columnName,
  actions,
}: {
  card: Card
  columnName?: string
  actions: CardActions
}) {
  const { locale, messages } = useI18n()
  const isTouchViewport = useIsTouchViewport()
  const [sheetOpen, setSheetOpen] = useState(false)
  const { setNodeRef, setActivatorNodeRef, listeners, attributes, isDragging } = useDraggable({
    id: card.id,
  })
  const longPressHandlers = useLongPress({
    onLongPress: () => setSheetOpen(true),
  })

  return (
    <>
      <li
        ref={setNodeRef}
        {...(isTouchViewport ? longPressHandlers : {})}
        className={cn(
          'group relative rounded-card border py-1 ps-2 pe-1',
          isDragging
            ? 'border-dashed border-strong bg-surface'
            : 'border-subtle bg-surface-raised hover:border-strong'
        )}
      >
        <div className={cn('flex items-start gap-1', isDragging && 'invisible')}>
          <button
            ref={isTouchViewport ? setActivatorNodeRef : undefined}
            type="button"
            aria-label={locale === 'ar' ? `اسحب ${card.title}` : `Drag ${card.title}`}
            onTouchStart={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            {...(isTouchViewport ? listeners : {})}
            className="sm:hidden -ms-0.5 mt-0.5 flex size-5 shrink-0 touch-none items-center justify-center rounded-control text-subtle hover:bg-surface-hover hover:text-fg"
          >
            <GripVertical aria-hidden className="size-3" />
          </button>
          <button
            type="button"
            {...(!isTouchViewport ? listeners : {})}
            {...attributes}
            onClick={() => actions.onOpenCard(card)}
            className="focus-ring flex min-w-0 flex-1 cursor-grab rounded-control text-start"
          >
            <CardBody card={card} columnName={columnName} />
          </button>
          <IconButton
            label={
              card.due_date
                ? messages.views.calendarChangeDueDate
                : messages.views.calendarSetDueDate
            }
            size="sm"
            icon={<CalendarDays />}
            onTouchStart={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              actions.onPickDueDate(card)
            }}
            className="sm:hidden shrink-0"
          />
          <CardMenu card={card} actions={actions} />
        </div>
      </li>

      <ActionSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={card.title}
        items={calendarCardSheetItems(card, actions, messages)}
      />
    </>
  )
}

// The expanded-day modal repeats cards the cell already renders, and a second
// useDraggable on the same id would clash, so these cards are not draggable.
function StaticCard({
  card,
  columnName,
  actions,
}: {
  card: Card
  columnName?: string
  actions: CardActions
}) {
  const { messages } = useI18n()
  const [sheetOpen, setSheetOpen] = useState(false)
  const longPressHandlers = useLongPress({
    onLongPress: () => setSheetOpen(true),
  })

  return (
    <>
      <li
        {...longPressHandlers}
        className="group relative flex items-center gap-1 rounded-card border border-subtle bg-surface-raised py-1.5 ps-2.5 pe-1"
      >
        <button
          type="button"
          onClick={() => actions.onOpenCard(card)}
          className="focus-ring flex min-w-0 flex-1 rounded-control text-start"
        >
          <CardBody card={card} columnName={columnName} />
        </button>
        <IconButton
          label={
            card.due_date
              ? messages.views.calendarChangeDueDate
              : messages.views.calendarSetDueDate
          }
          size="sm"
          icon={<CalendarDays />}
          onClick={(e) => {
            e.stopPropagation()
            actions.onPickDueDate(card)
          }}
          className="sm:hidden shrink-0"
        />
        {card.due_date && (
          <IconButton
            label={messages.views.calendarRemoveDueDate}
            size="sm"
            variant="danger"
            icon={<X />}
            onClick={(e) => {
              e.stopPropagation()
              actions.onClearDueDate(card)
            }}
            className="sm:hidden shrink-0"
          />
        )}
        <CardMenu card={card} actions={actions} />
      </li>

      <ActionSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={card.title}
        items={calendarCardSheetItems(card, actions, messages)}
      />
    </>
  )
}

function DayCell({
  day,
  month,
  cards,
  actions,
  onExpand,
}: {
  day: Date
  month: Date
  cards: Card[]
  actions: CardActions
  onExpand: () => void
}) {
  const { locale, messages, format: formatMsg } = useI18n()
  const { setNodeRef, isOver } = useDroppable({ id: dayKey(day) })
  const inMonth = isSameMonth(day, month)
  const today = isToday(day)
  const overdue = cards.length > 0 && isBefore(day, startOfDay(new Date()))
  const hidden = cards.length - CARDS_PER_CELL

  return (
    <td
      ref={setNodeRef}
      aria-current={today ? 'date' : undefined}
      className={cn(
        'h-24 w-[14.28%] border border-subtle p-1 align-top',
        isOver ? 'bg-surface-hover' : inMonth || cards.length > 0 ? 'bg-surface' : 'bg-canvas'
      )}
    >
      <div className="flex items-center gap-1 px-0.5">
        <span
          className={cn(
            'font-mono text-2xs tabular-nums',
            today ? 'font-medium text-accent' : inMonth ? 'text-muted' : 'text-subtle'
          )}
        >
          {format(day, 'd')}
          {today && <span className="sr-only"> ({messages.views.calendarToday})</span>}
        </span>
        {overdue && (
          <Badge variant="danger" className="min-w-0 truncate">
            {locale === 'ar' ? `${cards.length} متأخرة` : `${cards.length} overdue`}
          </Badge>
        )}
      </div>

      {cards.length > 0 && (
        <ul className="mt-1 flex flex-col gap-1">
          {cards.slice(0, CARDS_PER_CELL).map((card) => (
            <DraggableCard key={card.id} card={card} actions={actions} />
          ))}
        </ul>
      )}

      {hidden > 0 && (
        <Button
          variant="ghost"
          size="sm"
          onClick={onExpand}
          className="mt-1 h-5 w-full px-1 font-mono text-2xs tabular-nums"
        >
          {formatMsg(messages.views.calendarMore, { count: hidden })}
        </Button>
      )}
    </td>
  )
}

function UnscheduledRail({
  cards,
  columnNames,
  actions,
}: {
  cards: Card[]
  columnNames: Map<string, string>
  actions: CardActions
}) {
  const { locale, messages } = useI18n()
  return (
    <section
      aria-label={messages.views.calendarUnscheduled}
      className="order-2 flex w-full min-w-0 shrink-0 flex-col rounded-panel border border-subtle bg-surface p-2 md:order-1 md:w-column"
    >
      <header className="flex items-center gap-2 px-1 pb-2">
        <h3 className="min-w-0 flex-1 truncate text-xs font-medium uppercase tracking-wide text-muted">
          {messages.views.calendarUnscheduled}
        </h3>
        <span className="font-mono text-2xs tabular-nums text-subtle">{cards.length}</span>
      </header>

      {cards.length === 0 ? (
        <p className="rounded-card border border-dashed border-subtle py-6 text-center text-xs text-subtle">
          {locale === 'ar' ? 'كل البطاقات لها تاريخ استحقاق.' : 'Every card has a due date.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-2 md:max-h-[60vh] md:overflow-y-auto md:scrollbar-thin">
          {cards.map((card) => (
            <DraggableCard
              key={card.id}
              card={card}
              columnName={columnNames.get(card.column_id)}
              actions={actions}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

interface CalendarViewProps {
  cards: Card[]
  columns: Column[]
  onOpenCard: (card: Card) => void
  onSetDueDate: (card: Card, dueDate: string | null) => void
}

export default function CalendarView({
  cards,
  columns,
  onOpenCard,
  onSetDueDate,
}: CalendarViewProps) {
  const { locale, messages, dateLocale } = useI18n()
  const [month, setMonth] = useState(() => startOfMonth(new Date()))
  const [selectedDay, setSelectedDay] = useState(() => startOfDay(new Date()))
  const [expandedDay, setExpandedDay] = useState<Date | null>(null)
  const [pickingFor, setPickingFor] = useState<Card | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } })
  )

  const columnNames = useMemo(
    () =>
      new Map(
        columns.map((column) => [
          column.id,
          column.name === BACKLOG_NAME ? messages.board.backlog : column.name,
        ])
      ),
    [columns, messages.board.backlog]
  )

  const unscheduled = useMemo(() => cards.filter((card) => !card.due_date), [cards])

  const cardsByDay = useMemo(() => {
    const grouped = new Map<string, Card[]>()
    for (const card of cards) {
      if (!card.due_date) continue
      const key = dueDateToDay(card.due_date)
      grouped.set(key, [...(grouped.get(key) ?? []), card])
    }
    return grouped
  }, [cards])

  const actions: CardActions = {
    onOpenCard: (card) => {
      setExpandedDay(null)
      onOpenCard(card)
    },
    onPickDueDate: (card) => {
      setExpandedDay(null)
      setPickingFor(card)
    },
    onClearDueDate: (card) => {
      setExpandedDay(null)
      onSetDueDate(card, null)
    },
  }

  const handleDragStart = ({ active }: DragStartEvent) => setDraggingId(String(active.id))

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    setDraggingId(null)
    if (!over) return

    const card = cards.find((item) => item.id === active.id)
    const day = String(over.id)
    if (!card || (card.due_date && dueDateToDay(card.due_date) === day)) return

    onSetDueDate(card, dayToDueDate(day))
  }

  const weeks = useMemo(() => weeksOfMonth(month), [month])
  const allDays = useMemo(() => weeks.flat(), [weeks])
  const scheduledDaysInMonth = useMemo(
    () => allDays.filter((day) => (cardsByDay.get(dayKey(day))?.length ?? 0) > 0),
    [allDays, cardsByDay]
  )
  const monthLabel = format(month, 'MMMM yyyy', { locale: dateLocale })
  const monthIsEmpty = scheduledDaysInMonth.length === 0
  const selectedDayCards = cardsByDay.get(dayKey(selectedDay)) ?? []
  const draggingCard = cards.find((card) => card.id === draggingId)
  const expandedCards = expandedDay ? cardsByDay.get(dayKey(expandedDay)) ?? [] : []
  const todayStart = startOfDay(new Date())

  const goToMonth = (nextMonth: Date) => {
    const start = startOfMonth(nextMonth)
    setMonth(start)
    if (isSameMonth(new Date(), start)) {
      setSelectedDay(startOfDay(new Date()))
    } else {
      setSelectedDay(start)
    }
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setDraggingId(null)}
    >
      <div className="mx-auto flex max-w-[1240px] min-w-0 flex-col gap-3 md:flex-row">
        <UnscheduledRail cards={unscheduled} columnNames={columnNames} actions={actions} />

        <div className="order-1 min-w-0 flex-1 md:order-2">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 flex-1 truncate text-md font-semibold text-fg">{monthLabel}</h2>
            <div className="flex items-center gap-1">
              <Button size="sm" onClick={() => goToMonth(new Date())}>
                {messages.views.calendarToday}
              </Button>
              <IconButton
                label={messages.views.calendarPrevMonth}
                size="sm"
                icon={<ChevronLeft className="rtl:rotate-180" />}
                onClick={() => goToMonth(addMonths(month, -1))}
              />
              <IconButton
                label={messages.views.calendarNextMonth}
                size="sm"
                icon={<ChevronRight className="rtl:rotate-180" />}
                onClick={() => goToMonth(addMonths(month, 1))}
              />
            </div>
          </div>

          {/* Mobile compact month picker + selected day cards + month agenda */}
          <div className="space-y-3 sm:hidden">
            <div className="rounded-panel border border-subtle bg-surface p-2">
              <div className="mb-1 grid grid-cols-7 gap-1 text-center">
                {messages.dates.weekdaysShortMon.map((weekday) => (
                  <span
                    key={weekday}
                    className="truncate text-2xs font-medium uppercase tracking-wide text-muted"
                  >
                    {weekday}
                  </span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {allDays.map((day) => {
                  const key = dayKey(day)
                  const dayCards = cardsByDay.get(key) ?? []
                  const inMonth = isSameMonth(day, month)
                  const today = isToday(day)
                  const selected = isSameDay(day, selectedDay)
                  const overdue = dayCards.length > 0 && isBefore(day, todayStart)
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-current={today ? 'date' : undefined}
                      aria-pressed={selected}
                      onClick={() => setSelectedDay(day)}
                      className={cn(
                        'focus-ring flex min-h-11 flex-col items-center justify-center gap-1 rounded-control border p-1 transition-colors duration-fast',
                        selected
                          ? 'border-accent bg-accent-soft text-accent'
                          : today
                            ? 'border-strong bg-surface-raised text-accent'
                            : inMonth
                              ? 'border-transparent bg-surface-raised/50 text-fg hover:bg-surface-hover'
                              : 'border-transparent bg-transparent text-subtle'
                      )}
                    >
                      <span className="font-mono text-xs font-medium tabular-nums">
                        {format(day, 'd')}
                      </span>
                      <span className="flex h-1.5 items-center gap-0.5" aria-hidden>
                        {dayCards.slice(0, 3).map((card) => (
                          <span
                            key={card.id}
                            className="size-1.5 rounded-full"
                            style={{
                              backgroundColor: overdue
                                ? 'var(--danger)'
                                : card.color || 'var(--accent)',
                            }}
                          />
                        ))}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            <section
              aria-label={format(selectedDay, 'EEEE, MMMM d', { locale: dateLocale })}
              className="rounded-panel border border-subtle bg-surface p-3"
            >
              <header className="mb-2 flex items-center justify-between gap-2">
                <h3 className="min-w-0 truncate text-xs font-semibold text-fg">
                  {format(selectedDay, 'EEEE, MMMM d', { locale: dateLocale })}
                </h3>
                <Badge variant="neutral" className="shrink-0 font-mono tabular-nums">
                  {selectedDayCards.length}
                </Badge>
              </header>
              {selectedDayCards.length === 0 ? (
                <p className="rounded-card border border-dashed border-subtle py-4 text-center text-xs text-subtle">
                  {locale === 'ar' ? 'لا توجد بطاقات مستحقة في هذا اليوم.' : 'No cards due on this day.'}
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {selectedDayCards.map((card) => (
                    <StaticCard
                      key={card.id}
                      card={card}
                      columnName={columnNames.get(card.column_id)}
                      actions={actions}
                    />
                  ))}
                </ul>
              )}
            </section>

            {scheduledDaysInMonth.length > 0 && (
              <section
                aria-label={monthLabel}
                className="rounded-panel border border-subtle bg-surface p-3"
              >
                <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
                  {locale === 'ar' ? `المجدولة في ${monthLabel}` : `Scheduled in ${monthLabel}`}
                </h3>
                <div className="space-y-3">
                  {scheduledDaysInMonth.map((day) => {
                    const key = dayKey(day)
                    const dayCards = cardsByDay.get(key) ?? []
                    const overdue = isBefore(day, todayStart)
                    return (
                      <div key={key} className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium text-fg">
                            {format(day, 'EEE, MMM d', { locale: dateLocale })}
                          </span>
                          {overdue && (
                            <Badge variant="danger">
                              {locale === 'ar' ? 'متأخرة' : 'Overdue'}
                            </Badge>
                          )}
                        </div>
                        <ul className="flex flex-col gap-1.5">
                          {dayCards.map((card) => (
                            <StaticCard
                              key={card.id}
                              card={card}
                              columnName={columnNames.get(card.column_id)}
                              actions={actions}
                            />
                          ))}
                        </ul>
                      </div>
                    )
                  })}
                </div>
              </section>
            )}
          </div>

          {/* Desktop / Tablet 7-column month grid */}
          <div className="hidden sm:block">
            <table className="w-full table-fixed border-collapse">
              <caption className="sr-only">
                {locale === 'ar'
                  ? `البطاقات حسب تاريخ الاستحقاق، ${monthLabel}.`
                  : `Cards by due date, ${monthLabel}. Drag a card onto a day to schedule it, or use the card menu to set a due date.`}
              </caption>
              <thead>
                <tr>
                  {messages.dates.weekdaysShortMon.map((weekday) => (
                    <th
                      key={weekday}
                      scope="col"
                      className="px-1 pb-1.5 text-xs font-medium uppercase tracking-wide text-muted"
                    >
                      {weekday}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weeks.map((week) => (
                  <tr key={dayKey(week[0])}>
                    {week.map((day) => (
                      <DayCell
                        key={dayKey(day)}
                        day={day}
                        month={month}
                        cards={cardsByDay.get(dayKey(day)) ?? []}
                        actions={actions}
                        onExpand={() => setExpandedDay(day)}
                      />
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>

            {monthIsEmpty && (
              <p className="mt-3 rounded-card border border-dashed border-subtle py-6 text-center text-xs text-subtle">
                {locale === 'ar'
                  ? `لا توجد مواعيد استحقاق في ${monthLabel}.`
                  : `Nothing is due in ${monthLabel}.`}
              </p>
            )}
          </div>
        </div>
      </div>

      <DragOverlay dropAnimation={null}>
        {draggingCard && (
          <div className="relative rounded-card border border-subtle bg-surface-raised py-1 ps-2 pe-2 opacity-90 shadow-drag">
            <CardBody card={draggingCard} />
          </div>
        )}
      </DragOverlay>

      <Modal
        open={expandedDay !== null}
        onClose={() => setExpandedDay(null)}
        title={expandedDay ? format(expandedDay, 'EEEE, MMMM d', { locale: dateLocale }) : ''}
      >
        <ul className="flex flex-col gap-2">
          {expandedCards.map((card) => (
            <StaticCard
              key={card.id}
              card={card}
              columnName={columnNames.get(card.column_id)}
              actions={actions}
            />
          ))}
        </ul>
      </Modal>

      <Modal
        open={pickingFor !== null}
        onClose={() => setPickingFor(null)}
        title={messages.views.calendarSetDueDate}
        description={pickingFor?.title}
        size="sm"
      >
        <DueDatePicker
          id="calendar-due-date"
          value={pickingFor?.due_date ? dueDateToDay(pickingFor.due_date) : ''}
          onChange={(day) => {
            if (pickingFor) onSetDueDate(pickingFor, day ? dayToDueDate(day) : null)
            setPickingFor(null)
          }}
        />
      </Modal>
    </DndContext>
  )
}
