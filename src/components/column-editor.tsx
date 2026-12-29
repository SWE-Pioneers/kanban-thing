'use client'

import { useEffect, useRef, useState } from 'react'
import { Button, Input, Modal, ModalFooter } from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'

interface ColumnEditorProps {
  isOpen: boolean
  initialName?: string
  onClose: () => void
  onSave: (name: string) => void | Promise<void>
}

export default function ColumnEditor({
  isOpen,
  initialName = '',
  onClose,
  onSave,
}: ColumnEditorProps) {
  const { messages } = useI18n()
  const [name, setName] = useState(initialName)
  const [isSaving, setIsSaving] = useState(false)
  const [nameError, setNameError] = useState('')
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (isOpen) {
      setName(initialName)
      setNameError('')
    }
  }, [isOpen, initialName])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setNameError(messages.board.columnNameRequired)
      nameRef.current?.focus()
      return
    }

    setIsSaving(true)
    try {
      await onSave(trimmed)
      onClose()
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title={initialName ? messages.board.editColumn : messages.board.addColumn}
      size="sm"
    >
      <form onSubmit={handleSubmit}>
        <label htmlFor="column-name" className="block text-xs font-medium text-muted mb-1.5">
          {messages.board.columnName}
        </label>
        <Input
          id="column-name"
          ref={nameRef}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            if (nameError) setNameError('')
          }}
          placeholder={messages.board.columnNamePlaceholder}
          aria-invalid={Boolean(nameError)}
          aria-describedby="column-name-error"
          autoFocus
        />
        <p id="column-name-error" role="alert" className="mt-1 min-h-4 text-xs text-danger">
          {nameError}
        </p>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose} disabled={isSaving}>
            {messages.common.cancel}
          </Button>
          <Button type="submit" variant="primary" disabled={isSaving}>
            {initialName ? messages.common.save : messages.board.addColumn}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}
