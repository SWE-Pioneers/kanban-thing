import { useEffect, useState } from 'react'
import { ArrowLeft, KeyRound, ShieldCheck } from 'lucide-react'
import { Button, Input, ModalFooter } from '@/components/ui'
import { useAuth, type AuthModalMode } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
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
  initialEmail?: string
}

function formatExpiry(iso: string, locale: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString(locale === 'ar' ? 'ar' : undefined, {
    hour: '2-digit',
    minute: '2-digit',
  })
}

function isolateLtrTokensInPlaceholder(text: string): string {
  // Wrap LTR phone numbers and emails in Unicode Left-to-Right Isolate
  // (U+2066..U+2069) so adjacent Arabic words (e.g. "أو") never trigger UBA
  // Rule W2 and reverse "+218 91 000 0000" to "0000 000 91 218+".
  return text
    .replace(/(\+\d[\d\s()-]*\d)/g, '\u2066$1\u2069')
    .replace(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, '\u2066$1\u2069')
}

export function AuthForm({
  mode,
  onModeChange,
  onSuccess,
  onCancel,
  idPrefix = 'auth',
  showFooterBorder = false,
  initialEmail = '',
}: AuthFormProps) {
  const { bootstrapRequired, login, requestOtp, verifyOtp, forgotPassword, resetPassword } = useAuth()
  const { messages, locale, isRtl } = useI18n()
  const [identifier, setIdentifier] = useState(initialEmail)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState(initialEmail)
  const [password, setPassword] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [pendingOtp, setPendingOtp] = useState<PendingOtp | null>(null)
  const [resetState, setResetState] = useState<{
    status: 'otp_sent' | 'email_sent'
    request_id?: string
    expires_at: string
    message: string
  } | null>(null)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!initialEmail) return
    setEmail((prev) => prev || initialEmail)
    setIdentifier((prev) => prev || initialEmail)
  }, [initialEmail])

  useEffect(() => {
    setError('')
    setPassword('')
    setOtpCode('')
    setPendingOtp(null)
    setResetState(null)
  }, [mode])

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    const trimmedIdentifier = identifier.trim()
    if (trimmedIdentifier.length < 3) {
      setError(messages.auth.errEmailRequired)
      return
    }
    if (!password) {
      setError(messages.auth.errPasswordMin)
      return
    }

    setSubmitting(true)
    try {
      await login({ identifier: trimmedIdentifier, password })
      setIdentifier('')
      setPassword('')
      onSuccess?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : messages.auth.errInvalidCreds)
    } finally {
      setSubmitting(false)
    }
  }

  const handleRequestPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    const trimmedIdentifier = identifier.trim()
    if (trimmedIdentifier.length < 3) {
      setError(messages.auth.errEmailRequired)
      return
    }

    setSubmitting(true)
    try {
      const res = await forgotPassword({ identifier: trimmedIdentifier })
      setResetState(res)
      setOtpCode('')
      setPassword('')
    } catch (err) {
      setError(err instanceof Error ? err.message : messages.auth.errInvalidCreds)
    } finally {
      setSubmitting(false)
    }
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!resetState?.request_id) return
    const trimmedCode = otpCode.trim()
    if (!OTP_CODE_PATTERN.test(trimmedCode)) {
      setError(messages.auth.errEnterOtp)
      return
    }
    if (password.length < 8) {
      setError(messages.auth.errPasswordMin)
      return
    }

    setSubmitting(true)
    try {
      await resetPassword({
        request_id: resetState.request_id,
        code: trimmedCode,
        new_password: password,
      })
      setResetState(null)
      setOtpCode('')
      setPassword('')
      setIdentifier('')
      onSuccess?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : messages.auth.errEnterOtp)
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
      setError(messages.auth.errNameRequired)
      return
    }
    if (!PHONE_PATTERN.test(trimmedPhone)) {
      setError(messages.auth.errPhoneRequired)
      return
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError(messages.auth.errEmailRequired)
      return
    }
    if (password.length < 8) {
      setError(messages.auth.errPasswordMin)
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
      setError(err instanceof Error ? err.message : messages.auth.errEnterOtp)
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
      setError(messages.auth.errEnterOtp)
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
      setError(err instanceof Error ? err.message : messages.auth.errEnterOtp)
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
            {messages.common.cancel}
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
        aria-label={messages.auth.signIn}
        className="mb-4 grid grid-cols-2 gap-1 rounded-control border border-subtle bg-surface p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'login'}
          onClick={() => onModeChange('login')}
          className={cn(
            'touch-target focus-ring flex min-h-11 items-center justify-center rounded-control px-2.5 py-1.5 text-xs font-medium transition-colors duration-fast sm:min-h-0',
            mode === 'login' ? 'bg-surface-raised text-fg' : 'text-muted hover:text-fg'
          )}
        >
          {messages.auth.signIn}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'register'}
          onClick={() => onModeChange('register')}
          className={cn(
            'touch-target focus-ring flex min-h-11 items-center justify-center rounded-control px-2.5 py-1.5 text-xs font-medium transition-colors duration-fast sm:min-h-0',
            mode === 'register' ? 'bg-surface-raised text-fg' : 'text-muted hover:text-fg'
          )}
        >
          {messages.auth.createAccount}
        </button>
      </div>

      {mode === 'login' && (
        <form onSubmit={handleLogin} className="space-y-3" noValidate>
          <div>
            <label
              htmlFor={`${idPrefix}-identifier`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              {messages.auth.emailOrPhone}
            </label>
            <Input
              id={`${idPrefix}-identifier`}
              type="text"
              dir={identifier ? 'ltr' : isRtl ? 'rtl' : 'ltr'}
              autoComplete="username"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder={isolateLtrTokensInPlaceholder(messages.auth.emailOrPhonePlaceholder)}
              disabled={submitting}
              autoFocus
              required
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label
                htmlFor={`${idPrefix}-login-password`}
                className="block text-xs font-medium text-muted"
              >
                {messages.auth.password}
              </label>
              <button
                type="button"
                onClick={() => onModeChange('forgot')}
                className="focus-ring rounded text-2xs font-medium text-accent hover:underline"
              >
                {messages.auth.forgotPassword}
              </button>
            </div>
            <Input
              id={`${idPrefix}-login-password`}
              type="password"
              dir={password ? 'ltr' : isRtl ? 'rtl' : 'ltr'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={messages.auth.passwordPlaceholder}
              disabled={submitting}
              required
            />
          </div>

          <p className="text-2xs text-subtle">
            {messages.auth.phoneHelp}
          </p>

          <p role="alert" className="min-h-4 text-xs text-danger">
            {error}
          </p>

          {renderActions(messages.auth.signIn, messages.auth.signingIn)}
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
                {messages.auth.firstTimeAdminDesc}
              </span>
            </div>
          )}

          <div>
            <label
              htmlFor={`${idPrefix}-name`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              {messages.auth.fullName}
            </label>
            <Input
              id={`${idPrefix}-name`}
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={messages.auth.fullNamePlaceholder}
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
              {messages.auth.phone}
            </label>
            <Input
              id={`${idPrefix}-phone`}
              type="tel"
              dir="ltr"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder={isolateLtrTokensInPlaceholder(messages.auth.phonePlaceholder)}
              disabled={submitting}
              required
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-email`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              {messages.auth.email}
            </label>
            <Input
              id={`${idPrefix}-email`}
              type="email"
              dir="ltr"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={messages.auth.emailPlaceholder}
              disabled={submitting}
              required
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-register-password`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              {messages.auth.password}
            </label>
            <Input
              id={`${idPrefix}-register-password`}
              type="password"
              dir={password ? 'ltr' : isRtl ? 'rtl' : 'ltr'}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={messages.auth.passwordMinPlaceholder}
              disabled={submitting}
              required
            />
          </div>

          <p role="alert" className="min-h-4 text-xs text-danger">
            {error}
          </p>

          {renderActions(
            bootstrapRequired ? messages.auth.activateAdmin : messages.auth.requestCode,
            messages.auth.requestingCode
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
                {messages.auth.otpStepNotice}
              </p>
              <p className="text-muted">
                {pendingOtp.message}
                {pendingOtp.expires_at ? ` (${formatExpiry(pendingOtp.expires_at, locale)})` : ''}
              </p>
            </div>
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-otp-code`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              {messages.auth.otpCodeLabel}
            </label>
            <Input
              id={`${idPrefix}-otp-code`}
              type="text"
              dir="ltr"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder={messages.auth.otpCodePlaceholder}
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
            messages.auth.verifyAndCreate,
            messages.auth.verifying,
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setPendingOtp(null)
                setOtpCode('')
                setError('')
              }}
              disabled={submitting}
              className="me-auto"
            >
              <ArrowLeft className="rtl:rotate-180" />
              {messages.common.back}
            </Button>
          )}
        </form>
      )}

      {mode === 'forgot' && !resetState && (
        <form onSubmit={handleRequestPasswordReset} className="space-y-3" noValidate>
          <div>
            <label
              htmlFor={`${idPrefix}-forgot-identifier`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              {messages.auth.emailOrPhone}
            </label>
            <Input
              id={`${idPrefix}-forgot-identifier`}
              type="text"
              dir={identifier ? 'ltr' : isRtl ? 'rtl' : 'ltr'}
              autoComplete="username"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder={isolateLtrTokensInPlaceholder(messages.auth.emailOrPhonePlaceholder)}
              disabled={submitting}
              autoFocus
              required
            />
          </div>

          <p role="alert" className="min-h-4 text-xs text-danger">
            {error}
          </p>

          {renderActions(
            messages.auth.sendResetCode,
            messages.auth.sendingResetCode,
            <Button
              type="button"
              variant="ghost"
              onClick={() => onModeChange('login')}
              disabled={submitting}
              className="me-auto"
            >
              <ArrowLeft className="rtl:rotate-180" />
              {messages.auth.backToSignIn}
            </Button>
          )}
        </form>
      )}

      {mode === 'forgot' && resetState?.status === 'email_sent' && (
        <div className="space-y-3">
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-control border border-subtle bg-accent-soft px-3 py-2.5 text-xs text-fg"
          >
            <KeyRound aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
            <span>{messages.auth.resetEmailNotice}</span>
          </div>
          <div className="flex justify-end">
            <Button type="button" variant="ghost" onClick={() => onModeChange('login')}>
              <ArrowLeft className="rtl:rotate-180" />
              {messages.auth.backToSignIn}
            </Button>
          </div>
        </div>
      )}

      {mode === 'forgot' && resetState?.status === 'otp_sent' && (
        <form onSubmit={handleResetPassword} className="space-y-3" noValidate>
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-control border border-subtle bg-accent-soft px-3 py-2.5 text-xs text-fg"
          >
            <KeyRound aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
            <div className="space-y-1">
              <p>{messages.auth.resetOtpNotice}</p>
              {resetState.expires_at && (
                <p className="text-2xs text-muted">
                  {formatExpiry(resetState.expires_at, locale)}
                </p>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-reset-otp`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              {messages.auth.otpCodeLabel}
            </label>
            <Input
              id={`${idPrefix}-reset-otp`}
              type="text"
              dir="ltr"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder={messages.auth.otpCodePlaceholder}
              className="text-center font-mono text-lg tracking-[0.3em]"
              disabled={submitting}
              autoFocus
              required
            />
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-reset-password`}
              className="mb-1.5 block text-xs font-medium text-muted"
            >
              {messages.auth.newPasswordLabel}
            </label>
            <Input
              id={`${idPrefix}-reset-password`}
              type="password"
              dir={password ? 'ltr' : isRtl ? 'rtl' : 'ltr'}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={messages.auth.passwordMinPlaceholder}
              disabled={submitting}
              required
            />
          </div>

          <p role="alert" className="min-h-4 text-xs text-danger">
            {error}
          </p>

          {renderActions(
            messages.auth.resetPasswordAction,
            messages.auth.resettingPassword,
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setResetState(null)
                setOtpCode('')
                setPassword('')
                setError('')
              }}
              disabled={submitting}
              className="me-auto"
            >
              <ArrowLeft className="rtl:rotate-180" />
              {messages.common.back}
            </Button>
          )}
        </form>
      )}
    </div>
  )
}
