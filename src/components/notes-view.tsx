import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatDistanceToNow } from 'date-fns'
import { AtSign, Link2, Pencil, Plus, StickyNote, Trash2, User as UserIcon, X } from 'lucide-react'
import { MarkdownContent } from '@/components/markdown-content'
import { Badge, Button, IconButton, Input, Select, Skeleton, Textarea } from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import {
  createBoardNote,
  deleteBoardNote,
  fetchBoardNotes,
  updateBoardNote,
} from '@/lib/api-client'
import { boardPassword } from '@/lib/board-writes'
import { dedupeFetch, getCached, invalidateCache, setCached } from '@/lib/client-cache'
import { cn } from '@/lib/utils'
import type { BoardNote, Card, Column, DirectoryUser } from '@/types'

const NOTES_CACHE_TTL_MS = 30_000

export interface NoteDraft {
  cardId?: string | null
  title?: string
  addressedNotificationId?: string
  taggedUserId?: string
}

export interface NotesViewProps {
  boardId: string
  cards: Card[]
  columns: Column[]
  teamMembers: DirectoryUser[]
  readOnly?: boolean
  canCreateNotes?: boolean
  canEditNote?: (note: BoardNote) => boolean
  canDeleteNote?: (note: BoardNote) => boolean
  isBoardOwner?: boolean
  isOwnedBoard?: boolean
  realtimeVersion?: number
  initialDraft?: NoteDraft | null
  onDraftConsumed?: () => void
  onMutated?: () => void
  onOpenCard?: (card: Card) => void
  onError?: (msg: string) => void
}

function formatNoteTime(iso: string, dateLocale: ReturnType<typeof useI18n>['dateLocale']): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return formatDistanceToNow(date, { addSuffix: true, locale: dateLocale })
}

