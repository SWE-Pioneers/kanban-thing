import { useEffect, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { AuthForm } from '@/components/auth-form'
import { Spinner } from '@/components/ui'
import { useAuth, type AuthModalMode } from '@/contexts/auth-context'
import { boardRoute } from '@/lib/board-route'

interface AuthGateProps {
  children: ReactNode
  /** Allows read-only `?view=<token>` links on `/board` to open without signing in. */
  allowReadOnlyBoard?: boolean
}

export function AuthGate({ children, allowReadOnlyBoard = false }: AuthGateProps) {
  const { user, loading, bootstrapRequired } = useAuth()
  const [searchParams] = useSearchParams()
  const [mode, setMode] = useState<AuthModalMode>('login')

  useEffect(() => {
    if (bootstrapRequired) {
      setMode('register')
    }
  }, [bootstrapRequired])

  if (allowReadOnlyBoard && boardRoute(searchParams).kind === 'read-only') {
    return <>{children}</>
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <Spinner size="lg" />
      </div>
    )
  }

  if (!user) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-10">
        <div className="w-full max-w-md rounded-panel border border-subtle bg-surface-raised p-6 shadow-modal">
          <div className="mb-5 flex items-center gap-3">
            <span
              aria-hidden
              className="flex size-10 shrink-0 items-center justify-center rounded-control border border-subtle bg-surface text-accent"
            >
              <Lock className="size-4" />
            </span>
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-fg">KanbanThing Workspace</h1>
              <p className="text-xs text-muted">
                {bootstrapRequired
                  ? 'Initialize your private team workspace administrator.'
                  : 'Sign in or request administrator verification to continue.'}
              </p>
            </div>
          </div>

          <AuthForm mode={mode} onModeChange={setMode} idPrefix="gate" />
        </div>
      </div>
    )
  }

  return <>{children}</>
}
