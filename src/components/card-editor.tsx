'use client'

import { useState, useEffect, useRef } from 'react'
import { Ban, Image as ImageIcon, Link2, Mail, Phone, Plus, Tag, Users, X } from 'lucide-react'
import { MarkdownContent } from '@/components/markdown-content'
import { Badge, Button, IconButton, Input, Modal, ModalFooter, Select, Textarea } from '@/components/ui'
import { LinkCopyButton } from '@/components/link-copy-button'
import DueDatePicker from '@/components/due-date-picker'
import { useI18n } from '@/contexts/locale-context'
import { BACKLOG_NAME } from '@/lib/backlog'
import { dayToDueDate, dueDateToDay } from '@/lib/date-utils'
import { LABEL_COLORS, LABEL_COLOR_NAMES } from '@/lib/colors'
import { cn } from '@/lib/utils'
import {
  formatCardLinkDisplay,
  getCardLinkKind,
  normalizeCardLinkUrl,
} from '@shared/links'
import type { BoardTag, CardAssignee, CardImage, CardLink, DirectoryUser } from '@/types'

const CUSTOM_COLOR_PATTERN = /^#(?:[A-Fa-f0-9]{3}|[A-Fa-f0-9]{6})$/

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  return (parts[0] ?? '?').slice(0, 2).toUpperCase()
}

export interface CardEditorData {
  title: string
  description: string
  color: string | null
  due_date: string | null
  column_id?: string
  assignees?: CardAssignee[]
  links?: CardLink[]
  images?: CardImage[]
  tag_ids?: string[]
}

interface CardEditorProps {
  isOpen: boolean
  onClose: () => void
  onSave: (data: CardEditorData) => void | Promise<void>
  taskNumber?: number | null
  columnId?: string
  columnName?: string
  moveTargets?: { id: string; name: string }[]
  canMove?: boolean
  initialData?: CardEditorData
  isEditing?: boolean
  teamMembers?: DirectoryUser[]
  boardTags?: BoardTag[]
  onCreateBoardTag?: (input: { name: string; color: string | null }) => Promise<BoardTag | null>
  onDeleteBoardTag?: (tagId: string) => Promise<void>
}

