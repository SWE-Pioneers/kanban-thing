'use client'

import { useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react'
import {
  ActionSheet,
  type ActionSheetItem,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'
import { useLongPress } from '@/hooks/use-long-press'
import { cn } from '@/lib/utils'
import type { Card, Column } from '@/types'
import { CardList } from './board/card-list'
import type { CardActions } from './sortable-card'

interface SortableColumnProps extends CardActions {
  column: Column
  cards: Card[]
  emptyLabel: string
  canAddCard?: boolean
  canEditColumn?: boolean
  canDeleteColumn?: boolean
  onAddCard: (columnId: string) => void
  onRenameColumn: (column: Column) => void
  onDeleteColumn: (column: Column) => void
}

export function SortableColumn({
  column,
  cards,
  emptyLabel,
  canAddCard,
  canEditColumn,
  canDeleteColumn,
  onAddCard,
  onRenameColumn,
  onDeleteColumn,
  ...actions
}: SortableColumnProps) {
  const { messages } = useI18n()
  const readOnly = Boolean(actions.readOnly)
  const allowAdd = !readOnly && (canAddCard ?? true)
  const allowEdit = !readOnly && (canEditColumn ?? true)
  const allowDelete = !readOnly && (canDeleteColumn ?? true)
  const hasAnyColumnAction = allowAdd || allowEdit || allowDelete

  const [sheetOpen, setSheetOpen] = useState(false)
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: column.id, data: { type: 'column' }, disabled: !allowEdit })

  const longPressHandlers = useLongPress({
    onLongPress: () => setSheetOpen(true),
    disabled: !hasAnyColumnAction,
  })

  const sheetItems: ActionSheetItem[] = [
    ...(allowAdd
      ? [
          {
            label: messages.board.addCard,
            icon: <Plus className="size-4" />,
            onSelect: () => onAddCard(column.id),
          },
        ]
      : []),
    ...(allowEdit
      ? [
          {
            label: messages.board.renameColumn,
            icon: <Pencil className="size-4" />,
            onSelect: () => onRenameColumn(column),
          },
        ]
      : []),
    ...(allowDelete
      ? [
          {
            label: messages.board.deleteColumn,
            icon: <Trash2 className="size-4" />,
            destructive: true,
            onSelect: () => onDeleteColumn(column),
          },
        ]
      : []),
  ]

  return (
    <>
      <section
        ref={setNodeRef}
        style={{ transform: CSS.Translate.toString(transform), transition }}
        aria-label={column.name}
        data-column
        data-column-id={column.id}
        data-column-sortable
        className={cn(
          'relative flex min-w-0 w-[84vw] max-w-[18.5rem] shrink-0 snap-start flex-col rounded-panel border border-subtle bg-surface sm:w-column sm:max-w-none',
          isDragging && 'z-10'
        )}
      >
        <header
          data-column-head
          {...longPressHandlers}
          className="flex items-center gap-2 px-2 py-2"
        >
          {allowEdit && (
            <IconButton
              ref={setActivatorNodeRef}
              label={column.name}
              size="sm"
              icon={<GripVertical />}
              className="-ms-1 cursor-grab active:cursor-grabbing"
              onTouchStart={(e) => e.stopPropagation()}
              {...attributes}
              {...listeners}
            />
          )}
          <h2
            data-column-name
            dir="auto"
            className="min-w-0 flex-1 truncate text-xs font-medium uppercase tracking-wide text-muted"
          >
            <bdi dir="auto">{column.name}</bdi>
          </h2>
          <span data-column-count className="font-mono text-2xs tabular-nums">
            {cards.length}
          </span>
          {hasAnyColumnAction && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton
                  label={column.name}
                  size="sm"
                  icon={<MoreHorizontal />}
                  className="hidden sm:inline-flex"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" collisionPadding={8}>
                {allowAdd && (
                  <DropdownMenuItem onSelect={() => onAddCard(column.id)}>
                    <Plus />
                    {messages.board.addCard}
                  </DropdownMenuItem>
                )}
                {allowEdit && (
                  <DropdownMenuItem onSelect={() => onRenameColumn(column)}>
                    <Pencil />
                    {messages.board.renameColumn}
                  </DropdownMenuItem>
                )}
                {(allowAdd || allowEdit) && allowDelete && <DropdownMenuSeparator />}
                {allowDelete && (
                  <DropdownMenuItem destructive onSelect={() => onDeleteColumn(column)}>
                    <Trash2 />
                    {messages.board.deleteColumn}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </header>

        <CardList columnId={column.id} cards={cards} emptyLabel={emptyLabel} {...actions} />

        {allowAdd && (
          <button
            onClick={() => onAddCard(column.id)}
            data-add-card-for={column.id}
            className="touch-target focus-ring m-2 mt-0 flex items-center gap-1.5 rounded-control px-2 py-1.5 text-xs text-subtle hover:bg-surface-hover hover:text-fg"
          >
            <Plus className="size-3.5" />
            {messages.board.addCard}
          </button>
        )}
      </section>

      {hasAnyColumnAction && (
        <ActionSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          title={column.name}
          items={sheetItems}
        />
      )}
    </>
  )
}
