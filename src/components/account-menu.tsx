import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { LibraryBig, LogIn, LogOut, ShieldCheck } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import { fetchAdminOtps } from '@/lib/api-client'

function initialsFor(name: string, email: string): string {
  const source = (name || email).trim()
  if (!source) return '?'
  const parts = source.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  return source.slice(0, 2).toUpperCase()
}

export function AccountMenu() {
  const { user, loading, logout, openAuthModal, openAdminOtpModal, adminOtpModalOpen } = useAuth()
  const { messages } = useI18n()
  const [pendingOtpCount, setPendingOtpCount] = useState(0)

  const isAdmin = user?.role === 'admin'

  const refreshOtpCount = useCallback(async () => {
    if (!isAdmin) {
      setPendingOtpCount(0)
      return
    }
    try {
      const { otps } = await fetchAdminOtps()
      const now = Date.now()
      const active = otps.filter(
        (item) => !item.consumed_at && new Date(item.expires_at).getTime() > now
      ).length
      setPendingOtpCount(active)
    } catch {
      // Non-fatal badge poll error
    }
  }, [isAdmin])

  useEffect(() => {
    if (!isAdmin) return
    void refreshOtpCount()
    const timer = window.setInterval(() => {
      void refreshOtpCount()
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [isAdmin, refreshOtpCount, adminOtpModalOpen])

  if (loading) {
    return (
      <span
        aria-hidden
        className="inline-block h-7 w-16 animate-pulse rounded-control bg-surface-hover"
      />
    )
  }

  if (!user) {
    return (
      <Button variant="ghost" size="sm" onClick={() => openAuthModal('login')}>
        <LogIn />
        {messages.auth.signIn}
      </Button>
    )
  }

  const initials = initialsFor(user.name, user.email)

  return (
    <div className="flex items-center gap-1">
      {isAdmin && (
        <Button
          variant="ghost"
          size="sm"
          onClick={openAdminOtpModal}
          className="gap-1.5"
          aria-label={
            pendingOtpCount > 0 ? `${messages.auth.adminOtps} (${pendingOtpCount})` : messages.auth.adminOtps
          }
        >
          <ShieldCheck />
          <span className="hidden md:inline">{messages.auth.adminOtps}</span>
          {pendingOtpCount > 0 && (
            <span
              data-testid="admin-otp-count"
              className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-2xs font-bold text-white tabular-nums"
            >
              {pendingOtpCount}
            </span>
          )}
        </Button>
      )}

      <DropdownMenu onOpenChange={(open) => open && isAdmin && void refreshOtpCount()}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5"
            aria-label={`${messages.auth.signedInAs} ${user.name}`}
          >
            <span
              aria-hidden
              className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono text-2xs font-semibold text-accent"
            >
              {initials}
            </span>
            <span className="hidden max-w-[8rem] truncate sm:inline">{user.name}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <div className="px-2 py-1.5">
            <p className="text-2xs text-subtle">{messages.auth.signedInAs}</p>
            <p className="truncate text-sm font-medium text-fg">{user.name}</p>
            <p dir="ltr" className="truncate text-2xs text-subtle">
              {user.email}
            </p>
            {user.phone && (
              <p dir="ltr" className="truncate font-mono text-2xs text-subtle">
                {user.phone}
              </p>
            )}
          </div>
          <DropdownMenuSeparator />
          {isAdmin && (
            <DropdownMenuItem onSelect={openAdminOtpModal}>
              <ShieldCheck />
              <span className="flex-1">{messages.auth.adminOtps}</span>
              {pendingOtpCount > 0 && (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-2xs font-bold text-white tabular-nums">
                  {pendingOtpCount}
                </span>
              )}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem asChild>
            <Link to="/boards">
              <LibraryBig />
              {messages.navbar.myBoards}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive onSelect={() => void logout()}>
            <LogOut />
            {messages.auth.signOut}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
