'use client'

import { useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowRight, ExternalLink, GripVertical, Link2, Mail, MoreHorizontal, Pencil, Phone, Trash2 } from 'lucide-react'
import {
  ActionSheet,
  type ActionSheetItem,
  Badge,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'
import { useIsTouchViewport } from '@/hooks/use-is-touch-viewport'
import { useLongPress } from '@/hooks/use-long-press'
import { checklistProgress } from '@/lib/checklist'
import { formatDueDate, isDueSoon } from '@/lib/date-utils'
import { cn } from '@/lib/utils'
import { LinkCopyButton } from '@/components/link-copy-button'
import { formatCardLinkDisplay, getCardLinkKind, isSafeCardLinkUrl } from '@shared/links'
import type { BoardTag, Card } from '@/types'

export interface CardActions {
  readOnly?: boolean
  boardTags?: BoardTag[]
  moveTargets: { id: string; name: string }[]
  canEditCard?: (card: Card) => boolean
  canMoveCard?: (card: Card) => boolean
  canDeleteCard?: (card: Card) => boolean
  onOpenCard: (card: Card) => void
  onEditCard: (card: Card) => void
  onDeleteCard: (card: Card) => void
  onMoveCard: (card: Card, columnId: string) => void
}

function formatTaskNumber(card: Pick<Card, 'id' | 'task_number'>): string {
  if (typeof card.task_number === 'number' && Number.isFinite(card.task_number)) {
    return String(card.task_number)
  }
  let hash = 0
  for (let i = 0; i < card.id.length; i++) {
    hash = (hash * 31 + card.id.charCodeAt(i)) % 100000
  }
  return String(Math.max(1, hash))
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  return (parts[0] ?? '?').slice(0, 2).toUpperCase()
}

function CardFace({
  card,
  boardTags = [],
  dragHandle,
  menu,
}: {
  card: Card
  boardTags?: BoardTag[]
  dragHandle?: React.ReactNode
  menu?: React.ReactNode
}) {
  const { messages, format } = useI18n()
  const progress = checklistProgress(card.description ?? '')
  const assignees = card.assignees ?? []
  const links = card.links ?? []
  const cardTags =
    card.tag_ids && card.tag_ids.length > 0
      ? boardTags.filter((tag) => card.tag_ids?.includes(tag.id))
      : []
  const creatorName = card.created_by_name?.trim() || null
  const taskNumber = formatTaskNumber(card)

  return (
    <>
      {card.color && (
        <span
          aria-hidden
          className="absolute inset-y-1 start-0 w-[3px] rounded-full"
          style={{ backgroundColor: card.color }}
        />
      )}
      <span aria-hidden data-card-glyphs />
      <div className="flex items-start gap-1.5">
        {dragHandle}
        <p
          data-card-title
          dir="auto"
          className={cn(
            'min-w-0 flex-1 line-clamp-2 text-sm text-fg',
            !card.description && 'font-medium'
          )}
        >
          <bdi dir="auto">{card.title}</bdi>
        </p>
        {menu}
      </div>
      {card.description && (
        <p dir="auto" className="mt-1 line-clamp-2 text-xs text-muted">
          <bdi dir="auto">{card.description}</bdi>
        </p>
      )}
      {cardTags.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {cardTags.map((tag) => (
            <Badge key={tag.id} dot={tag.color ?? '#64748b'}>
              {tag.name}
            </Badge>
          ))}
        </div>
      )}
      {links.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {links.slice(0, 3).map((link) => {
            if (!isSafeCardLinkUrl(link.url)) return null
            const kind = getCardLinkKind(link.url)
            const Icon = kind === 'tel' ? Phone : kind === 'mailto' ? Mail : Link2
            const isExternal = kind === 'http'
            return (
              <span
                key={link.id}
                className="inline-flex max-w-[12rem] items-center rounded-tag border border-subtle bg-surface transition-colors duration-fast hover:border-strong"
              >
                <a
                  href={link.url}
                  target={isExternal ? '_blank' : undefined}
                  rel={isExternal ? 'noopener noreferrer' : undefined}
                  onClick={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  title={formatCardLinkDisplay(link.url)}
                  className="focus-ring inline-flex min-w-0 items-center gap-1 rounded-s-tag px-1.5 py-0.5 text-2xs font-medium text-accent hover:bg-surface-hover"
                >
                  <Icon aria-hidden className="size-2.5 shrink-0" />
                  <span className="truncate">{link.label}</span>
                  {isExternal && (
                    <ExternalLink aria-hidden className="size-2.5 shrink-0 opacity-70 rtl:scale-x-[-1]" />
                  )}
                </a>
                <LinkCopyButton
                  url={link.url}
                  label={link.label}
                  compact
                  className="rounded-none rounded-e-tag border-s border-subtle"
                />
              </span>
            )
          })}
          {links.length > 3 && (
            <Badge className="font-mono tabular-nums">+{links.length - 3}</Badge>
          )}
        </div>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        <span
          dir="ltr"
          title={`#${taskNumber}`}
          className="font-mono text-2xs tabular-nums text-subtle"
        >
          #{taskNumber}
        </span>
        {progress && (
          <Badge className="font-mono tabular-nums">
            <span aria-hidden>
              {progress.done}/{progress.total}
            </span>
            <span className="sr-only">
              {`${progress.done} of ${progress.total} checklist items done`}
            </span>
          </Badge>
        )}
        {card.due_date && (
          <Badge variant={isDueSoon(card.due_date) ? 'danger' : 'neutral'}>
            {formatDueDate(card.due_date)}
          </Badge>
        )}
        {creatorName && (
          <span
            title={format(messages.board.createdBy, { name: creatorName })}
            className="inline-flex max-w-[9rem] items-center gap-1 text-2xs text-subtle"
          >
            <span className="shrink-0">
              {messages.board.byCreator.replace('{name}', '').trim()}
            </span>
            <bdi dir="auto" className="min-w-0 truncate">
              {creatorName}
            </bdi>
          </span>
        )}
        {assignees.length > 0 && (
          <div
            className="ms-auto flex items-center -space-x-1 rtl:space-x-reverse"
            aria-label={assignees.map((a) => a.name).join(', ')}
          >
            {assignees.slice(0, 3).map((assignee) => (
              <span
                key={assignee.user_id}
                title={assignee.name}
                className="flex size-5 items-center justify-center rounded-full border border-surface-raised bg-accent-soft font-mono text-2xs font-semibold text-accent"
              >
                {initialsFor(assignee.name)}
              </span>
            ))}
            {assignees.length > 3 && (
              <span
                title={assignees
                  .slice(3)
                  .map((a) => a.name)
                  .join(', ')}
                className="flex size-5 items-center justify-center rounded-full border border-surface-raised bg-surface font-mono text-2xs font-semibold text-muted"
              >
                +{assignees.length - 3}
              </span>
            )}
          </div>
        )}
      </div>
    </>
  )
}

export function CardPreview({ card, boardTags }: { card: Card; boardTags?: BoardTag[] }) {
  return (
    <div
      data-card
      className="relative min-w-0 scale-[1.02] rounded-card border border-subtle bg-surface-raised px-2.5 py-2 opacity-90 shadow-drag"
    >
      <CardFace card={card} boardTags={boardTags} />
    </div>
  )
}

export function SortableCard({
  card,
  readOnly = false,
  boardTags = [],
  moveTargets,
  canEditCard,
  canMoveCard,
  canDeleteCard,
  onOpenCard,
  onEditCard,
  onDeleteCard,
  onMoveCard,
}: { card: Card } & CardActions) {
  const { messages, format } = useI18n()
  const isTouchViewport = useIsTouchViewport()
  const [sheetOpen, setSheetOpen] = useState(false)

  const canEdit = !readOnly && (canEditCard ? canEditCard(card) : true)
  const canMove = !readOnly && (canMoveCard ? canMoveCard(card) : true)
  const canDelete = !readOnly && (canDeleteCard ? canDeleteCard(card) : true)
  const otherTargets = canMove ? moveTargets.filter((target) => target.id !== card.column_id) : []
  const hasAnyAction = canEdit || otherTargets.length > 0 || canDelete

  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: card.id,
    data: { type: 'card' },
    disabled: !canMove,
    attributes: { role: 'listitem' },
  })

  const longPressHandlers = useLongPress({
    onLongPress: () => setSheetOpen(true),
    disabled: !hasAnyAction,
  })

  const menu = !hasAnyAction ? null : (
    // The drag listeners sit on the whole card on desktop, so the menu keeps its own events to itself.
    <span
      className="hidden sm:inline-flex"
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            label={card.title}
            size="sm"
            icon={<MoreHorizontal />}
            className="hidden sm:inline-flex -me-1 opacity-0 transition-opacity duration-fast ease-out group-hover:opacity-100 focus-visible:opacity-100"
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8}>
          {canEdit && (
            <DropdownMenuItem onSelect={() => onEditCard(card)}>
              <Pencil />
              {messages.board.editCard}
            </DropdownMenuItem>
          )}
          {canEdit && otherTargets.length > 0 && <DropdownMenuSeparator />}
          {otherTargets.map((target) => (
            <DropdownMenuItem key={target.id} onSelect={() => onMoveCard(card, target.id)}>
              {format(messages.board.moveTo, { column: target.name })}
            </DropdownMenuItem>
          ))}
          {(canEdit || otherTargets.length > 0) && canDelete && <DropdownMenuSeparator />}
          {canDelete && (
            <DropdownMenuItem destructive onSelect={() => onDeleteCard(card)}>
              <Trash2 />
              {messages.board.deleteCard}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )

  const dragHandle = canMove ? (
    <button
      ref={isTouchViewport ? setActivatorNodeRef : undefined}
      type="button"
      aria-label={card.title}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      {...(isTouchViewport ? listeners : {})}
      className="sm:hidden -ms-1 mt-0.5 flex size-6 shrink-0 touch-none items-center justify-center rounded-control text-subtle hover:bg-surface-hover hover:text-fg"
    >
      <GripVertical aria-hidden className="size-3.5" />
    </button>
  ) : null

  const sheetItems: ActionSheetItem[] = [
    ...(canEdit
      ? [
          {
            label: messages.board.editCard,
            icon: <Pencil className="size-4" />,
            onSelect: () => onEditCard(card),
          },
        ]
      : []),
    ...otherTargets.map((target) => ({
      label: format(messages.board.moveTo, { column: target.name }),
      icon: <ArrowRight className="size-4 rtl:rotate-180" />,
      onSelect: () => onMoveCard(card, target.id),
    })),
    ...(canDelete
      ? [
          {
            label: messages.board.deleteCard,
            icon: <Trash2 className="size-4" />,
            destructive: true,
            onSelect: () => onDeleteCard(card),
          },
        ]
      : []),
  ]

  return (
    <>
      <li
        ref={setNodeRef}
        style={{ transform: isDragging ? undefined : CSS.Translate.toString(transform), transition }}
        {...attributes}
        {...(!isTouchViewport && canMove ? listeners : {})}
        {...(isTouchViewport ? longPressHandlers : {})}
        onClick={() => onOpenCard(card)}
        data-card
        data-card-id={card.id}
        className={cn(
          'group relative min-w-0 rounded-card border px-2.5 py-2 focus-ring',
          isDragging
            ? 'border-dashed border-strong bg-surface'
            : !canMove
              ? 'cursor-pointer border-subtle bg-surface-raised hover:border-strong'
              : 'cursor-grab border-subtle bg-surface-raised hover:border-strong'
        )}
      >
        <div className={cn(isDragging && 'invisible')}>
          <CardFace card={card} boardTags={boardTags} dragHandle={dragHandle} menu={menu} />
        </div>
      </li>

      {hasAnyAction && (
        <ActionSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          title={card.title}
          items={sheetItems}
        />
      )}
    </>
  )
}
