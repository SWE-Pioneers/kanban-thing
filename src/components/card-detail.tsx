'use client'

import { useState } from 'react'
import { format } from 'date-fns'
import { Check, Copy, ExternalLink, Link2, Mail, Pencil, Phone, Trash2, User, Users } from 'lucide-react'
import { MarkdownContent } from '@/components/markdown-content'
import { Badge, Button, Modal, ModalFooter, Select } from '@/components/ui'
import { LinkCopyButton } from '@/components/link-copy-button'
import { useI18n } from '@/contexts/locale-context'
import { BACKLOG_NAME } from '@/lib/backlog'
import { formatDueDate, isDueSoon } from '@/lib/date-utils'
import { parseChecklist, toggleChecklistItem, withoutChecklist } from '@/lib/checklist'
import {
  formatCardLinkDisplay,
  getCardLinkKind,
  isSafeCardLinkUrl,
} from '@shared/links'
import type { BoardTag, Card } from '@/types'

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

interface CardDetailProps {
  card: Card
  columnName: string
  boardTags?: BoardTag[]
  moveTargets?: { id: string; name: string }[]
  readOnly?: boolean
  canEdit?: boolean
  canDelete?: boolean
  canMove?: boolean
  onClose: () => void
  onEdit: (card: Card) => void
  onDelete: (card: Card) => void
  onMoveCard?: (card: Card, toColumnId: string) => void | Promise<void>
  onSaveDescription: (card: Card, description: string) => Promise<void>
}

