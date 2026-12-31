import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { LibraryBig, LogIn, LogOut, Settings, ShieldCheck, UserCog } from 'lucide-react'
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

function isolateBidiAcronyms(text: string): string {
  // Isolate Latin acronyms like "OTP" inside Arabic strings using LRI..PDI so
  // mixed RTL/LTR labels such as "رموز OTP للمشرف" never invert word order.
  return text.replace(/\b(OTP)\b/g, '\u2066$1\u2069')
}

export function AccountMenu() {
  const {
    user,
    loading,
    logout,
    openAuthModal,
    openAdminOtpModal,
    adminOtpModalOpen,
    openAdminSettingsModal,
    openProfileSettingsModal,
  } = useAuth()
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
      <Button
        variant="ghost"
        size="sm"
        className="touch-target min-h-11 sm:min-h-0"
        onClick={() => openAuthModal('login')}
      >
        <LogIn />
        {messages.auth.signIn}
      </Button>
    )
  }

  const initials = initialsFor(user.name, user.email)
  const adminOtpsLabel = isolateBidiAcronyms(messages.auth.adminOtps)

  return (
    <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
      {isAdmin && (
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={openAdminSettingsModal}
            aria-label={messages.adminSettings.title}
            title={messages.adminSettings.title}
            data-testid="admin-settings-button"
            className="touch-target-icon min-h-11 min-w-11 px-0 sm:min-h-0 sm:min-w-0 sm:px-2.5"
          >
            <Settings />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={openAdminOtpModal}
            className="touch-target-icon min-h-11 min-w-11 gap-1.5 px-2 sm:min-h-0 sm:min-w-0 sm:px-2.5"
            aria-label={
              pendingOtpCount > 0 ? `${messages.auth.adminOtps} (${pendingOtpCount})` : messages.auth.adminOtps
            }
          >
            <ShieldCheck />
            <span dir="auto" className="hidden md:inline">
              {adminOtpsLabel}
            </span>
            {pendingOtpCount > 0 && (
              <span
                data-testid="admin-otp-count"
                className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-2xs font-bold text-white tabular-nums"
              >
                {pendingOtpCount}
              </span>
            )}
          </Button>
        </>
      )}

      <DropdownMenu onOpenChange={(open) => open && isAdmin && void refreshOtpCount()}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="touch-target-icon min-h-11 min-w-11 gap-1.5 px-2 sm:min-h-0 sm:min-w-0 sm:px-2.5"
            aria-label={`${messages.auth.signedInAs} ${user.name}`}
          >
            <span
              aria-hidden
              className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono text-2xs font-semibold text-accent"
            >
              {initials}
            </span>
            <span dir="auto" className="hidden max-w-[8rem] truncate sm:inline">
              <bdi dir="auto">{user.name}</bdi>
            </span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56 max-w-[calc(100vw-1rem)]">
          <div className="px-2.5 py-2 sm:px-2 sm:py-1.5">
            <p className="text-2xs text-subtle">{messages.auth.signedInAs}</p>
            <p dir="auto" className="truncate text-sm font-medium text-fg">
              <bdi dir="auto">{user.name}</bdi>
            </p>
            <p dir="ltr" className="truncate text-2xs text-subtle rtl:text-end">
              {user.email}
            </p>
            {user.phone && (
              <p dir="ltr" className="truncate font-mono text-2xs text-subtle rtl:text-end">
                {user.phone}
              </p>
            )}
          </div>
          <DropdownMenuSeparator />
          {isAdmin && (
            <>
              <DropdownMenuItem onSelect={openAdminSettingsModal}>
                <Settings />
                <span className="min-w-0 flex-1 truncate">{messages.adminSettings.title}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={openAdminOtpModal}>
                <ShieldCheck />
                <span dir="auto" className="min-w-0 flex-1 truncate">
                  {adminOtpsLabel}
                </span>
                {pendingOtpCount > 0 && (
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-2xs font-bold text-white tabular-nums">
                    {pendingOtpCount}
                  </span>
                )}
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onSelect={openProfileSettingsModal}>
            <UserCog />
            {messages.profileSettings.title}
          </DropdownMenuItem>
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
