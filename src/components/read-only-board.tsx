'use client'

import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ExternalLink, Eye, Link2, Mail, Phone } from 'lucide-react'
import { Badge, Button, Skeleton } from '@/components/ui'
import { BoardExpirationTimer } from '@/components/board-expiration-timer'
import { useI18n } from '@/contexts/locale-context'
import { useHoursLeft } from '@/hooks/use-board-expiration'
import Navbar from '@/components/navbar'
import { createClient } from '@/lib/api-client'
import { splitBacklog } from '@/lib/backlog'
import { formatDueDate, isDueSoon } from '@/lib/date-utils'
import { cn } from '@/lib/utils'
import { LinkCopyButton } from '@/components/link-copy-button'
import { getCardLinkKind, isSafeCardLinkUrl } from '@shared/links'
import type { BoardTag, Card, Column } from '@/types'
import { HorizontalScrollArea } from '@/components/horizontal-scroll-area'

interface SharedBoard {
  status: string
  board: { name: string; expires_at: string | null }
  columns: Omit<Column, 'board_id'>[]
  cards: Card[]
  tags?: BoardTag[]
}

function ReadOnlyCard({ card, tags = [] }: { card: Card; tags?: BoardTag[] }) {
  const cardTags =
    card.tag_ids && card.tag_ids.length > 0
      ? tags.filter((tag) => card.tag_ids?.includes(tag.id))
      : []
  const links = card.links ?? []

  return (
    <li
      data-card
      className="relative min-w-0 rounded-card border border-subtle bg-surface-raised px-2.5 py-2"
    >
      {card.color && (
        <span
          aria-hidden
          className="absolute inset-y-1 start-0 w-[3px] rounded-full"
          style={{ backgroundColor: card.color }}
        />
      )}
      <span aria-hidden data-card-glyphs />
      <p
        data-card-title
        className={cn('line-clamp-2 text-sm text-fg', !card.description && 'font-medium')}
      >
        {card.title}
      </p>
      {card.description && <p className="mt-1 line-clamp-2 text-xs text-muted">{card.description}</p>}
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
                className="inline-flex max-w-[12rem] items-center rounded-tag border border-subtle bg-surface hover:border-strong"
              >
                <a
                  href={link.url}
                  target={isExternal ? '_blank' : undefined}
                  rel={isExternal ? 'noopener noreferrer' : undefined}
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
        </div>
      )}
      {card.due_date && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <Badge variant={isDueSoon(card.due_date) ? 'danger' : 'neutral'}>
            {formatDueDate(card.due_date)}
          </Badge>
        </div>
      )}
    </li>
  )
}

function ReadOnlyColumn({
  name,
  cards,
  tags = [],
  emptyLabel,
}: {
  name: string
  cards: Card[]
  tags?: BoardTag[]
  emptyLabel: string
}) {
  return (
    <section
      aria-label={name}
      data-column
      className="flex min-w-0 w-column shrink-0 flex-col rounded-panel border border-subtle bg-surface"
    >
      <header data-column-head className="flex items-center gap-2 px-2 py-2">
        <h2
          data-column-name
          className="min-w-0 flex-1 truncate text-xs font-medium uppercase tracking-wide text-muted"
        >
          {name}
        </h2>
        <span data-column-count className="font-mono text-2xs tabular-nums">
          {cards.length}
        </span>
      </header>
      <ul
        data-card-list
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 pt-0 scrollbar-thin"
      >
        {cards.map((card) => (
          <ReadOnlyCard key={card.id} card={card} tags={tags} />
        ))}
        {cards.length === 0 && (
          <li
            data-card-empty
            className="rounded-card border border-dashed border-subtle py-6 text-center text-xs text-subtle"
          >
            {emptyLabel}
          </li>
        )}
      </ul>
    </section>
  )
}

export default function ReadOnlyBoard({ viewToken }: { viewToken: string }) {
  const { messages } = useI18n()
  const client = useMemo(createClient, [])
  const [board, setBoard] = useState<SharedBoard | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const hoursLeft = useHoursLeft(board?.board.expires_at ?? null)

  useEffect(() => {
    let cancelled = false

    const loadSharedBoard = async () => {
      const { data } = await client.rpc('board_read_shared', { view_token_param: viewToken })
      if (cancelled) return

      const shared = data as SharedBoard | null
      setBoard(shared?.status === 'ok' ? shared : null)
      setIsLoading(false)
    }

    loadSharedBoard()
    return () => {
      cancelled = true
    }
  }, [viewToken, client])

  if (isLoading) {
    return (
      <div className="flex h-full flex-col overflow-hidden bg-canvas">
        <div className="flex flex-1 gap-3 px-3 pb-3 pt-3">
          {[0, 1, 2].map((column) => (
            <div
              key={column}
              className="w-column shrink-0 rounded-panel border border-subtle bg-surface p-2"
            >
              <Skeleton className="mb-2 h-5 w-24" />
              <div className="flex flex-col gap-2">
                {[0, 1, 2, 3].map((card) => (
                  <Skeleton key={card} className="h-12 w-full rounded-card" />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (!board) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-canvas px-4 text-center">
        <h1 className="text-xl font-semibold text-fg">{messages.board.boardNotFoundTitle}</h1>
        <p className="text-sm text-muted">{messages.board.boardNotFoundDesc}</p>
        <Button asChild variant="primary">
          <Link to="/">{messages.home.backHome}</Link>
        </Button>
      </div>
    )
  }

  const { backlog, columns } = splitBacklog(board.columns)
  const cardsIn = (columnId: string) => board.cards.filter((card) => card.column_id === columnId)
  return (
    <div className="flex h-full flex-col overflow-hidden bg-canvas">
      <Navbar readOnly boardName={board.board.name} expiresAt={board.board.expires_at} />

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-subtle bg-surface px-3 py-2">
        <Eye aria-hidden className="size-3.5 shrink-0 text-muted" />
        <p className="text-xs text-muted">{messages.navbar.readOnly}</p>
        <span aria-hidden className="text-subtle">
          &middot;
        </span>
        <p className="min-w-0 truncate text-xs font-medium text-fg">{board.board.name}</p>
        {hoursLeft !== null && <BoardExpirationTimer hoursLeft={hoursLeft} />}
      </div>

      <HorizontalScrollArea
        aria-label={board.board.name}
        viewportClassName="flex h-full min-h-0 gap-3 px-3 py-3"
      >
        {backlog && (
          <ReadOnlyColumn
            name={messages.board.backlog}
            cards={cardsIn(backlog.id)}
            tags={board.tags}
            emptyLabel={messages.board.emptyBacklog}
          />
        )}
        {columns.map((column) => (
          <ReadOnlyColumn
            key={column.id}
            name={column.name}
            cards={cardsIn(column.id)}
            tags={board.tags}
            emptyLabel={messages.board.emptyColumn}
          />
        ))}
      </HorizontalScrollArea>
    </div>
  )
}
