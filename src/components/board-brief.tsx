'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Pencil, Plus } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import { Button, IconButton, Modal, ModalFooter, Textarea } from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'
import { createClient } from '@/lib/api-client'
import { boardPassword, writeMessage } from '@/lib/board-writes'
import type { BoardBriefResult, WriteResult } from '@/types'

const BRIEF_MAX_LENGTH = 4000

const collapsedKey = (boardId: string) => `kanbanthing.brief.collapsed.${boardId}`

export default function BoardBrief({
  boardId,
  readOnly = false,
}: {
  boardId: string
  readOnly?: boolean
}) {
  const { messages } = useI18n()
  const client = useMemo(() => createClient(), [])
  const [brief, setBrief] = useState<string | null | undefined>(undefined)
  const [isLoading, setIsLoading] = useState(true)
  const [isCollapsed, setIsCollapsed] = useState(false)
  const [isEditorOpen, setIsEditorOpen] = useState(false)
  const [isPreview, setIsPreview] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [draft, setDraft] = useState('')
  const [saveError, setSaveError] = useState('')
  const briefRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    let cancelled = false

    setBrief(undefined)
    setIsLoading(true)
    setIsCollapsed(localStorage.getItem(collapsedKey(boardId)) === '1')

    const load = async () => {
      const { data, error } = await client.rpc<BoardBriefResult>('board_brief', {
        board_id_param: boardId,
        password_attempt: boardPassword(boardId),
      })
      if (cancelled) return
      setIsLoading(false)
      if (error || data?.status !== 'ok') return
      setBrief(data.brief ?? null)
    }

    load()
    return () => {
      cancelled = true
    }
  }, [boardId, client])

  useEffect(() => {
    if (saveError === messages.board.briefEmptyError && !isPreview) briefRef.current?.focus()
  }, [isPreview, saveError, messages.board.briefEmptyError])

  const toggleCollapsed = () => {
    const next = !isCollapsed
    setIsCollapsed(next)
    if (next) localStorage.setItem(collapsedKey(boardId), '1')
    else localStorage.removeItem(collapsedKey(boardId))
  }

  const openEditor = () => {
    setDraft(brief ?? '')
    setIsPreview(false)
    setSaveError('')
    setIsEditorOpen(true)
  }

  const save = async () => {
    if (!draft.trim()) {
      setSaveError(messages.board.briefEmptyError)
      setIsPreview(false)
      return
    }

    setIsSaving(true)
    setSaveError('')

    const { data, error } = await client.rpc<WriteResult>('board_set_brief', {
      board_id_param: boardId,
      password_attempt: boardPassword(boardId),
      brief_param: draft,
    })
    setIsSaving(false)

    if (error || data !== 'ok') {
      setSaveError(data ? writeMessage(data, messages.writes.forbidden) : messages.writes.forbidden)
      return
    }

    setBrief(draft.slice(0, BRIEF_MAX_LENGTH).trim() || null)
    setIsEditorOpen(false)
  }

  if (isLoading) return <div className="h-9 px-3 pb-2" />
  if (brief === undefined) return null
  if (brief === null && readOnly) return null

  return (
    <div className="px-3 pb-2">
      {brief === null ? (
        <Button variant="ghost" size="sm" className="-ms-2.5 text-2xs" onClick={openEditor}>
          <Plus />
          {messages.board.addBrief}
        </Button>
      ) : (
        <section
          aria-label={messages.board.briefTitle}
          className="group rounded-panel border border-subtle bg-surface"
        >
          <div className="flex items-center gap-1 px-2 py-1.5">
            <IconButton
              label={messages.board.briefTitle}
              size="sm"
              aria-expanded={!isCollapsed}
              icon={isCollapsed ? <ChevronRight className="rtl:rotate-180" /> : <ChevronDown />}
              onClick={toggleCollapsed}
            />
            <h2 className="min-w-0 flex-1 truncate text-xs font-medium uppercase tracking-wide text-muted">
              {messages.board.briefTitle}
            </h2>
            {!readOnly && (
              <IconButton
                label={messages.board.editBrief}
                size="sm"
                icon={<Pencil />}
                className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                onClick={openEditor}
              />
            )}
          </div>
          {!isCollapsed && (
            <div className="prose max-h-48 max-w-none overflow-y-auto break-words px-2 pb-2 text-sm scrollbar-thin">
              <ReactMarkdown components={{ h1: 'h3' }}>{brief}</ReactMarkdown>
            </div>
          )}
        </section>
      )}

      <Modal
        open={isEditorOpen}
        onClose={() => setIsEditorOpen(false)}
        title={messages.board.briefTitle}
        size="lg"
      >
        <div className="mb-1.5 flex items-center justify-between">
          <label htmlFor="board-brief-text" className="block text-xs font-medium text-muted">
            {messages.board.briefTitle}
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
            <ReactMarkdown>{draft}</ReactMarkdown>
          </div>
        ) : (
          <Textarea
            id="board-brief-text"
            ref={briefRef}
            rows={8}
            maxLength={BRIEF_MAX_LENGTH}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              if (saveError) setSaveError('')
            }}
            aria-invalid={Boolean(saveError)}
            aria-describedby="board-brief-error"
            placeholder={messages.board.briefPlaceholder}
          />
        )}
        <p id="board-brief-error" className="mt-1 min-h-4 text-xs text-danger" role="alert">
          {saveError}
        </p>

        <ModalFooter>
          <Button variant="ghost" onClick={() => setIsEditorOpen(false)} disabled={isSaving}>
            {messages.common.cancel}
          </Button>
          <Button variant="primary" onClick={save} disabled={isSaving}>
            {isSaving ? messages.common.saving : messages.common.save}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  )
}
