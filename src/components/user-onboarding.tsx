import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import PasswordValidator from 'password-validator'
import { createClient } from '@/lib/api-client'
import { createBoard, rememberBoardPassword } from '@/lib/board-writes'
import {
  DEFAULT_LIFESPAN_DAYS,
  LIFESPAN_OPTIONS,
  expiryDateFor,
  lifespanOptionLabel,
} from '@/lib/board-lifespan'
import { Button, Input, Select } from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import type { BoardVisibility } from '@/types'

const passwordSchema = new PasswordValidator()
  .min(6)
  .max(100)
  .not()
  .spaces()
  .is()
  .not()
  .oneOf(['password', 'Password123', 'admin', '123456', 'qwerty'])

const PASSWORD_ERRORS: Record<string, string> = {
  min: 'Password must be at least 6 characters long',
  max: 'Password is too long',
  spaces: 'Password should not contain spaces',
  oneOf: 'This password is too common',
}

const DEFAULT_COLUMNS = ['To Do', 'In Progress', 'Done']

export default function UserOnboarding() {
  const { user } = useAuth()
  const [boardName, setBoardName] = useState('')
  const [password, setPassword] = useState('')
  const [lifespanDays, setLifespanDays] = useState(DEFAULT_LIFESPAN_DAYS)
  const [visibility, setVisibility] = useState<BoardVisibility>('link')
  const [nameError, setNameError] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  const navigate = useNavigate()
  const client = useMemo(createClient, [])

  const validatePassword = (value: string) => {
    const failed = passwordSchema.validate(value, { list: true }) as string[]
    setPasswordError(failed.length ? PASSWORD_ERRORS[failed[0]] ?? 'Invalid password' : '')
    return failed.length === 0
  }

  const validateName = (value: string) => {
    const valid = value.trim().length >= 3
    setNameError(valid ? '' : 'Board name must be at least 3 characters')
    return valid
  }

  const handleCreateBoard = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitError('')

    const name = boardName.trim()
    if (!validateName(boardName) || !validatePassword(password) || isCreating) return

    setIsCreating(true)
    try {
      const boardId = await createBoard(
        client,
        name,
        password,
        DEFAULT_COLUMNS,
        lifespanDays,
        user ? visibility : undefined
      )

      rememberBoardPassword(boardId, password)
      localStorage.setItem('kanban_user_id', boardId)

      navigate(`/board?id=${boardId}`, { replace: true })
    } catch (error) {
      console.error('Error creating board:', error)
      setSubmitError('Could not create the board. Please try again.')
      setIsCreating(false)
    }
  }

  return (
    <div className="flex min-h-[70vh] w-full flex-1 items-center justify-center bg-canvas p-4">
      <form
        onSubmit={handleCreateBoard}
        className="w-full max-w-sm rounded-panel border border-subtle bg-surface-raised p-5"
      >
        <h1 className="text-md font-semibold text-fg">Create your board</h1>
        <p className="mt-1 text-xs text-muted">
          {user
            ? `Signed in as ${user.name}. This board will be saved to your account.`
            : 'No account needed. The password is how you and your team get back in.'}
        </p>

        <div className="mt-4">
          <label htmlFor="board-name" className="block text-xs font-medium text-muted mb-1.5">
            Board name
          </label>
          <Input
            id="board-name"
            value={boardName}
            onChange={(e) => {
              setBoardName(e.target.value)
              if (nameError) validateName(e.target.value)
            }}
            placeholder="Product roadmap"
            aria-invalid={Boolean(nameError)}
            aria-describedby="board-name-error"
            disabled={isCreating}
            autoFocus
            required
          />
          <p id="board-name-error" role="alert" className="mt-1 min-h-4 text-xs text-danger">
            {nameError}
          </p>
        </div>

        <div className="mt-2">
          <label htmlFor="board-password" className="block text-xs font-medium text-muted mb-1.5">
            Board password
          </label>
          <Input
            id="board-password"
            type="password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
              validatePassword(e.target.value)
            }}
            placeholder="At least 6 characters"
            aria-invalid={Boolean(passwordError)}
            aria-describedby="board-password-error"
            disabled={isCreating}
            required
          />
          <p id="board-password-error" role="alert" className="mt-1 min-h-4 text-xs text-danger">
            {passwordError}
          </p>
        </div>

        <div className="mt-2">
          <label htmlFor="board-lifespan" className="block text-xs font-medium text-muted mb-1.5">
            Board lifespan
          </label>
          <Select
            id="board-lifespan"
            value={lifespanDays}
            onChange={(e) => setLifespanDays(Number(e.target.value))}
            disabled={isCreating}
          >
            {LIFESPAN_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {lifespanOptionLabel(option)}
              </option>
            ))}
          </Select>
          <p className="mt-1 min-h-4 text-xs text-subtle">
            {lifespanDays === 0
              ? 'Permanent board — never expires unless you delete it.'
              : `Expires ${expiryDateFor(lifespanDays)}. Export or duplicate anything you need before then.`}
          </p>
        </div>

        {user && (
          <div className="mt-3">
            <label
              htmlFor="board-visibility"
              className="block text-xs font-medium text-muted mb-1.5"
            >
              Visibility
            </label>
            <Select
              id="board-visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as BoardVisibility)}
              disabled={isCreating}
            >
              <option value="private">Private — only you and invited members</option>
              <option value="link">Anyone with link &amp; password</option>
              <option value="public">Public — open access via link</option>
            </Select>
          </div>
        )}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="mt-4 w-full"
          disabled={isCreating}
        >
          {isCreating ? 'Creating board' : 'Create board'}
        </Button>

        <p role="alert" className="mt-1 min-h-4 text-center text-xs text-danger">
          {submitError}
        </p>
      </form>
    </div>
  )
}
