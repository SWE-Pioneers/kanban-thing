'use client'

import { useDroppable } from '@dnd-kit/core'
import { Plus } from 'lucide-react'
import { useI18n } from '@/contexts/locale-context'
import type { Card } from '@/types'
import { CardList } from './board/card-list'
import type { CardActions } from './sortable-card'

interface BacklogProps extends CardActions {
  columnId: string
  cards: Card[]
  emptyLabel: string
  canAddCard?: boolean
  onAddCard: (columnId: string) => void
}

export default function Backlog({ columnId, cards, emptyLabel, canAddCard, onAddCard, ...actions }: BacklogProps) {
  const { messages } = useI18n()
  const { setNodeRef } = useDroppable({ id: columnId })
  const allowAdd = !actions.readOnly && (canAddCard ?? true)

  return (
    <section
      ref={setNodeRef}
      aria-label={messages.board.backlog}
      data-column
      data-column-id={columnId}
      className="flex min-w-0 w-[84vw] max-w-[18.5rem] shrink-0 snap-start flex-col rounded-panel border border-subtle bg-surface sm:w-column sm:max-w-none"
    >
      <header data-column-head className="flex items-center gap-2 px-2 py-2">
        <h2
          data-column-name
          className="min-w-0 flex-1 truncate text-xs font-medium uppercase tracking-wide text-muted"
        >
          {messages.board.backlog}
        </h2>
        <span data-column-count className="font-mono text-2xs tabular-nums">
          {cards.length}
        </span>
      </header>

      <CardList columnId={columnId} cards={cards} emptyLabel={emptyLabel} {...actions} />

      {allowAdd && (
        <button
          onClick={() => onAddCard(columnId)}
          data-add-card-for={columnId}
          className="touch-target focus-ring m-2 mt-0 flex items-center gap-1.5 rounded-control px-2 py-1.5 text-xs text-subtle hover:bg-surface-hover hover:text-fg"
        >
          <Plus className="size-3.5" />
          {messages.board.addCard}
        </button>
      )}
    </section>
  )
}