export default function CardDetail({
  card,
  columnName,
  boardTags = [],
  moveTargets,
  readOnly = false,
  canEdit,
  canDelete,
  canMove,
  onClose,
  onEdit,
  onDelete,
  onMoveCard,
  onSaveDescription,
}: CardDetailProps) {
  const { messages, format: formatMsg, dateLocale } = useI18n()
  const [copiedId, setCopiedId] = useState(false)
  const allowEdit = !readOnly && (canEdit ?? true)
  const allowDelete = !readOnly && (canDelete ?? true)
  const allowMove =
    !readOnly &&
    Boolean(canMove) &&
    Boolean(moveTargets && moveTargets.length > 1) &&
    Boolean(onMoveCard)
  const localizeColumnName = (name: string) =>
    name === BACKLOG_NAME ? messages.board.backlog : name
  const displayColumnName = localizeColumnName(columnName)
  const description = card.description ?? ''
  const checklist = parseChecklist(description)
  const done = checklist.filter((item) => item.checked).length
  const prose = withoutChecklist(description).trim()
  const assignees = card.assignees ?? []
  const links = card.links ?? []
  const cardTags =
    card.tag_ids && card.tag_ids.length > 0
      ? boardTags.filter((tag) => card.tag_ids?.includes(tag.id))
      : []
  const creatorName = card.created_by_name?.trim() || null
  const taskNumber = formatTaskNumber(card)
  const createdDate = card.created_at ? new Date(card.created_at) : null
  const createdAtLabel =
    createdDate && !Number.isNaN(createdDate.getTime())
      ? format(createdDate, 'MMM d, yyyy HH:mm', { locale: dateLocale })
      : null

  return (
    <Modal open onClose={onClose} title={card.title} size="lg">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge dot={card.color ?? undefined}>
            <bdi>{displayColumnName}</bdi>
          </Badge>
          {card.due_date && (
            <Badge variant={isDueSoon(card.due_date) ? 'danger' : 'neutral'}>
              {formatDueDate(card.due_date)}
            </Badge>
          )}
          {cardTags.map((tag) => (
            <Badge key={tag.id} dot={tag.color ?? '#64748b'}>
              {tag.name}
            </Badge>
          ))}
          <button
            type="button"
            dir="ltr"
            title={`#${taskNumber}`}
            onClick={() => {
              void navigator.clipboard?.writeText(taskNumber)
              setCopiedId(true)
              setTimeout(() => setCopiedId(false), 1800)
            }}
            className="focus-ring ms-auto inline-flex min-h-8 items-center gap-1 rounded-tag border border-subtle bg-surface px-2 py-1 font-mono text-2xs tabular-nums text-subtle hover:border-strong hover:text-fg sm:min-h-0 sm:px-1.5 sm:py-0.5"
          >
            <span>#{taskNumber}</span>
            {copiedId ? (
              <Check aria-hidden className="size-3 text-accent" />
            ) : (
              <Copy aria-hidden className="size-3" />
            )}
          </button>
        </div>

        {allowMove && moveTargets && onMoveCard && (
          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2">
            <label
              htmlFor="card-detail-column"
              className="shrink-0 text-xs font-medium text-muted"
            >
              {messages.board.columnLabel}
            </label>
            <div className="min-w-0 flex-1 sm:max-w-xs">
              <Select
                id="card-detail-column"
                value={card.column_id}
                onChange={(e) => {
                  const nextColumnId = e.target.value
                  if (nextColumnId && nextColumnId !== card.column_id) {
                    void onMoveCard(card, nextColumnId)
                  }
                }}
              >
                {moveTargets.map((target) => (
                  <option key={target.id} value={target.id}>
                    {localizeColumnName(target.name)}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        )}

        {(creatorName || createdAtLabel) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            {creatorName && (
              <span className="inline-flex items-center gap-1.5">
                <User aria-hidden className="size-3.5 text-subtle" />
                <span>{formatMsg(messages.board.createdBy, { name: creatorName })}</span>
              </span>
            )}
            {createdAtLabel && (
              <time dateTime={card.created_at} className="text-2xs tabular-nums text-subtle ltr:font-mono">
                {createdAtLabel}
              </time>
            )}
          </div>
        )}

        {assignees.length > 0 && (
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted">
              <Users aria-hidden className="size-3.5" />
              <span>{messages.board.assignees}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {assignees.map((assignee) => (
                <span
                  key={assignee.user_id}
                  className="inline-flex items-center gap-1.5 rounded-control border border-subtle bg-surface px-2 py-1 text-xs text-fg"
                >
                  <span
                    aria-hidden
                    className="flex size-4 shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono text-2xs font-semibold text-accent"
                  >
                    {initialsFor(assignee.name)}
                  </span>
                  <span>{assignee.name}</span>
                </span>
              ))}
            </div>
          </div>
        )}

        {links.length > 0 && (
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted">
              <Link2 aria-hidden className="size-3.5" />
              <span>{messages.board.attachedLinks}</span>
            </div>
            <ul className="space-y-1.5">
              {links.map((link) => {
                const safe = isSafeCardLinkUrl(link.url)
                const kind = getCardLinkKind(link.url)
                const Icon = kind === 'tel' ? Phone : kind === 'mailto' ? Mail : Link2
                const isExternal = kind === 'http'
                return (
                  <li key={link.id} className="flex items-center gap-1.5">
                    {safe ? (
                      <>
                        <a
                          href={link.url}
                          target={isExternal ? '_blank' : undefined}
                          rel={isExternal ? 'noopener noreferrer' : undefined}
                          className="focus-ring flex min-w-0 flex-1 items-center gap-2 rounded-control border border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg transition-colors duration-fast hover:border-strong hover:bg-surface-hover"
                        >
                          <Icon aria-hidden className="size-3.5 shrink-0 text-accent" />
                          <span className="min-w-0 flex-1 truncate font-medium">{link.label}</span>
                          <span
                            dir="ltr"
                            className="hidden max-w-[14rem] truncate text-2xs text-subtle sm:inline"
                          >
                            {formatCardLinkDisplay(link.url)}
                          </span>
                          {isExternal && (
                            <ExternalLink
                              aria-hidden
                              className="size-3 shrink-0 text-muted rtl:scale-x-[-1]"
                            />
                          )}
                        </a>
                        <LinkCopyButton url={link.url} label={link.label} />
                      </>
                    ) : (
                      <span className="flex min-w-0 flex-1 items-center gap-2 rounded-control border border-subtle bg-surface px-2.5 py-1.5 text-xs text-muted">
                        <Link2 aria-hidden className="size-3.5 shrink-0" />
                        <span className="truncate">{link.label}</span>
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {checklist.length > 0 && (
          <div>
            <div className="mb-1.5 flex items-center gap-2">
              <span className="text-xs font-medium text-muted">{messages.board.checklist}</span>
              <span className="font-mono text-2xs tabular-nums text-subtle">
                {done}/{checklist.length}
              </span>
            </div>
            <ul aria-label={messages.board.checklist} className="space-y-0.5">
              {checklist.map((item) => (
                <li key={item.index}>
                  <label className="flex cursor-pointer items-start gap-2 rounded-control px-1.5 py-1.5 text-sm text-fg hover:bg-surface-hover sm:py-1">
                    <input
                      type="checkbox"
                      checked={item.checked}
                      disabled={!allowEdit}
                      onChange={() => {
                        if (allowEdit) {
                          void onSaveDescription(card, toggleChecklistItem(description, item.index))
                        }
                      }}
                      className="focus-ring mt-0.5 size-4 shrink-0 accent-accent sm:size-3.5"
                    />
                    <span dir="auto" className={item.checked ? 'text-subtle line-through' : undefined}>
                      {item.text}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )}

        {prose ? (
          <div dir="auto" className="prose max-w-none text-sm">
            <MarkdownContent>{prose}</MarkdownContent>
          </div>
        ) : (
          checklist.length === 0 && (
            <p className="text-sm text-subtle">{messages.board.noDescription}</p>
          )
        )}
      </div>

      <ModalFooter className="flex-wrap">
        {allowDelete && (
          <Button variant="danger" onClick={() => onDelete(card)} className="me-auto">
            <Trash2 />
            {messages.board.deleteCard}
          </Button>
        )}
        <Button variant="ghost" onClick={onClose}>
          {messages.common.close}
        </Button>
        {allowEdit && (
          <Button variant="primary" onClick={() => onEdit(card)}>
            <Pencil />
            {messages.common.edit}
          </Button>
        )}
      </ModalFooter>
    </Modal>
  )
}
