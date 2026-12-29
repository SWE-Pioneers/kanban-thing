import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Square, SquareCheck } from 'lucide-react'
import { createClient } from '@/lib/api-client'
import { DEFAULT_LIFESPAN_DAYS } from '@/lib/board-lifespan'
import {
  boardPassword,
  deleteBoard,
  forgetBoardPassword,
  rememberBoardPassword,
  renameBoard,
  setBoardPassword,
} from '@/lib/board-writes'
import { Button, Input, Modal, ModalFooter } from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'

interface RenameBoardModalProps {
  open: boolean
  onClose: () => void
  boardId: string
  boardName: string
  onRenamed: (name: string) => void
}

export function RenameBoardModal({
  open,
  onClose,
  boardId,
  boardName,
  onRenamed,
}: RenameBoardModalProps) {
  const { messages } = useI18n()
  const [name, setName] = useState(boardName)
  const [error, setError] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const client = useMemo(createClient, [])

  useEffect(() => {
    if (open) {
      setName(boardName)
      setError('')
    }
  }, [open, boardName])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return

    setIsSaving(true)
    setError('')

    const result = await renameBoard(client, boardId, trimmed).catch(() => null)
    setIsSaving(false)

    if (result === 'wrong_password') return setError(messages.writes.wrongPassword)
    if (result === 'not_found') return setError(messages.writes.notFound)
    if (result === 'forbidden') return setError(messages.writes.forbidden)
    if (result !== 'ok') return setError(messages.writes.forbidden)

    onRenamed(trimmed)
    onClose()
  }

  return (
    <Modal open={open} onClose={onClose} title={messages.board.renameBoard} size="sm">
      <form onSubmit={handleSubmit}>
        <label htmlFor="board-name" className="block text-xs font-medium text-muted mb-1.5">
          {messages.board.boardNameLabel}
        </label>
        <Input
          id="board-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={messages.board.boardNamePlaceholder}
          aria-invalid={Boolean(error)}
          aria-describedby="rename-board-error"
          autoFocus
        />
        <p id="rename-board-error" role="alert" className="mt-1 min-h-4 text-xs text-danger">
          {error}
        </p>
        <ModalFooter>
          <Button variant="ghost" onClick={onClose} disabled={isSaving}>
            {messages.common.cancel}
          </Button>
          <Button type="submit" variant="primary" disabled={isSaving || !name.trim()}>
            {isSaving ? messages.common.saving : messages.common.save}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

interface DuplicateBoardModalProps {
  open: boolean
  onClose: () => void
  boardId: string
  boardName: string
}

export function DuplicateBoardModal({
  open,
  onClose,
  boardId,
  boardName,
}: DuplicateBoardModalProps) {
  const { messages } = useI18n()
  const [name, setName] = useState('')
  const [includeCards, setIncludeCards] = useState(true)
  const [error, setError] = useState('')
  const [isDuplicating, setIsDuplicating] = useState(false)
  const navigate = useNavigate()
  const client = useMemo(createClient, [])

  useEffect(() => {
    if (!open) return
    setName(`${boardName} (copy)`)
    setIncludeCards(true)
    setError('')
  }, [open, boardName])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsDuplicating(true)
    setError('')

    const password = boardPassword(boardId)
    const { data, error: rpcError } = await client.rpc('board_duplicate', {
      board_id_param: boardId,
      password_attempt: password,
      new_name: name.trim(),
      include_cards: includeCards,
      days_param: DEFAULT_LIFESPAN_DAYS,
    })

    const result = data as { status?: string; board_id?: string } | null

    if (rpcError || !result) {
      console.error('Error duplicating board:', rpcError)
      setError(messages.writes.creationFailed)
      setIsDuplicating(false)
      return
    }

    if (result.status !== 'ok' || !result.board_id) {
      setError(
        result.status === 'wrong_password'
          ? messages.writes.wrongPassword
          : result.status === 'forbidden'
            ? messages.writes.forbidden
            : messages.writes.creationFailed
      )
      setIsDuplicating(false)
      return
    }

    if (password) rememberBoardPassword(result.board_id, password)

    onClose()
    navigate(`/board?id=${result.board_id}`)
  }

  return (
    <Modal open={open} onClose={onClose} title={messages.board.duplicateBoard} size="sm">
      <form onSubmit={handleSubmit}>
        <label
          htmlFor="duplicate-board-name"
          className="block text-xs font-medium text-muted mb-1.5"
        >
          {messages.board.boardNameLabel}
        </label>
        <Input
          id="duplicate-board-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={messages.board.boardNamePlaceholder}
          aria-invalid={Boolean(error)}
          aria-describedby="duplicate-board-error"
          autoFocus
        />

        <Button
          variant="ghost"
          role="checkbox"
          aria-checked={includeCards}
          onClick={() => setIncludeCards((checked) => !checked)}
          className="mt-3 w-full justify-start px-1.5"
        >
          {includeCards ? <SquareCheck className="text-accent" /> : <Square />}
          {messages.board.duplicateIncludeCards}
        </Button>

        <p className="mt-3 text-xs text-subtle">
          {messages.common.neverExpires}
        </p>
        <p id="duplicate-board-error" role="alert" className="mt-1 min-h-4 text-xs text-danger">
          {error}
        </p>

        <ModalFooter>
          <Button variant="ghost" onClick={onClose} disabled={isDuplicating}>
            {messages.common.cancel}
          </Button>
          <Button type="submit" variant="primary" disabled={isDuplicating || !name.trim()}>
            {isDuplicating ? messages.common.creating : messages.common.create}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

interface SetPasswordModalProps {
  open: boolean
  onClose: () => void
  boardId: string
  onPasswordChanged: (required: boolean) => void
}

export function SetPasswordModal({
  open,
  onClose,
  boardId,
  onPasswordChanged,
}: SetPasswordModalProps) {
  const { messages } = useI18n()
  const [hasPassword, setHasPassword] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const client = useMemo(createClient, [])

  useEffect(() => {
    if (!open) return
    let cancelled = false

    setPassword('')
    setError('')
    setCurrentPassword(boardPassword(boardId))

    client
      .rpc('board_requires_password', { board_id_param: boardId })
      .then(({ data }) => !cancelled && setHasPassword(data === true))

    return () => {
      cancelled = true
    }
  }, [open, boardId, client])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSaving(true)
    setError('')

    const result = await setBoardPassword(
      client,
      boardId,
      hasPassword ? currentPassword : '',
      password
    ).catch(() => null)
    setIsSaving(false)

    if (result === 'wrong_password') return setError(messages.board.wrongBoardPassword)
    if (result === 'not_found') return setError(messages.writes.notFound)
    if (result === 'forbidden') return setError(messages.writes.forbidden)
    if (result !== 'ok') return setError(messages.writes.forbidden)

    if (password) rememberBoardPassword(boardId, password)
    else forgetBoardPassword(boardId)

    onPasswordChanged(Boolean(password))
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={messages.board.boardPassword}
      description={messages.board.unlockBoardDesc}
      size="sm"
    >
      <form onSubmit={handleSubmit}>
        {hasPassword && (
          <div className="mb-3">
            <label
              htmlFor="current-board-password"
              className="block text-xs font-medium text-muted mb-1.5"
            >
              {messages.board.currentPassword}
            </label>
            <Input
              id="current-board-password"
              type="password"
              dir="ltr"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder={messages.board.currentPassword}
              aria-invalid={Boolean(error)}
              autoFocus
            />
          </div>
        )}

        <label htmlFor="new-board-password" className="block text-xs font-medium text-muted mb-1.5">
          {messages.board.newPassword}
        </label>
        <Input
          id="new-board-password"
          type="password"
          dir="ltr"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={messages.board.leaveBlankToRemove}
          aria-invalid={Boolean(error)}
          aria-describedby="new-board-password-error"
          autoFocus={!hasPassword}
        />
        <p id="new-board-password-error" role="alert" className="mt-1 min-h-4 text-xs text-danger">
          {error}
        </p>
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

interface DeleteBoardModalProps {
  open: boolean
  onClose: () => void
  boardId: string
}

export function DeleteBoardModal({ open, onClose, boardId }: DeleteBoardModalProps) {
  const { messages } = useI18n()
  const [isDeleting, setIsDeleting] = useState(false)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const client = useMemo(createClient, [])

  useEffect(() => {
    if (open) setError('')
  }, [open])

  const handleDelete = async () => {
    setIsDeleting(true)
    const result = await deleteBoard(client, boardId).catch(() => null)

    if (result === 'wrong_password') {
      setError(messages.writes.wrongPassword)
      setIsDeleting(false)
      return
    }

    if (result === 'forbidden') {
      setError(messages.writes.forbidden)
      setIsDeleting(false)
      return
    }

    if (result === null) {
      setError(messages.writes.notFound)
      setIsDeleting(false)
      return
    }

    navigate('/')
  }

  return (
    <Modal open={open} onClose={onClose} title={messages.board.deleteBoard} size="sm">
      <p className="text-sm text-muted">
        {messages.board.deleteBoardConfirm.replace('"{name}" ', '')}
      </p>
      <p role="alert" className="mt-1 min-h-4 text-xs text-danger">
        {error}
      </p>
      <ModalFooter>
        <Button variant="ghost" onClick={onClose} disabled={isDeleting}>
          {messages.common.cancel}
        </Button>
        <Button variant="danger" onClick={handleDelete} disabled={isDeleting}>
          {isDeleting ? messages.common.deleting : messages.board.deleteBoard}
        </Button>
      </ModalFooter>
    </Modal>
  )
}
