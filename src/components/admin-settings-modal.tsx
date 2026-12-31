import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Check,
  Copy,
  Database,
  Eye,
  KeyRound,
  RefreshCw,
  Shield,
  Trash2,
  UserCog,
  Users,
  X,
} from 'lucide-react'
import { ProfileSettingsForm } from '@/components/profile-settings-modal'
import { Badge, Button, Input, Modal, ModalFooter, Select } from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import {
  fetchAdminBoards,
  fetchAdminUsage,
  fetchAdminUsers,
  updateAdminBoard,
  updateAdminUserRole,
} from '@/lib/api-client'
import { cn } from '@/lib/utils'
import type {
  AdminBoardItem,
  AdminUsageSnapshot,
  AdminUserItem,
  BoardVisibility,
  UserRole,
} from '@/types'

interface AdminSettingsModalProps {
  open: boolean
  onClose: () => void
}

type AdminTab = 'boards' | 'users' | 'usage' | 'profile'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function AdminSettingsModal({ open, onClose }: AdminSettingsModalProps) {
  const { user } = useAuth()
  const { messages, locale } = useI18n()
  const t = messages.adminSettings

  const [tab, setTab] = useState<AdminTab>('boards')
  const [boards, setBoards] = useState<AdminBoardItem[]>([])
  const [users, setUsers] = useState<AdminUserItem[]>([])
  const [usage, setUsage] = useState<AdminUsageSnapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [boardQuery, setBoardQuery] = useState('')
  const [selectedBoardId, setSelectedBoardId] = useState<string>('all')
  const [passwordDrafts, setPasswordDrafts] = useState<Record<string, string>>({})
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const isAdmin = user?.role === 'admin'

  const loadTab = useCallback(
    async (targetTab: AdminTab) => {
      if (!isAdmin) return
      setLoading(true)
      setError('')
      try {
        if (targetTab === 'boards') {
          const res = await fetchAdminBoards()
          setBoards(res.boards)
        } else if (targetTab === 'users') {
          const res = await fetchAdminUsers()
          setUsers(res.users)
        } else if (targetTab === 'usage') {
          const res = await fetchAdminUsage()
          setUsage(res.usage)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load admin data.')
      } finally {
        setLoading(false)
      }
    },
    [isAdmin]
  )

  useEffect(() => {
    if (!open || !isAdmin) return
    void loadTab(tab)
  }, [open, isAdmin, tab, loadTab])

  const filteredBoards = useMemo(() => {
    const bySelection =
      selectedBoardId === 'all' ? boards : boards.filter((b) => b.id === selectedBoardId)
    const q = boardQuery.trim().toLowerCase()
    if (!q) return bySelection
    return bySelection.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        (b.owner_name ?? '').toLowerCase().includes(q) ||
        (b.owner_email ?? '').toLowerCase().includes(q)
    )
  }, [boards, boardQuery, selectedBoardId])

  if (!isAdmin) return null

  const flashNotice = (msg: string) => {
    setNotice(msg)
    window.setTimeout(() => {
      setNotice((current) => (current === msg ? '' : current))
    }, 2500)
  }

  const handleBoardPatch = async (
    boardId: string,
    patch: {
      visibility?: BoardVisibility
      new_password?: string | null
      view_token_action?: 'generate' | 'revoke'
    },
    key: string
  ) => {
    setBusyKey(key)
    setError('')
    try {
      const { board } = await updateAdminBoard(boardId, patch)
      setBoards((prev) => prev.map((b) => (b.id === board.id ? board : b)))
      if (patch.new_password !== undefined) {
        setPasswordDrafts((prev) => ({ ...prev, [boardId]: '' }))
      }
      flashNotice(`${board.name}: ${t.savedNotice}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update board.')
    } finally {
      setBusyKey(null)
    }
  }

  const handleCopyShareLink = async (board: AdminBoardItem) => {
    if (!board.view_token) return
    const url = `${window.location.origin}/board?id=${encodeURIComponent(board.id)}&view=${encodeURIComponent(board.view_token)}`
    try {
      await navigator.clipboard.writeText(url)
      setCopiedId(board.id)
      window.setTimeout(() => {
        setCopiedId((current) => (current === board.id ? null : current))
      }, 2000)
    } catch {
      setError('Could not copy link.')
    }
  }

  const handleUserRoleChange = async (targetUser: AdminUserItem, nextRole: UserRole) => {
    setBusyKey(`user-${targetUser.id}`)
    setError('')
    try {
      const { user: updated } = await updateAdminUserRole(targetUser.id, nextRole)
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)))
      flashNotice(`${updated.name}: ${t.savedNotice}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user role.')
    } finally {
      setBusyKey(null)
    }
  }

  const visibilityLabel = (v: BoardVisibility) => {
    if (v === 'private') return t.visibilityPrivate
    if (v === 'public') return t.visibilityPublic
    return t.visibilityLink
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={t.title}
      description={t.description}
    >
      <div className="space-y-4">
        <div className="flex flex-col gap-2 border-b border-subtle pb-2 sm:flex-row sm:items-center sm:justify-between">
          <div
            className="flex w-full min-w-0 items-center gap-1 overflow-x-auto scrollbar-none sm:w-auto"
            role="tablist"
          >
            <Button
              type="button"
              role="tab"
              aria-selected={tab === 'boards'}
              variant={tab === 'boards' ? 'primary' : 'ghost'}
              size="sm"
              className="shrink-0"
              onClick={() => setTab('boards')}
            >
              <KeyRound className="size-3.5" />
              {t.tabBoards}
            </Button>
            <Button
              type="button"
              role="tab"
              aria-selected={tab === 'users'}
              variant={tab === 'users' ? 'primary' : 'ghost'}
              size="sm"
              className="shrink-0"
              onClick={() => setTab('users')}
            >
              <Users className="size-3.5" />
              {t.tabUsers}
            </Button>
            <Button
              type="button"
              role="tab"
              aria-selected={tab === 'usage'}
              variant={tab === 'usage' ? 'primary' : 'ghost'}
              size="sm"
              className="shrink-0"
              onClick={() => setTab('usage')}
            >
              <Database className="size-3.5" />
              {t.tabUsage}
            </Button>
            <Button
              type="button"
              role="tab"
              aria-selected={tab === 'profile'}
              variant={tab === 'profile' ? 'primary' : 'ghost'}
              size="sm"
              className="shrink-0"
              onClick={() => setTab('profile')}
            >
              <UserCog className="size-3.5" />
              {messages.profileSettings.tabLabel}
            </Button>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="self-end shrink-0 sm:self-auto"
            onClick={() => void loadTab(tab)}
            disabled={loading}
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            {messages.common.refresh}
          </Button>
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-control border border-danger bg-danger-soft px-3 py-2 text-xs text-danger"
          >
            {error}
          </p>
        )}

        {notice && (
          <p
            role="status"
            className="rounded-control border border-subtle bg-accent-soft px-3 py-2 text-xs text-accent"
          >
            {notice}
          </p>
        )}

        {tab === 'boards' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
              <div className="min-w-0 w-full sm:min-w-[12rem] sm:flex-1">
                <Select
                  value={selectedBoardId}
                  onChange={(e) => setSelectedBoardId(e.target.value)}
                  aria-label={t.tabBoards}
                >
                  <option value="all">
                    {messages.common.all} ({boards.length})
                  </option>
                  {boards.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="relative min-w-0 w-full sm:min-w-[12rem] sm:flex-1">
                <Input
                  type="search"
                  name="admin-board-filter"
                  autoComplete="off"
                  value={boardQuery}
                  onChange={(e) => setBoardQuery(e.target.value)}
                  placeholder={t.searchBoardsPlaceholder}
                  aria-label={t.searchBoardsPlaceholder}
                  className={cn(boardQuery && 'pe-8')}
                />
                {boardQuery && (
                  <button
                    type="button"
                    onClick={() => setBoardQuery('')}
                    aria-label={messages.common.clear}
                    className="absolute end-2 top-1/2 -translate-y-1/2 inline-flex min-h-8 min-w-8 items-center justify-center rounded p-1 text-subtle hover:text-fg sm:min-h-0 sm:min-w-0 sm:p-0.5"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>
            </div>

            {filteredBoards.length === 0 ? (
              <p className="rounded-control border border-subtle bg-surface p-4 text-center text-xs text-subtle">
                {loading ? messages.common.loading : t.noBoards}
              </p>
            ) : (
              <div className="space-y-2.5">
                {filteredBoards.map((board) => {
                  const draft = passwordDrafts[board.id] ?? ''
                  return (
                    <div
                      key={board.id}
                      className="min-w-0 space-y-2.5 rounded-control border border-subtle bg-surface p-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="min-w-0 break-words text-sm font-medium text-fg">
                              {board.name}
                            </span>
                            <Badge variant={board.requires_password ? 'accent' : 'neutral'}>
                              {board.requires_password ? t.passwordProtected : t.noPassword}
                            </Badge>
                            <Badge variant="neutral">{visibilityLabel(board.visibility)}</Badge>
                          </div>
                          <p className="mt-0.5 break-words text-2xs text-subtle">
                            {t.ownerLabel}:{' '}
                            {board.owner_name
                              ? `${board.owner_name}${board.owner_email ? ` (${board.owner_email})` : ''}`
                              : t.noOwner}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          {(['private', 'link', 'public'] as BoardVisibility[]).map((vis) => (
                            <Button
                              key={vis}
                              type="button"
                              size="sm"
                              variant={board.visibility === vis ? 'primary' : 'ghost'}
                              disabled={busyKey === `vis-${board.id}`}
                              onClick={() =>
                                void handleBoardPatch(
                                  board.id,
                                  { visibility: vis },
                                  `vis-${board.id}`
                                )
                              }
                            >
                              {visibilityLabel(vis)}
                            </Button>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                        <Input
                          type="password"
                          dir={draft ? 'ltr' : undefined}
                          autoComplete="new-password"
                          name={`board-password-${board.id}`}
                          value={draft}
                          onChange={(e) =>
                            setPasswordDrafts((prev) => ({
                              ...prev,
                              [board.id]: e.target.value,
                            }))
                          }
                          placeholder={t.newPasswordPlaceholder}
                          className="w-full sm:max-w-xs sm:flex-1 sm:text-xs"
                          aria-label={`${board.name} ${t.newPasswordPlaceholder}`}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={!draft.trim() || busyKey === `pw-${board.id}`}
                            onClick={() =>
                              void handleBoardPatch(
                                board.id,
                                { new_password: draft.trim() },
                                `pw-${board.id}`
                              )
                            }
                          >
                            <KeyRound className="size-3.5" />
                            {t.setPassword}
                          </Button>
                          {board.requires_password && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busyKey === `pw-clear-${board.id}`}
                              onClick={() =>
                                void handleBoardPatch(
                                  board.id,
                                  { new_password: null },
                                  `pw-clear-${board.id}`
                                )
                              }
                            >
                              <Trash2 className="size-3.5" />
                              {t.removePassword}
                            </Button>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-subtle pt-2 text-2xs text-subtle">
                        <span className="inline-flex items-center gap-1.5">
                          <Eye className="size-3.5 shrink-0" />
                          {t.viewTokenLabel}:{' '}
                          <code dir="ltr" className="font-mono text-fg">
                            {board.view_token ? `${board.view_token.slice(0, 8)}…` : messages.common.none}
                          </code>
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {board.view_token ? (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => void handleCopyShareLink(board)}
                              >
                                {copiedId === board.id ? (
                                  <>
                                    <Check className="size-3.5" />
                                    {messages.common.copied}
                                  </>
                                ) : (
                                  <>
                                    <Copy className="size-3.5" />
                                    {t.copyShareLink}
                                  </>
                                )}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={busyKey === `vt-${board.id}`}
                                onClick={() =>
                                  void handleBoardPatch(
                                    board.id,
                                    { view_token_action: 'revoke' },
                                    `vt-${board.id}`
                                  )
                                }
                              >
                                {t.revokeToken}
                              </Button>
                            </>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busyKey === `vt-${board.id}`}
                              onClick={() =>
                                void handleBoardPatch(
                                  board.id,
                                  { view_token_action: 'generate' },
                                  `vt-${board.id}`
                                )
                              }
                            >
                              {t.generateToken}
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'users' && (
          <div className="space-y-2">
            {users.length === 0 ? (
              <p className="rounded-control border border-subtle bg-surface p-4 text-center text-xs text-subtle">
                {loading ? messages.common.loading : t.noUsers}
              </p>
            ) : (
              users.map((u) => {
                const isSelf = u.id === user?.id
                const nextRole: UserRole = u.role === 'admin' ? 'user' : 'admin'
                return (
                  <div
                    key={u.id}
                    className="flex flex-col gap-2.5 rounded-control border border-subtle bg-surface p-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="min-w-0 break-words text-sm font-medium text-fg">{u.name}</span>
                        <Badge variant={u.role === 'admin' ? 'accent' : 'neutral'}>
                          {u.role === 'admin' ? t.roleAdmin : t.roleUser}
                        </Badge>
                        {u.phone_verified && <Badge variant="neutral">{t.verifiedBadge}</Badge>}
                      </div>
                      <p dir="ltr" className="mt-0.5 break-all text-2xs text-subtle sm:truncate">
                        {u.email}
                        {u.phone ? ` · ${u.phone}` : ''}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="self-start sm:self-auto"
                      disabled={isSelf || busyKey === `user-${u.id}`}
                      onClick={() => void handleUserRoleChange(u, nextRole)}
                    >
                      <Shield className="size-3.5" />
                      {u.role === 'admin' ? t.makeUser : t.makeAdmin}
                    </Button>
                  </div>
                )
              })
            )}
          </div>
        )}

        {tab === 'usage' && (
          <div className="space-y-3">
            {!usage ? (
              <p className="rounded-control border border-subtle bg-surface p-4 text-center text-xs text-subtle">
                {loading ? messages.common.loading : '—'}
              </p>
            ) : (
              <>
                {usage.warnings.map((w) => (
                  <p
                    key={w}
                    role="alert"
                    className="rounded-control border border-danger bg-danger-soft px-3 py-2 text-xs text-danger"
                  >
                    {w}
                  </p>
                ))}
                <div className="rounded-control border border-subtle bg-surface p-3">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                    <span className="font-medium text-fg">{t.storageLabel}</span>
                    <span dir="ltr" className="font-mono text-subtle">
                      {formatBytes(usage.dbBytes)} / {formatBytes(usage.dbLimitBytes)} ({usage.dbUsagePct}%)
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-hover">
                    <div
                      className="h-full rounded-full bg-accent transition-all"
                      style={{ width: `${Math.min(100, Math.max(1, usage.dbUsagePct))}%` }}
                    />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-2xs text-subtle">
                    <span>
                      {t.dialectLabel}: <strong className="text-fg">{usage.dialect}</strong>
                    </span>
                    <span>
                      {t.checkedAtLabel}:{' '}
                      <span dir="ltr">{new Date(usage.checkedAt).toLocaleString(locale)}</span>
                    </span>
                  </div>
                </div>

                <div className="rounded-control border border-subtle bg-surface p-3">
                  <p className="mb-2 text-xs font-medium text-fg">{t.tableCountsTitle}</p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    {[
                      { label: t.usersCount, value: usage.counts.users },
                      { label: t.boardsCount, value: usage.counts.boards },
                      { label: t.cardsCount, value: usage.counts.cards },
                      { label: t.eventsCount, value: usage.counts.board_events },
                      { label: t.notesCount, value: usage.counts.board_notes },
                    ].map((stat) => (
                      <div
                        key={stat.label}
                        className="rounded-control border border-subtle bg-canvas px-2.5 py-2 text-center"
                      >
                        <div className="font-mono text-base font-semibold text-fg tabular-nums">
                          {stat.value}
                        </div>
                        <div className="text-2xs text-subtle">{stat.label}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}
        {tab === 'profile' && <ProfileSettingsForm />}
      </div>

      <ModalFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {messages.common.close}
        </Button>
      </ModalFooter>
    </Modal>
  )
}
