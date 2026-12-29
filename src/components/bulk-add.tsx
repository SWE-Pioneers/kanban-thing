'use client'

import { useRef, useState } from 'react'
import { Button, Modal, ModalFooter, Select, Textarea } from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'

const MAX_BULK_CARDS = 200
const MAX_TITLE_LENGTH = 200
const LIST_MARKER = /^(?:[-*+•–]|\d+[.)])(?:\s+|$)/
const CHECKBOX = /^\[[ xX]\]\s+/

const parseCardTitles = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim().replace(LIST_MARKER, '').replace(CHECKBOX, '').trim())
    .filter((title) => title.length > 0)
    .map((title) => title.slice(0, MAX_TITLE_LENGTH))

interface BulkAddProps {
  isOpen: boolean
  onClose: () => void
  columns: Array<{ id: string; name: string }>
  onSave: (columnId: string, titles: string[]) => Promise<void>
}

export default function BulkAdd({ isOpen, onClose, columns, onSave }: BulkAddProps) {
  const { messages } = useI18n()
  const defaultColumnId =
    columns.find((column) => column.name === 'Backlog')?.id ?? columns[0]?.id ?? ''
  const [selectedColumnId, setSelectedColumnId] = useState('')
  const [text, setText] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [listError, setListError] = useState('')
  const textRef = useRef<HTMLTextAreaElement>(null)

  const columnId = columns.some((column) => column.id === selectedColumnId)
    ? selectedColumnId
    : defaultColumnId

  const parsed = parseCardTitles(text)
  const titles = parsed.slice(0, MAX_BULK_CARDS)
  const columnName = columns.find((column) => column.id === columnId)?.name ?? ''

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!columnId || isSaving) return
    if (titles.length === 0) {
      setListError(messages.board.bulkEmptyError)
      textRef.current?.focus()
      return
    }

    setIsSaving(true)
    try {
      await onSave(columnId, titles)
      onClose()
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title={messages.board.createBulkCards}
    >
      <form onSubmit={handleSubmit}>
        <label htmlFor="bulk-column" className="block text-xs font-medium text-muted mb-1.5">
          {messages.board.columnLabel}
        </label>
        <Select
          id="bulk-column"
          value={columnId}
          onChange={(e) => setSelectedColumnId(e.target.value)}
        >
          {columns.map((column) => (
            <option key={column.id} value={column.id}>
              {column.name}
            </option>
          ))}
        </Select>

        <label htmlFor="bulk-lines" className="mt-4 block text-xs font-medium text-muted mb-1.5">
          {messages.views.historyFilterCards}
        </label>
        <Textarea
          id="bulk-lines"
          ref={textRef}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            if (listError) setListError('')
          }}
          placeholder={messages.board.bulkPlaceholder}
          rows={6}
          aria-invalid={Boolean(listError)}
          aria-describedby="bulk-summary bulk-lines-error"
          autoFocus
        />

        <p id="bulk-summary" role="status" aria-live="polite" className="mt-1 text-xs text-subtle">
          <span className="font-mono tabular-nums">{titles.length}</span> · {columnName}
          {parsed.length > MAX_BULK_CARDS && (
            <span className="text-danger"> ({MAX_BULK_CARDS} max)</span>
          )}
        </p>
        <p id="bulk-lines-error" role="alert" className="mt-1 min-h-4 text-xs text-danger">
          {listError}
        </p>

        <ModalFooter>
          <Button variant="ghost" onClick={onClose} disabled={isSaving}>
            {messages.common.cancel}
          </Button>
          <Button type="submit" variant="primary" disabled={isSaving || !columnId}>
            {messages.common.add} ({titles.length})
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}