export default function NotesView({
  boardId,
  cards,
  columns,
  teamMembers,
  readOnly = false,
  canCreateNotes,
  canEditNote,
  canDeleteNote,
  isBoardOwner = false,
  isOwnedBoard = true,
  realtimeVersion = 0,
  initialDraft = null,
  onDraftConsumed,
  onMutated,
  onOpenCard,
  onError,
}: NotesViewProps) {
  const allowCreate = !readOnly && (canCreateNotes ?? true)
  const { user } = useAuth()
  const { locale, messages, dateLocale } = useI18n()
  const isAr = locale === 'ar'
  const notesCacheKey = `notes:${boardId}`
  const initialCachedNotes = getCached<BoardNote[]>(notesCacheKey, NOTES_CACHE_TTL_MS)
  const [notes, setNotes] = useState<BoardNote[]>(() => initialCachedNotes?.data ?? [])
  const [loading, setLoading] = useState(() => initialCachedNotes === null)
  const [taskFilter, setTaskFilter] = useState<string>('all')
  const [taggedMeOnly, setTaggedMeOnly] = useState(false)

  const [composerOpen, setComposerOpen] = useState(false)
  const [editingNote, setEditingNote] = useState<BoardNote | null>(null)
  const [title, setTitle] = useState('')
  const [authorName, setAuthorName] = useState('')
  const [cardId, setCardId] = useState('')
  const [taggedUserIds, setTaggedUserIds] = useState<string[]>([])
  const [addressedNotificationId, setAddressedNotificationId] = useState<string | undefined>(
    undefined
  )
  const [body, setBody] = useState('')
  const [previewBody, setPreviewBody] = useState(false)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const hasLoadedRef = useRef(initialCachedNotes !== null)
  const prevRealtimeRef = useRef(realtimeVersion)

  const loadNotes = useCallback(
    async (force = false) => {
      const cached = force ? null : getCached<BoardNote[]>(notesCacheKey, NOTES_CACHE_TTL_MS)
      if (cached) {
        setNotes(cached.data)
        hasLoadedRef.current = true
        setLoading(false)
        if (cached.fresh) return
      } else if (!hasLoadedRef.current) {
        setLoading(true)
      }
      try {
        const fetched = await dedupeFetch(
          notesCacheKey,
          async () => (await fetchBoardNotes(boardId, boardPassword(boardId))).notes,
          { ttlMs: force ? 0 : NOTES_CACHE_TTL_MS, force }
        )
        setNotes(fetched)
        hasLoadedRef.current = true
      } catch (err) {
        onError?.(err instanceof Error ? err.message : 'Could not load board notes.')
      } finally {
        setLoading(false)
      }
    },
    [boardId, notesCacheKey, onError]
  )

  useEffect(() => {
    const cached = getCached<BoardNote[]>(notesCacheKey, NOTES_CACHE_TTL_MS)
    if (cached) {
      setNotes(cached.data)
      hasLoadedRef.current = true
      setLoading(false)
    } else {
      hasLoadedRef.current = false
    }
  }, [boardId, notesCacheKey])

  useEffect(() => {
    const realtimeChanged = prevRealtimeRef.current !== realtimeVersion
    prevRealtimeRef.current = realtimeVersion
    if (realtimeChanged) {
      invalidateCache(notesCacheKey)
    }
    void loadNotes(realtimeChanged)
  }, [loadNotes, notesCacheKey, realtimeVersion])

  useEffect(() => {
    if (!initialDraft || !allowCreate) return
    setEditingNote(null)
    setTitle(initialDraft.title ?? '')
    setAuthorName(user?.name ?? '')
    setCardId(initialDraft.cardId ?? '')
    setTaggedUserIds(initialDraft.taggedUserId ? [initialDraft.taggedUserId] : [])
    setAddressedNotificationId(initialDraft.addressedNotificationId)
    setBody('')
    setPreviewBody(false)
    setFormError('')
    setComposerOpen(true)
    onDraftConsumed?.()
  }, [allowCreate, initialDraft, onDraftConsumed, user?.name])

  const cardById = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards])
  const columnNameById = useMemo(
    () => new Map(columns.map((column) => [column.id, column.name])),
    [columns]
  )

  const cardsByColumn = useMemo(() => {
    return columns
      .map((column) => ({
        column,
        cards: cards
          .filter((card) => card.column_id === column.id)
          .sort((a, b) => a.position - b.position),
      }))
      .filter((group) => group.cards.length > 0)
  }, [cards, columns])

  const openNewComposer = () => {
    setEditingNote(null)
    setTitle('')
    setAuthorName(user?.name ?? '')
    setCardId(taskFilter !== 'all' && taskFilter !== 'unlinked' ? taskFilter : '')
    setTaggedUserIds([])
    setAddressedNotificationId(undefined)
    setBody('')
    setPreviewBody(false)
    setFormError('')
    setComposerOpen(true)
  }

  const openEditComposer = (note: BoardNote) => {
    setEditingNote(note)
    setTitle(note.title)
    setAuthorName(note.author_name)
    setCardId(note.card_id ?? '')
    setTaggedUserIds(note.tagged_user_ids ?? [])
    setAddressedNotificationId(undefined)
    setBody(note.body)
    setPreviewBody(false)
    setFormError('')
    setComposerOpen(true)
  }

  const closeComposer = () => {
    setComposerOpen(false)
    setEditingNote(null)
    setAddressedNotificationId(undefined)
    setFormError('')
  }

  const toggleTag = (userId: string) => {
    setTaggedUserIds((current) =>
      current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId]
    )
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError('')

    const trimmedTitle = title.trim()
    const trimmedBody = body.trim()
    const trimmedAuthor = authorName.trim()

    if (!trimmedTitle) {
      setFormError(isAr ? 'أدخل عنوان الملاحظة.' : 'Enter a note title.')
      return
    }
    if (!trimmedBody) {
      setFormError(isAr ? 'اكتب نص الملاحظة.' : 'Write a note body.')
      return
    }

    setSaving(true)
    try {
      if (editingNote) {
        const res = await updateBoardNote(
          boardId,
          editingNote.id,
          {
            title: trimmedTitle,
            body: trimmedBody,
            card_id: cardId || null,
            tagged_user_ids: taggedUserIds,
          },
          boardPassword(boardId)
        )
        setNotes((current) => {
          const next = current.map((n) => (n.id === editingNote.id ? res.note : n))
          setCached(notesCacheKey, next)
          return next
        })
        onMutated?.()
      } else {
        const res = await createBoardNote(
          boardId,
          {
            title: trimmedTitle,
            body: trimmedBody,
            card_id: cardId || null,
            ...(trimmedAuthor ? { author_name: trimmedAuthor } : {}),
            tagged_user_ids: taggedUserIds,
            ...(addressedNotificationId
              ? { addressed_notification_id: addressedNotificationId }
              : {}),
          },
          boardPassword(boardId)
        )
        setNotes((current) => {
          const next = [res.note, ...current]
          setCached(notesCacheKey, next)
          return next
        })
        onMutated?.()
      }
      closeComposer()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save note.'
      setFormError(msg)
      onError?.(msg)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (note: BoardNote) => {
    setDeletingId(note.id)
    try {
      await deleteBoardNote(boardId, note.id, boardPassword(boardId))
      setNotes((current) => {
        const next = current.filter((item) => item.id !== note.id)
        setCached(notesCacheKey, next)
        return next
      })
      if (editingNote?.id === note.id) {
        closeComposer()
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Could not delete note.')
    } finally {
      setDeletingId(null)
    }
  }

  const filteredNotes = useMemo(() => {
    return notes.filter((note) => {
      if (taskFilter === 'unlinked' && note.card_id !== null) return false
      if (taskFilter !== 'all' && taskFilter !== 'unlinked' && note.card_id !== taskFilter) {
        return false
      }
      if (taggedMeOnly && user) {
        const tagged =
          note.tagged_user_ids.includes(user.id) ||
          note.tagged_users.some((taggedUser) => taggedUser.user_id === user.id)
        if (!tagged) return false
      }
      return true
    })
  }, [notes, taskFilter, taggedMeOnly, user])

  const canModifyNote = (note: BoardNote) => {
    if (readOnly) return false
    if (isBoardOwner || !isOwnedBoard) return true
    return Boolean(user && note.author_id !== null && note.author_id === user.id)
  }

  const taggedMeCount = useMemo(() => {
    if (!user) return 0
    return notes.filter(
      (note) =>
        note.tagged_user_ids.includes(user.id) ||
        note.tagged_users.some((taggedUser) => taggedUser.user_id === user.id)
    ).length
  }, [notes, user])

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-panel border border-subtle bg-surface p-2.5">
        <div className="min-w-0 w-full flex-1 sm:min-w-[12rem] sm:max-w-xs">
          <Select
            aria-label={isAr ? 'تصفية الملاحظات حسب المهمة' : 'Filter notes by linked task'}
            value={taskFilter}
            onChange={(e) => setTaskFilter(e.target.value)}
            className="sm:h-8 sm:text-xs"
          >
            <option value="all">
              {messages.views.notesFilterCardAll} ({notes.length})
            </option>
            <option value="unlinked">
              {isAr ? 'ملاحظات غير مرتبطة' : 'Unlinked notes'}
            </option>
            {cardsByColumn.map(({ column, cards: colCards }) => (
              <optgroup key={column.id} label={column.name}>
                {colCards.map((card) => (
                  <option key={card.id} value={card.id}>
                    {card.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </div>

        {user && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={taggedMeOnly}
            onClick={() => setTaggedMeOnly((prev) => !prev)}
            className={cn(
              'border border-subtle',
              taggedMeOnly && 'border-accent bg-accent-soft text-accent hover:bg-accent-soft hover:text-accent'
            )}
          >
            <AtSign />
            {messages.views.notesTaggedMe}
            {taggedMeCount > 0 && (
              <span className="font-mono text-2xs tabular-nums">({taggedMeCount})</span>
            )}
          </Button>
        )}

        {allowCreate && (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={openNewComposer}
            className="ms-auto"
          >
            <Plus />
            {messages.views.notesNew}
          </Button>
        )}
      </div>

      {composerOpen && !readOnly && (
        <form
          onSubmit={handleSave}
          className="rounded-panel border border-subtle bg-surface-raised p-4 shadow-popover"
          noValidate
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-fg">
              {editingNote ? messages.views.notesEdit : messages.views.notesNew}
            </h2>
            <IconButton label={messages.common.close} size="sm" icon={<X />} onClick={closeComposer} />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="note-title" className="mb-1.5 block text-xs font-medium text-muted">
                {messages.views.notesTitleLabel}
              </label>
              <Input
                id="note-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={messages.views.notesTitlePlaceholder}
                disabled={saving}
                autoFocus
                required
              />
            </div>

            <div>
              <label htmlFor="note-author" className="mb-1.5 block text-xs font-medium text-muted">
                {messages.views.notesAuthorLabel}
              </label>
              <Input
                id="note-author"
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                placeholder={messages.views.notesAuthorPlaceholder}
                disabled={saving || Boolean(editingNote)}
              />
            </div>
          </div>

          <div className="mt-3">
            <label htmlFor="note-card" className="mb-1.5 block text-xs font-medium text-muted">
              {messages.views.notesLinkCardLabel}
            </label>
            <Select
              id="note-card"
              value={cardId}
              onChange={(e) => setCardId(e.target.value)}
              disabled={saving}
            >
              <option value="">{messages.views.notesNoCard}</option>
              {cardsByColumn.map(({ column, cards: colCards }) => (
                <optgroup key={column.id} label={column.name}>
                  {colCards.map((card) => (
                    <option key={card.id} value={card.id}>
                      {card.title}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </div>

          <div className="mt-3">
            <span className="mb-1.5 block text-xs font-medium text-muted">
              {messages.views.notesTagTeammatesLabel}
            </span>
            {teamMembers.length > 0 ? (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={messages.views.notesTagTeammatesLabel}>
                {teamMembers.map((member) => {
                  const selected = taggedUserIds.includes(member.user_id)
                  return (
                    <button
                      key={member.user_id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleTag(member.user_id)}
                      disabled={saving}
                      className={cn(
                        'focus-ring inline-flex items-center gap-1 rounded-control border px-2 py-1 text-xs transition-colors duration-fast',
                        selected
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-subtle bg-surface text-muted hover:border-strong hover:text-fg'
                      )}
                    >
                      <span>@{member.name}</span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <p className="text-xs text-subtle">
                {messages.board.noTeammatesYet}
              </p>
            )}
          </div>

          <div className="mt-3">
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="note-body" className="block text-xs font-medium text-muted">
                {messages.views.notesBodyLabel}
              </label>
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto px-0"
                onClick={() => setPreviewBody((prev) => !prev)}
              >
                {previewBody ? messages.common.edit : messages.common.preview}
              </Button>
            </div>
            {previewBody ? (
              <div className="prose min-h-24 max-w-none rounded-control border border-subtle bg-surface px-2.5 py-2 text-sm">
                <MarkdownContent>{body}</MarkdownContent>
              </div>
            ) : (
              <Textarea
                id="note-body"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder={messages.views.notesBodyPlaceholder}
                disabled={saving}
                required
              />
            )}
          </div>

          {formError && (
            <p role="alert" className="mt-2 text-xs text-danger">
              {formError}
            </p>
          )}

          <div className="mt-4 flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={closeComposer} disabled={saving}>
              {messages.common.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? `${messages.common.saving}…` : messages.common.save}
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {[0, 1, 2, 3].map((item) => (
            <div
              key={item}
              className="rounded-panel border border-subtle bg-surface p-4 space-y-2"
            >
              <Skeleton className="h-5 w-1/2" />
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-16 w-full" />
            </div>
          ))}
        </div>
      ) : filteredNotes.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-panel border border-dashed border-subtle bg-surface px-6 py-12 text-center">
          <StickyNote aria-hidden className="mb-2 size-6 text-subtle" />
          <p className="text-sm font-medium text-fg">
            {notes.length === 0
              ? isAr
                ? 'لا توجد ملاحظات على هذه اللوحة بعد'
                : 'No notes on this board yet'
              : isAr
                ? 'لا توجد ملاحظات مطابقة'
                : 'No matching notes'}
          </p>
          <p className="mt-1 max-w-sm text-xs text-muted">
            {notes.length === 0
              ? messages.views.notesEmpty
              : isAr
                ? 'جرّب تغيير مرشح المهام أو خيار الإشارات لرؤية ملاحظات أخرى.'
                : 'Adjust the task filter or Tagged me toggle to see other notes.'}
          </p>
          {allowCreate && notes.length === 0 && (
            <Button type="button" variant="primary" size="sm" className="mt-4" onClick={openNewComposer}>
              <Plus />
              {messages.views.notesNew}
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredNotes.map((note) => {
            const linkedCard = note.card_id ? cardById.get(note.card_id) : undefined
            const linkedColumnName = linkedCard
              ? columnNameById.get(linkedCard.column_id)
              : undefined
            const taggedUsers =
              note.tagged_users.length > 0
                ? note.tagged_users
                : note.tagged_user_ids
                    .map((id) => teamMembers.find((member) => member.user_id === id))
                    .filter((m): m is DirectoryUser => Boolean(m))
            const defaultModify = canModifyNote(note)
            const allowEdit = !readOnly && (canEditNote ? canEditNote(note) : defaultModify)
            const allowDelete = !readOnly && (canDeleteNote ? canDeleteNote(note) : defaultModify)

            return (
              <article
                key={note.id}
                className="flex flex-col rounded-panel border border-subtle bg-surface-raised p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-semibold text-fg">{note.title}</h3>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Badge variant="neutral">
                        <UserIcon aria-hidden className="size-2.5" />
                        {note.author_name}
                      </Badge>
                      <span className="text-2xs text-subtle">
                        {formatNoteTime(note.updated_at || note.created_at, dateLocale)}
                      </span>
                    </div>
                  </div>

                  {(allowEdit || allowDelete) && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      {allowEdit && (
                        <IconButton
                          label={`${messages.views.notesEdit}: ${note.title}`}
                          size="sm"
                          icon={<Pencil />}
                          onClick={() => openEditComposer(note)}
                        />
                      )}
                      {allowDelete && (
                        <IconButton
                          label={`${messages.views.notesDelete}: ${note.title}`}
                          size="sm"
                          icon={<Trash2 />}
                          disabled={deletingId === note.id}
                          onClick={() => void handleDelete(note)}
                        />
                      )}
                    </div>
                  )}
                </div>

                {(linkedCard || note.card_title || taggedUsers.length > 0) && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {linkedCard ? (
                      <button
                        type="button"
                        onClick={() => onOpenCard?.(linkedCard)}
                        className="focus-ring inline-flex max-w-full items-center gap-1 rounded-tag border border-subtle bg-surface px-2 py-0.5 text-2xs font-medium text-fg transition-colors duration-fast hover:border-strong hover:bg-surface-hover"
                      >
                        <Link2 aria-hidden className="size-2.5 shrink-0 text-accent" />
                        <span className="truncate">{linkedCard.title}</span>
                        {linkedColumnName && (
                          <span className="shrink-0 text-subtle">({linkedColumnName})</span>
                        )}
                      </button>
                    ) : (
                      note.card_title && (
                        <Badge variant="neutral">
                          <Link2 aria-hidden className="size-2.5" />
                          {note.card_title}
                        </Badge>
                      )
                    )}

                    {taggedUsers.map((tagged) => (
                      <Badge key={tagged.user_id} variant="accent">
                        @{tagged.name}
                      </Badge>
                    ))}
                  </div>
                )}

                <div className="prose mt-3 max-w-none flex-1 text-sm">
                  <MarkdownContent>{note.body}</MarkdownContent>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
