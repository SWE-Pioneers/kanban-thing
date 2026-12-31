import { useEffect, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { UserPlus } from 'lucide-react'
import { AuthForm } from '@/components/auth-form'
import { LanguageToggle } from '@/components/language-toggle'
import { Button, Spinner } from '@/components/ui'
import { useAuth, type AuthModalMode } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import { boardRoute } from '@/lib/board-route'

interface AuthGateProps {
  children: ReactNode
  /** Allows read-only `?view=<token>` links on `/board` to open without signing in. */
  allowReadOnlyBoard?: boolean
}

export function AuthGate({ children, allowReadOnlyBoard = false }: AuthGateProps) {
  const { user, loading, bootstrapRequired } = useAuth()
  const { messages } = useI18n()
  const [searchParams] = useSearchParams()

  const invitedBoardId = searchParams.get('id')?.trim() || null
  const isExplicitInvite =
    searchParams.get('invite') === '1' || Boolean(searchParams.get('email')?.trim())
  const invitedEmail = searchParams.get('email')?.trim() || ''

  const [mode, setMode] = useState<AuthModalMode>(() =>
    bootstrapRequired || isExplicitInvite ? 'register' : 'login'
  )

  useEffect(() => {
    if (bootstrapRequired || isExplicitInvite) {
      setMode('register')
    }
  }, [bootstrapRequired, isExplicitInvite])

  if (allowReadOnlyBoard && boardRoute(searchParams).kind === 'read-only') {
    return <>{children}</>
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas">
        <Spinner size="lg" />
      </main>
    )
  }

  if (!user) {
    return (
      <main className="relative flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-10">
        <div className="absolute end-4 top-4">
          <LanguageToggle />
        </div>
        <div className="w-full max-w-md rounded-panel border border-subtle bg-surface-raised p-6 shadow-modal">
          <div className="mb-5 flex items-center gap-3">
            <img
              src="/brand/wing-badge.png"
              alt="WingCo"
              width={40}
              height={40}
              className="size-10 shrink-0 rounded-control object-cover shadow-sm"
            />
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-fg">
                {messages.common.brand}
              </h1>
              <p className="text-xs text-muted">
                {bootstrapRequired
                  ? messages.auth.firstTimeAdminTitle
                  : messages.auth.workspaceSubtitle}
              </p>
            </div>
          </div>

          {!bootstrapRequired && invitedBoardId && (
            <div className="mb-4 rounded-control border border-accent/40 bg-accent-soft/60 p-3 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-fg">
                <UserPlus aria-hidden className="size-3.5 shrink-0 text-accent" />
                <span>{messages.auth.inviteBannerTitle}</span>
              </p>
              <p className="mt-1 text-muted">{messages.auth.inviteBannerSteps}</p>
              {mode === 'login' && (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="mt-1.5 h-auto px-0 text-xs"
                  onClick={() => setMode('register')}
                >
                  {messages.auth.inviteCreateCta}
                </Button>
              )}
            </div>
          )}

          <AuthForm
            mode={mode}
            onModeChange={setMode}
            idPrefix="gate"
            initialEmail={invitedEmail}
          />
        </div>
      </main>
    )
  }

  return <>{children}</>
}