export default function CardEditor({
  isOpen,
  onClose,
  onSave,
  taskNumber,
  columnId,
  columnName,
  moveTargets,
  canMove = true,
  initialData,
  isEditing,
  teamMembers = [],
  boardTags = [],
  onCreateBoardTag,
  onDeleteBoardTag,
}: CardEditorProps) {
  const { messages, format } = useI18n()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [color, setColor] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [selectedColumnId, setSelectedColumnId] = useState('')
  const [assignees, setAssignees] = useState<CardAssignee[]>([])
  const [links, setLinks] = useState<CardLink[]>([])
  const [images, setImages] = useState<CardImage[]>([])
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([])
  const [newTagName, setNewTagName] = useState('')
  const [newTagColor, setNewTagColor] = useState<string>(LABEL_COLORS[4] ?? '#3b82f6')
  const [tagError, setTagError] = useState('')
  const [creatingTag, setCreatingTag] = useState(false)
  const [linkLabel, setLinkLabel] = useState('')
  const [linkUrl, setLinkUrl] = useState('')
  const [linkError, setLinkError] = useState('')
  const [isPreview, setIsPreview] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [titleError, setTitleError] = useState('')
  const [colorError, setColorError] = useState('')
  const titleRef = useRef<HTMLInputElement>(null)
  const colorRef = useRef<HTMLInputElement>(null)
  const linkLabelRef = useRef<HTMLInputElement>(null)

  // initialData is rebuilt by the parent on every render, so opening is the only safe trigger.
  useEffect(() => {
    if (!isOpen) return

    setTitle(initialData?.title || '')
    setDescription(initialData?.description || '')
    setColor(initialData?.color || '')
    setDueDate(initialData?.due_date ? dueDateToDay(initialData.due_date) : '')
    setSelectedColumnId(initialData?.column_id || columnId || '')
    setAssignees(initialData?.assignees ?? [])
    setLinks(initialData?.links ?? [])
    setImages(initialData?.images ?? [])
    setSelectedTagIds(initialData?.tag_ids ?? [])
    setNewTagName('')
    setTagError('')
    setLinkLabel('')
    setLinkUrl('')
    setLinkError('')
    setIsPreview(false)
    setTitleError('')
    setColorError('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  const toggleAssignee = (member: { user_id: string; name: string; email?: string }) => {
    setAssignees((current) => {
      const exists = current.some((item) => item.user_id === member.user_id)
      if (exists) {
        return current.filter((item) => item.user_id !== member.user_id)
      }
      return [
        ...current,
        {
          user_id: member.user_id,
          name: member.name,
          ...(member.email ? { email: member.email } : {}),
        },
      ]
    })
  }

  const toggleTag = (tagId: string) => {
    setSelectedTagIds((current) =>
      current.includes(tagId) ? current.filter((id) => id !== tagId) : [...current, tagId]
    )
  }

  const handleCreateTag = async () => {
    if (!onCreateBoardTag) return
    const trimmed = newTagName.trim()
    if (!trimmed) {
      setTagError(messages.board.labelNameRequired)
      return
    }
    setCreatingTag(true)
    setTagError('')
    try {
      const created = await onCreateBoardTag({ name: trimmed, color: newTagColor || null })
      if (created) {
        setSelectedTagIds((current) =>
          current.includes(created.id) ? current : [...current, created.id]
        )
        setNewTagName('')
      }
    } catch (error) {
      setTagError(error instanceof Error ? error.message : messages.board.labelNameRequired)
    } finally {
      setCreatingTag(false)
    }
  }

  const handleAddLink = () => {
    const normalized = normalizeCardLinkUrl(linkUrl)
    if (!normalized) {
      setLinkError(messages.board.linkUrlInvalid)
      return
    }

    const label = linkLabel.trim() || normalized.suggestedLabel || normalized.display
    setLinks((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        label,
        url: normalized.url,
      },
    ])
    setLinkLabel('')
    setLinkUrl('')
    setLinkError('')
  }

  const handleRemoveLink = (id: string) => {
    setLinks((current) => current.filter((item) => item.id !== id))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!title.trim()) {
      setTitleError(messages.board.cardTitleRequired)
      titleRef.current?.focus()
      return
    }

    const normalizedColor = color.trim()
    if (normalizedColor && !CUSTOM_COLOR_PATTERN.test(normalizedColor)) {
      setColorError(messages.board.customColourInvalid)
      colorRef.current?.focus()
      return
    }

    setIsSaving(true)
    try {
      await onSave({
        title: title.trim(),
        description,
        color: normalizedColor || null,
        due_date: dueDate ? dayToDueDate(dueDate) : null,
        ...(moveTargets && moveTargets.length > 0 && selectedColumnId
          ? { column_id: selectedColumnId }
          : {}),
        assignees,
        links,
        images,
        tag_ids: selectedTagIds,
      })
      onClose()
    } catch (error) {
      console.error('Failed to save card:', error)
    } finally {
      setIsSaving(false)
    }
  }

  const selectableMembers = [
    ...teamMembers,
    ...assignees
      .filter((a) => !teamMembers.some((m) => m.user_id === a.user_id))
      .map((a) => ({ user_id: a.user_id, name: a.name, email: a.email ?? '', phone: null })),
  ]

  const localizeColumnName = (name: string) =>
    name === BACKLOG_NAME ? messages.board.backlog : name
  const displayColumnName = columnName ? localizeColumnName(columnName) : undefined
  const showColumnPicker =
    canMove && Boolean(moveTargets && moveTargets.length > 1) && Boolean(selectedColumnId)

  const modalTitle = isEditing
    ? messages.board.editCard
    : displayColumnName
      ? format(messages.board.addCardTo, { column: displayColumnName })
      : messages.board.addCard

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title={modalTitle}
      description={typeof taskNumber === 'number' ? `#${taskNumber}` : undefined}
      size="lg"
    >
      <form onSubmit={handleSubmit}>
        <div className="space-y-4">
          <div>
            <label htmlFor="card-title" className="block text-xs font-medium text-muted mb-1.5">
              {messages.board.cardTitle}
            </label>
            <Input
              id="card-title"
              ref={titleRef}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value)
                if (titleError) setTitleError('')
              }}
              placeholder={messages.board.cardTitlePlaceholder}
              aria-invalid={Boolean(titleError)}
              aria-describedby="card-title-error"
              autoFocus
            />
            <p id="card-title-error" role="alert" className="mt-1 min-h-4 text-xs text-danger">
              {titleError}
            </p>
          </div>

          {showColumnPicker && moveTargets && (
            <div>
              <label htmlFor="card-column" className="mb-1.5 block text-xs font-medium text-muted">
                {messages.board.columnLabel}
              </label>
              <Select
                id="card-column"
                value={selectedColumnId}
                onChange={(e) => setSelectedColumnId(e.target.value)}
              >
                {moveTargets.map((target) => (
                  <option key={target.id} value={target.id}>
                    {localizeColumnName(target.name)}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="card-description" className="block text-xs font-medium text-muted">
                {messages.board.description}
              </label>
              <Button
                variant="link"
                size="sm"
                className="h-auto px-0"
                onClick={() => setIsPreview(!isPreview)}
              >
                {isPreview ? messages.common.edit : messages.common.preview}
              </Button>
            </div>
            {isPreview ? (
              <div
                dir="auto"
                className="prose min-h-24 max-w-none rounded-control border border-subtle bg-surface px-2.5 py-2 text-sm"
              >
                <MarkdownContent>{description}</MarkdownContent>
              </div>
            ) : (
              <Textarea
                id="card-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={messages.board.descriptionPlaceholder}
              />
            )}
          </div>

          <div>
            <label htmlFor="card-color" className="block text-xs font-medium text-muted mb-1.5">
              {messages.board.colour}
            </label>
            <div role="radiogroup" aria-label={messages.board.colour} className="flex flex-wrap items-center gap-1.5">
              <IconButton
                role="radio"
                aria-checked={color === ''}
                label={messages.board.noColour}
                size="sm"
                onClick={() => {
                  setColor('')
                  setColorError('')
                }}
                className={cn(color === '' && 'bg-surface-active')}
                icon={<Ban />}
              />
              {LABEL_COLORS.map((swatch) => (
                <IconButton
                  key={swatch}
                  role="radio"
                  aria-checked={color === swatch}
                  label={LABEL_COLOR_NAMES[swatch]}
                  size="sm"
                  onClick={() => {
                    setColor(swatch)
                    setColorError('')
                  }}
                  className={cn(color === swatch && 'bg-surface-active')}
                  icon={
                    <span
                      className="size-3.5 rounded-full"
                      style={{ backgroundColor: swatch }}
                    />
                  }
                />
              ))}
            </div>
            <Input
              id="card-color"
              dir={color ? 'ltr' : undefined}
              ref={colorRef}
              value={color}
              onChange={(e) => {
                setColor(e.target.value)
                if (colorError) setColorError('')
              }}
              className="mt-1.5"
              placeholder={messages.board.customColourPlaceholder}
              aria-invalid={Boolean(colorError)}
              aria-describedby="card-color-error"
            />
            <p id="card-color-error" role="alert" className="mt-1 min-h-4 text-xs text-danger">
              {colorError}
            </p>
          </div>

          <div>
            <label htmlFor="card-due-date" className="block text-xs font-medium text-muted mb-1.5">
              {messages.board.dueDate}
            </label>
            <DueDatePicker id="card-due-date" value={dueDate} onChange={setDueDate} />
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted">
              <Users aria-hidden className="size-3.5" />
              <span>{messages.board.assignees}</span>
            </div>
            {selectableMembers.length > 0 ? (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={messages.board.assignees}>
                {selectableMembers.map((member) => {
                  const selected = assignees.some((item) => item.user_id === member.user_id)
                  return (
                    <button
                      key={member.user_id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleAssignee(member)}
                      className={cn(
                        'focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-control border px-2.5 py-1.5 text-xs transition-colors duration-fast sm:min-h-0 sm:px-2 sm:py-1',
                        selected
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-subtle bg-surface text-muted hover:border-strong hover:text-fg'
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'flex size-4 shrink-0 items-center justify-center rounded-full font-mono text-2xs font-semibold',
                          selected ? 'bg-accent text-accent-fg' : 'bg-surface-hover text-fg'
                        )}
                      >
                        {initialsFor(member.name)}
                      </span>
                      <span>{member.name}</span>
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

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted">
              <Tag aria-hidden className="size-3.5" />
              <span>{messages.board.boardLabels}</span>
            </div>

            {boardTags.length > 0 ? (
              <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label={messages.board.boardLabels}>
                {boardTags.map((tag) => {
                  const selected = selectedTagIds.includes(tag.id)
                  return (
                    <div
                      key={tag.id}
                      className={cn(
                        'inline-flex items-center rounded-control border text-xs transition-colors duration-fast',
                        selected
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-subtle bg-surface text-muted hover:border-strong hover:text-fg'
                      )}
                    >
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleTag(tag.id)}
                        className="focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-control px-2.5 py-1.5 sm:min-h-0 sm:px-2 sm:py-1"
                      >
                        <span
                          aria-hidden
                          className="size-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: tag.color || '#64748b' }}
                        />
                        <span>{tag.name}</span>
                      </button>
                      {onDeleteBoardTag && (
                        <button
                          type="button"
                          aria-label={`${messages.board.deleteLabel}: ${tag.name}`}
                          onClick={() => {
                            setSelectedTagIds((current) => current.filter((id) => id !== tag.id))
                            void onDeleteBoardTag(tag.id)
                          }}
                          className="focus-ring inline-flex min-h-9 min-w-8 items-center justify-center rounded-control pe-1.5 ps-0.5 py-1 text-subtle hover:text-danger sm:min-h-0 sm:min-w-0"
                        >
                          <X className="size-3" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : (
              <p className="mb-2 text-xs text-subtle">{messages.board.noBoardLabels}</p>
            )}

            {onCreateBoardTag && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label={messages.board.newLabelPlaceholder}
                    value={newTagName}
                    onChange={(e) => {
                      setNewTagName(e.target.value)
                      if (tagError) setTagError('')
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        void handleCreateTag()
                      }
                    }}
                    placeholder={messages.board.newLabelPlaceholder}
                    className="min-w-0 w-full flex-1 sm:w-auto sm:min-w-[12rem]"
                  />
                  <div className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label={messages.board.colour}>
                    {LABEL_COLORS.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        role="radio"
                        aria-checked={newTagColor === swatch}
                        aria-label={LABEL_COLOR_NAMES[swatch]}
                        onClick={() => setNewTagColor(swatch)}
                        className={cn(
                          'focus-ring flex size-8 items-center justify-center rounded-full border transition-transform sm:size-6',
                          newTagColor === swatch
                            ? 'scale-110 border-fg'
                            : 'border-transparent hover:border-strong'
                        )}
                      >
                        <span
                          className="size-3.5 rounded-full"
                          style={{ backgroundColor: swatch }}
                        />
                      </button>
                    ))}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={creatingTag}
                    onClick={() => void handleCreateTag()}
                  >
                    <Plus />
                    {messages.board.addLabel}
                  </Button>
                </div>
                {tagError && (
                  <p role="alert" className="text-xs text-danger">
                    {tagError}
                  </p>
                )}
              </div>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted">
              <Link2 aria-hidden className="size-3.5" />
              <span>{messages.board.attachedLinks}</span>
            </div>

            {links.length > 0 && (
              <ul aria-label={messages.board.attachedLinks} className="mb-2 space-y-1.5">
                {links.map((link) => {
                  const kind = getCardLinkKind(link.url)
                  const Icon = kind === 'tel' ? Phone : kind === 'mailto' ? Mail : Link2
                  return (
                    <li
                      key={link.id}
                      className="flex items-center gap-2 rounded-control border border-subtle bg-surface px-2.5 py-1.5 text-xs"
                    >
                      <Icon aria-hidden className="size-3.5 shrink-0 text-accent" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-fg">{link.label}</p>
                        <p dir="ltr" className="truncate text-2xs text-subtle">
                          {formatCardLinkDisplay(link.url)}
                        </p>
                      </div>
                      <LinkCopyButton url={link.url} label={link.label} compact />
                      <IconButton
                        label={`${messages.board.removeLink}: ${link.label}`}
                        size="sm"
                        icon={<X />}
                        onClick={() => handleRemoveLink(link.id)}
                      />
                    </li>
                  )
                })}
              </ul>
            )}

            <div className="mb-2 flex flex-wrap items-center gap-1.5" role="group" aria-label={messages.board.linkPresetsLabel}>
              {messages.board.linkPresets.map((preset) => {
                const active = linkLabel.trim().toLowerCase() === preset.toLowerCase()
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setLinkLabel(preset)}
                    className={cn(
                      'focus-ring min-h-9 rounded-tag border px-2.5 py-1.5 text-xs font-medium transition-colors duration-fast sm:min-h-0 sm:px-2 sm:py-0.5 sm:text-2xs',
                      active
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-subtle bg-surface text-muted hover:border-strong hover:text-fg'
                    )}
                  >
                    {preset}
                  </button>
                )
              })}
              <button
                type="button"
                onClick={() => {
                  setLinkLabel('')
                  linkLabelRef.current?.focus()
                }}
                className="focus-ring min-h-9 rounded-tag border border-dashed border-subtle px-2.5 py-1.5 text-xs font-medium text-subtle hover:border-strong hover:text-fg sm:min-h-0 sm:px-2 sm:py-0.5 sm:text-2xs"
              >
                {messages.board.customLinkLabel}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
              <Input
                ref={linkLabelRef}
                aria-label={messages.board.linkLabelPlaceholder}
                value={linkLabel}
                onChange={(e) => setLinkLabel(e.target.value)}
                placeholder={messages.board.linkLabelPlaceholder}
              />
              <Input
                aria-label={messages.board.linkUrlPlaceholder}
                dir={linkUrl ? 'ltr' : undefined}
                value={linkUrl}
                onChange={(e) => {
                  const nextUrl = e.target.value
                  setLinkUrl(nextUrl)
                  if (!linkLabel.trim()) {
                    const suggested = normalizeCardLinkUrl(nextUrl)?.suggestedLabel
                    if (suggested) setLinkLabel(suggested)
                  }
                  if (linkError) setLinkError('')
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleAddLink()
                  }
                }}
                placeholder={messages.board.linkUrlPlaceholder}
                aria-invalid={Boolean(linkError)}
                aria-describedby="card-link-error"
              />
              <Button type="button" size="sm" onClick={handleAddLink} className="h-10 sm:h-auto">
                <Plus />
                {messages.board.addLink}
              </Button>
            </div>
            <p id="card-link-error" role="alert" className="mt-1 min-h-4 text-xs text-danger">
              {linkError}
            </p>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
                <ImageIcon aria-hidden className="size-3.5" />
                {messages.board.attachImages}
              </span>
              <Badge variant="neutral">{messages.board.disabledComingSoon}</Badge>
            </div>
            <button
              type="button"
              disabled
              aria-disabled="true"
              className="flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-control border border-dashed border-subtle bg-surface px-3 py-3 text-xs text-subtle opacity-60"
            >
              <ImageIcon aria-hidden className="size-4" />
              <span>{messages.board.imageUploadHint}</span>
            </button>
          </div>
        </div>

        <ModalFooter className="flex-wrap">
          <Button variant="ghost" onClick={onClose} disabled={isSaving}>
            {messages.common.cancel}
          </Button>
          <Button type="submit" variant="primary" disabled={isSaving}>
            {isSaving ? messages.common.saving : messages.common.save}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}
