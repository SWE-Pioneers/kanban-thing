import { useEffect, useState } from 'react'
import { ArrowLeft, KeyRound, ShieldCheck } from 'lucide-react'
import { Button, Input, ModalFooter } from '@/components/ui'
import { useAuth, type AuthModalMode } from '@/contexts/auth-context'
import { cn } from '@/lib/utils'

const PHONE_PATTERN = /^[+0-9()\-\s]{7,24}$/
const OTP_CODE_PATTERN = /^\d{6}$/

interface PendingOtp {
  request_id: string
  expires_at: string
  message: string
}

interface AuthFormProps {
  mode: AuthModalMode
  onModeChange: (mode: AuthModalMode) => void
  onSuccess?: () => void
  onCancel?: () => void
  idPrefix?: string
  showFooterBorder?: boolean
}

function formatExpiry(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function AuthForm({
  mode,
  onModeChange,
  onSuccess,
  onCancel,
  idPrefix = 'auth',
  showFooterBorder = false,
}: AuthFormProps) {
  const { bootstrapRequired, login, requestOtp, verifyOtp } = useAuth()
  const [identifier, setIdentifier] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [pendingOtp, setPendingOtp] = useState<PendingOtp | null>(null)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    setError('')
    setPassword('')
    setOtpCode('')
    setPendingOtp(null)
  }, [mode])

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    const trimmedIdentifier = identifier.trim()
    if (trimmedIdentifier.length < 3) {
      setError('Enter your email address or phone number.')
      return
    }
    if (!password) {
      setError('Enter your password.')
      return
    }

    setSubmitting(true)
    try {
      await login({ identifier: trimmedIdentifier, password })
      setIdentifier('')
      setPassword('')
      onSuccess?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    const trimmedName = name.trim()
    const trimmedPhone = phone.trim()
    const trimmedEmail = email.trim().toLowerCase()

    if (!trimmedName) {
      setError('Enter your full name.')
      return
    }
    if (!PHONE_PATTERN.test(trimmedPhone)) {
      setError('Enter a valid phone number (e.g. +218 91 000 0000).')
      return
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Enter a valid email address.')
      return
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.')
      return
    }

    setSubmitting(true)
    try {
      const result = await requestOtp({
        name: trimmedName,
        phone: trimmedPhone,
        email: trimmedEmail,
        password,
      })

      if (result.status === 'bootstrapped') {
        setName('')
        setPhone('')
        setEmail('')
        setPassword('')
        onSuccess?.()
        return
      }

      setPendingOtp({
        request_id: result.request_id,
        expires_at: result.expires_at,
        message: result.message,
      })
      setOtpCode('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request a verification code.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!pendingOtp) return

    const trimmedCode = otpCode.trim()
    if (!OTP_CODE_PATTERN.test(trimmedCode)) {
      setError('Enter the 6-digit verification code from your administrator.')
      return
    }

    setSubmitting(true)
    try {
      await verifyOtp({ request_id: pendingOtp.request_id, code: trimmedCode })
      setName('')
      setPhone('')
      setEmail('')
      setPassword('')
      setOtpCode('')
      setPendingOtp(null)
      onSuccess?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed. Check the 6-digit code.')
    } finally {
      setSubmitting(false)
    }
  }

  const renderActions = (primaryLabel: string, busyLabel: string, extraLeft?: React.ReactNode) => {
    const content = (
      <>
        {extraLeft}
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel} disabled={submitting}>
            Cancel
          </Button>
        )}
        <Button type="submit" variant="primary" disabled={submitting} className={!onCancel ? 'flex-1' : undefined}>
          {submitting ? busyLabel : primaryLabel}
        </Button>
      </>
    )

    if (showFooterBorder) {
      return <ModalFooter>{content}</ModalFooter>
    }

    return <div className="flex items-center justify-end gap-2 pt-2">{content}</div>
  }

  return (
    <div>
      <div
        role="tablist"
        aria-label="Account mode"
        className="mb-4 grid grid-cols-2 gap-1 rounded-control border border-subtle bg-surface p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'login'}
          onClick={() => onModeChange('login')}
          className={cn(
            'focus-ring rounded-control px-2.5 py-1.5 text-xs font-medium transition-colors duration-fast',
            mode === 'login' ? 'bg-surface-raised text-fg' : 'text-muted hover:text-fg'
          )}
        >
          Sign in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'register'}
          onClick={() => onModeChange('register')}
          className={cn(
            'focus-ring rounded-control px-2.5 py-1.5 text-xs font-medium transition-colors duration-fast',
            mode === 'register' ? 'bg-surface-raised text-fg' : 'text-muted hover:text-fg'
          )}
        >
          Create account
        </button>
      </div>

      {mode === 'login' && (
        <form onSubmit={handleLogin} className="space-y-3" noValidate>
          <div>
            <label
              htmlFor={`${idPrefix}-identifier`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              Email or phone
            </label>
            <Input
              id={`${idPrefix}-identifier`}
              type="text"
              autoComplete="username"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="you@example.com or +218..."
              disabled={submitting}
              autoFocus
              required
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-login-password`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              Password
            </label>
            <Input
              id={`${idPrefix}-login-password`}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Your password"
              disabled={submitting}
              required
            />
          </div>

          <p className="text-2xs text-subtle">
            Verified employees can sign in with email or phone and then unlock shared boards with their board password.
          </p>

          <p role="alert" className="min-h-4 text-xs text-danger">
            {error}
          </p>

          {renderActions('Sign in', 'Signing in…')}
        </form>
      )}

      {mode === 'register' && !pendingOtp && (
        <form onSubmit={handleRequestOtp} className="space-y-3" noValidate>
          {bootstrapRequired && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-control border border-subtle bg-accent-soft px-3 py-2.5 text-xs text-fg"
            >
              <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
              <span>
                First-time admin setup — create the administrator account to manage employee OTPs.
              </span>
            </div>
          )}

          <div>
            <label
              htmlFor={`${idPrefix}-name`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              Full name
            </label>
            <Input
              id={`${idPrefix}-name`}
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your full name"
              disabled={submitting}
              autoFocus
              required
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-phone`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              Phone number
            </label>
            <Input
              id={`${idPrefix}-phone`}
              type="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+218 91 000 0000"
              disabled={submitting}
              required
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-email`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              Email
            </label>
            <Input
              id={`${idPrefix}-email`}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              disabled={submitting}
              required
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-register-password`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              Password
            </label>
            <Input
              id={`${idPrefix}-register-password`}
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              disabled={submitting}
              required
            />
          </div>

          <p role="alert" className="min-h-4 text-xs text-danger">
            {error}
          </p>

          {renderActions(
            bootstrapRequired ? 'Create admin account' : 'Request verification code',
            bootstrapRequired ? 'Creating admin account…' : 'Requesting code…'
          )}
        </form>
      )}

      {mode === 'register' && pendingOtp && (
        <form onSubmit={handleVerifyOtp} className="space-y-3" noValidate>
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-control border border-subtle bg-accent-soft px-3 py-2.5 text-xs text-fg"
          >
            <KeyRound aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
            <div className="space-y-1">
              <p className="font-medium">
                Verification code sent to your administrator. Ask them for the 6-digit code.
              </p>
              <p className="text-muted">
                {pendingOtp.message}
                {pendingOtp.expires_at ? ` Expires around ${formatExpiry(pendingOtp.expires_at)}.` : ''}
              </p>
            </div>
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-otp-code`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              6-digit verification code
            </label>
            <Input
              id={`${idPrefix}-otp-code`}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
              className="text-center font-mono text-lg tracking-[0.3em]"
              disabled={submitting}
              autoFocus
              required
            />
          </div>

          <p role="alert" className="min-h-4 text-xs text-danger">
            {error}
          </p>

          {renderActions(
            'Verify & create account',
            'Verifying…',
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setPendingOtp(null)
                setOtpCode('')
                setError('')
              }}
              disabled={submitting}
              className="mr-auto"
            >
              <ArrowLeft />
              Back
            </Button>
          )}
        </form>
      )}
    </div>
  )
}
