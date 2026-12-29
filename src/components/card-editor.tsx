'use client'

import { useState, useEffect, useRef } from 'react'
import { Ban, Image as ImageIcon, Link2, Plus, Users, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import { Badge, Button, IconButton, Input, Modal, ModalFooter, Textarea } from '@/components/ui'
import DueDatePicker from '@/components/due-date-picker'
import { useI18n } from '@/contexts/locale-context'
import { dayToDueDate, dueDateToDay } from '@/lib/date-utils'
import { LABEL_COLORS, LABEL_COLOR_NAMES } from '@/lib/colors'
import { cn } from '@/lib/utils'
import type { CardAssignee, CardImage, CardLink, DirectoryUser } from '@/types'

const CUSTOM_COLOR_PATTERN = /^#(?:[A-Fa-f0-9]{3}|[A-Fa-f0-9]{6})$/

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  return (parts[0] ?? '?').slice(0, 2).toUpperCase()
}

function parseHttpUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw.trim())
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed
    }
    return null
  } catch {
    return null
  }
}

export interface CardEditorData {
  title: string
  description: string
  color: string | null
  due_date: string | null
  assignees?: CardAssignee[]
  links?: CardLink[]
  images?: CardImage[]
}

interface CardEditorProps {
  isOpen: boolean
  onClose: () => void
  onSave: (data: CardEditorData) => void | Promise<void>
  taskNumber?: number | null
  columnName?: string
  initialData?: CardEditorData
  isEditing?: boolean
  teamMembers?: DirectoryUser[]
}

export default function CardEditor({
  isOpen,
  onClose,
  onSave,
  taskNumber,
  columnName,
  initialData,
  isEditing,
  teamMembers = [],
}: CardEditorProps) {
  const { messages, format } = useI18n()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [color, setColor] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [assignees, setAssignees] = useState<CardAssignee[]>([])
  const [links, setLinks] = useState<CardLink[]>([])
  const [images, setImages] = useState<CardImage[]>([])
  const [linkLabel, setLinkLabel] = useState('')
  const [linkUrl, setLinkUrl] = useState('')
  const [linkError, setLinkError] = useState('')
  const [isPreview, setIsPreview] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [titleError, setTitleError] = useState('')
  const [colorError, setColorError] = useState('')
  const titleRef = useRef<HTMLInputElement>(null)
  const colorRef = useRef<HTMLInputElement>(null)

  // initialData is rebuilt by the parent on every render, so opening is the only safe trigger.
  useEffect(() => {
    if (!isOpen) return

    setTitle(initialData?.title || '')
    setDescription(initialData?.description || '')
    setColor(initialData?.color || '')
    setDueDate(initialData?.due_date ? dueDateToDay(initialData.due_date) : '')
    setAssignees(initialData?.assignees ?? [])
    setLinks(initialData?.links ?? [])
    setImages(initialData?.images ?? [])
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

  const handleAddLink = () => {
    const trimmedUrl = linkUrl.trim()
    const parsed = parseHttpUrl(trimmedUrl)
    if (!parsed) {
      setLinkError(messages.board.linkUrlInvalid)
      return
    }

    const label = linkLabel.trim() || parsed.hostname
    setLinks((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        label,
        url: trimmedUrl,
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
        assignees,
        links,
        images,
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

  const modalTitle = isEditing
    ? messages.board.editCard
    : columnName
      ? format(messages.board.addCardTo, { column: columnName })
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
              <div className="prose min-h-24 max-w-none rounded-control border border-subtle bg-surface px-2.5 py-2 text-sm">
                <ReactMarkdown>{description}</ReactMarkdown>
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
            <div role="radiogroup" aria-label={messages.board.colour} className="flex items-center gap-1">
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
              dir="ltr"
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
                        'focus-ring inline-flex items-center gap-1.5 rounded-control border px-2 py-1 text-xs transition-colors duration-fast',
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
              <Link2 aria-hidden className="size-3.5" />
              <span>{messages.board.attachedLinks}</span>
            </div>

            {links.length > 0 && (
              <ul aria-label={messages.board.attachedLinks} className="mb-2 space-y-1.5">
                {links.map((link) => (
                  <li
                    key={link.id}
                    className="flex items-center gap-2 rounded-control border border-subtle bg-surface px-2.5 py-1.5 text-xs"
                  >
                    <Link2 aria-hidden className="size-3.5 shrink-0 text-accent" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-fg">{link.label}</p>
                      <p dir="ltr" className="truncate text-2xs text-subtle">
                        {link.url}
                      </p>
                    </div>
                    <IconButton
                      label={`${messages.board.removeLink}: ${link.label}`}
                      size="sm"
                      icon={<X />}
                      onClick={() => handleRemoveLink(link.id)}
                    />
                  </li>
                ))}
              </ul>
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
              <Input
                aria-label={messages.board.linkLabelPlaceholder}
                value={linkLabel}
                onChange={(e) => setLinkLabel(e.target.value)}
                placeholder={messages.board.linkLabelPlaceholder}
              />
              <Input
                aria-label={messages.board.linkUrlPlaceholder}
                dir="ltr"
                value={linkUrl}
                onChange={(e) => {
                  setLinkUrl(e.target.value)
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
              <Button type="button" size="sm" onClick={handleAddLink} className="h-9 sm:h-auto">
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

        <ModalFooter>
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
