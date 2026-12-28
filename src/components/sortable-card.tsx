'use client'

import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Link2, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import {
  Badge,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from '@/components/ui'
import { checklistProgress } from '@/lib/checklist'
import { formatDueDate, isDueSoon } from '@/lib/date-utils'
import { cn } from '@/lib/utils'
import type { Card } from '@/types'

export interface CardActions {
  readOnly?: boolean
  moveTargets: { id: string; name: string }[]
  onOpenCard: (card: Card) => void
  onEditCard: (card: Card) => void
  onDeleteCard: (card: Card) => void
  onMoveCard: (card: Card, columnId: string) => void
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  return (parts[0] ?? '?').slice(0, 2).toUpperCase()
}

function CardFace({ card, menu }: { card: Card; menu?: React.ReactNode }) {
  const progress = checklistProgress(card.description ?? '')
  const assignees = card.assignees ?? []
  const linkCount = card.links?.length ?? 0
  const creatorName = card.created_by_name?.trim() || null
  const hasFooter = Boolean(
    card.due_date || progress || linkCount > 0 || assignees.length > 0 || creatorName
  )

  return (
    <>
      {card.color && (
        <span
          aria-hidden
          className="absolute inset-y-1 left-0 w-[3px] rounded-full"
          style={{ backgroundColor: card.color }}
        />
      )}
      <span aria-hidden data-card-glyphs />
      <div className="flex items-start gap-2">
        <p
          data-card-title
          className={cn(
            'min-w-0 flex-1 line-clamp-2 text-sm text-fg',
            !card.description && 'font-medium'
          )}
        >
          {card.title}
        </p>
        {menu}
      </div>
      {card.description && <p className="mt-1 line-clamp-2 text-xs text-muted">{card.description}</p>}
      {hasFooter && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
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
          {linkCount > 0 && (
            <Badge className="font-mono tabular-nums" title={`${linkCount} attached ${linkCount === 1 ? 'link' : 'links'}`}>
              <Link2 aria-hidden className="size-2.5" />
              <span>{linkCount}</span>
            </Badge>
          )}
          {creatorName && (
            <span
              title={`Created by ${creatorName}`}
              className="max-w-[9rem] truncate text-2xs text-subtle"
            >
              by {creatorName}
            </span>
          )}
          {assignees.length > 0 && (
            <div
              className="ml-auto flex items-center -space-x-1"
              aria-label={`Assigned to ${assignees.map((a) => a.name).join(', ')}`}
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
      )}
    </>
  )
}

export function CardPreview({ card }: { card: Card }) {
  return (
    <div
      data-card
      className="relative min-w-0 scale-[1.02] rounded-card border border-subtle bg-surface-raised px-2.5 py-2 opacity-90 shadow-drag"
    >
      <CardFace card={card} />
    </div>
  )
}

export function SortableCard({
  card,
  readOnly = false,
  moveTargets,
  onOpenCard,
  onEditCard,
  onDeleteCard,
  onMoveCard,
}: { card: Card } & CardActions) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    data: { type: 'card' },
    disabled: readOnly,
    attributes: { role: 'listitem' },
  })

  const menu = readOnly ? null : (
    // The drag listeners sit on the whole card, so the menu has to keep its own events to itself.
    <span
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            label={`Options for ${card.title}`}
            size="sm"
            icon={<MoreHorizontal />}
            className="-mr-1 opacity-0 transition-opacity duration-fast ease-out group-hover:opacity-100 focus-visible:opacity-100"
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onEditCard(card)}>
            <Pencil />
            Edit card
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {moveTargets
            .filter((target) => target.id !== card.column_id)
            .map((target) => (
              <DropdownMenuItem key={target.id} onSelect={() => onMoveCard(card, target.id)}>
                Move to {target.name}
              </DropdownMenuItem>
            ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive onSelect={() => onDeleteCard(card)}>
            <Trash2 />
            Delete card
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )

  return (
    <li
      ref={setNodeRef}
      style={{ transform: isDragging ? undefined : CSS.Translate.toString(transform), transition }}
      {...attributes}
      {...listeners}
      onClick={() => onOpenCard(card)}
      data-card
      data-card-id={card.id}
      className={cn(
        'group relative min-w-0 rounded-card border px-2.5 py-2 focus-ring',
        isDragging
          ? 'border-dashed border-strong bg-surface'
          : readOnly
            ? 'cursor-pointer border-subtle bg-surface-raised hover:border-strong'
            : 'cursor-grab border-subtle bg-surface-raised hover:border-strong'
      )}
    >
      <div className={cn(isDragging && 'invisible')}>
        <CardFace card={card} menu={menu} />
      </div>
    </li>
  )
}
