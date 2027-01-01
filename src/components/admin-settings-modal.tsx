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
import { UserActionMatrix } from '@/components/user-action-matrix'
import { Badge, Button, Input, Modal, ModalFooter, Select } from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import {
  deleteAdminUser,
  fetchAdminBoards,
  fetchAdminUsage,
  fetchAdminUserPermissions,
  fetchAdminUsers,
  setAdminUserBoardRole,
  updateAdminBoard,
  updateAdminToken,
  updateAdminUser,
  updateAdminUserRole,
} from '@/lib/api-client'
import { cn } from '@/lib/utils'
import type {
  AdminBoardItem,
  AdminUsageSnapshot,
  AdminUserApiToken,
  AdminUserBoardPermission,
  AdminUserItem,
  BoardRole,
  BoardVisibility,
  UserRole,
} from '@shared/contracts'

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
  const [userQuery, setUserQuery] = useState('')
  const [userBoardQuery, setUserBoardQuery] = useState('')
  const [expandedPermBoardId, setExpandedPermBoardId] = useState<string | null>(null)
  const [selectedBoardId, setSelectedBoardId] = useState<string>('all')
  const [selectedUserId, setSelectedUserId] = useState<string>('')
  const [userPerms, setUserPerms] = useState<AdminUserBoardPermission[]>([])
  const [userTokens, setUserTokens] = useState<AdminUserApiToken[]>([])
  const [loadingUserMatrix, setLoadingUserMatrix] = useState(false)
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
          setSelectedUserId((prev) =>
            prev && res.users.some((u) => u.id === prev) ? prev : (res.users[0]?.id ?? '')
          )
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

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase()
    if (!q) return users
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.phone ?? '').toLowerCase().includes(q)
    )
  }, [users, userQuery])

  const filteredUserPerms = useMemo(() => {
    const q = userBoardQuery.trim().toLowerCase()
    if (!q) return userPerms
    return userPerms.filter((p) => p.board_name.toLowerCase().includes(q))
  }, [userPerms, userBoardQuery])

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

  const loadUserMatrix = useCallback(
    async (userId: string) => {
      if (!isAdmin || !userId) {
        setUserPerms([])
        setUserTokens([])
        return
      }
      setLoadingUserMatrix(true)
      try {
        const res = await fetchAdminUserPermissions(userId)
        setUserPerms(res.boards)
        setUserTokens(res.tokens)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load user permissions.')
      } finally {
        setLoadingUserMatrix(false)
      }
    },
    [isAdmin]
  )

  useEffect(() => {
    if (!open || !isAdmin || tab !== 'users' || !selectedUserId) return
    void loadUserMatrix(selectedUserId)
  }, [open, isAdmin, tab, selectedUserId, loadUserMatrix])

  if (!isAdmin) return null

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

  const handleUserLockToggle = async (targetUser: AdminUserItem) => {
    const nextLocked = !targetUser.locked_at
    setBusyKey(`lock-${targetUser.id}`)
    setError('')
    try {
      const { user: updated } = await updateAdminUser(targetUser.id, {
        locked: nextLocked,
        locked_reason: nextLocked ? 'Locked by administrator' : null,
      })
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)))
      flashNotice(`${updated.name}: ${nextLocked ? 'Locked' : 'Unlocked'}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user lock state.')
    } finally {
      setBusyKey(null)
    }
  }

  const handleUserDelete = async (targetUser: AdminUserItem) => {
    setBusyKey(`del-${targetUser.id}`)
    setError('')
    try {
      await deleteAdminUser(targetUser.id)
      setUsers((prev) => {
        const next = prev.filter((u) => u.id !== targetUser.id)
        if (selectedUserId === targetUser.id) {
          setSelectedUserId(next[0]?.id ?? '')
        }
        return next
      })
      flashNotice(`${targetUser.name}: Deleted`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete user.')
    } finally {
      setBusyKey(null)
    }
  }

  const handleUserBoardRoleChange = async (
    userId: string,
    boardId: string,
    role: BoardRole | null
  ) => {
    setBusyKey(`perm-${userId}-${boardId}`)
    setError('')
    try {
      const { permission } = await setAdminUserBoardRole(userId, boardId, role)
      setUserPerms((prev) => prev.map((p) => (p.board_id === boardId ? permission : p)))
      flashNotice(`${permission.board_name}: Updated`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update board permission.')
    } finally {
      setBusyKey(null)
    }
  }

  const handleTokenUpdate = async (
    tokenId: string,
    patch: { expires_in_days?: number; revoke?: boolean }
  ) => {
    setBusyKey(`tok-${tokenId}`)
    setError('')
    try {
      const { token } = await updateAdminToken(tokenId, patch)
      setUserTokens((prev) => prev.map((tk) => (tk.id === token.id ? token : tk)))
      flashNotice('Token updated')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update token.')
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
          <div className="space-y-3">
            {users.length === 0 ? (
              <p className="rounded-control border border-subtle bg-surface p-4 text-center text-xs text-subtle">
                {loading ? messages.common.loading : t.noUsers}
              </p>
            ) : (
              <>
                <div className="space-y-2 rounded-control border border-subtle bg-surface p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      type="search"
                      value={userQuery}
                      onChange={(e) => {
                        const val = e.target.value
                        setUserQuery(val)
                        const q = val.trim().toLowerCase()
                        const firstMatch = users.find(
                          (u) =>
                            !q ||
                            u.name.toLowerCase().includes(q) ||
                            u.email.toLowerCase().includes(q) ||
                            (u.phone ?? '').toLowerCase().includes(q)
                        )
                        if (firstMatch && (!selectedUserId || !users.some((u) => u.id === selectedUserId && (!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))))) {
                          setSelectedUserId(firstMatch.id)
                        }
                      }}
                      placeholder={messages.access.filterMembersPlaceholder}
                      aria-label={messages.access.filterMembersPlaceholder}
                      className="min-w-[180px] flex-1"
                    />
                    <Select
                      id="admin-user-picker"
                      value={selectedUserId}
                      onChange={(e) => {
                        setSelectedUserId(e.target.value)
                        setExpandedPermBoardId(null)
                      }}
                      className="min-w-[220px] flex-1"
                    >
                      {filteredUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.email}){u.locked_at ? ' [LOCKED]' : ''}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>

                {(() => {
                  const selected = users.find((u) => u.id === selectedUserId)
                  if (!selected) return null
                  const isSelf = selected.id === user?.id
                  const nextRole: UserRole = selected.role === 'admin' ? 'user' : 'admin'
                  return (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-subtle bg-surface p-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-medium text-fg">{selected.name}</span>
                            <Badge variant={selected.role === 'admin' ? 'accent' : 'neutral'}>
                              {selected.role === 'admin' ? t.roleAdmin : t.roleUser}
                            </Badge>
                            {selected.locked_at && <Badge variant="danger">Locked</Badge>}
                          </div>
                          <p dir="ltr" className="mt-0.5 text-2xs text-subtle">
                            {selected.email}
                            {selected.phone ? ` · ${selected.phone}` : ''}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={isSelf || busyKey === `user-${selected.id}`}
                            onClick={() => void handleUserRoleChange(selected, nextRole)}
                          >
                            <Shield className="size-3.5" />
                            {selected.role === 'admin' ? t.makeUser : t.makeAdmin}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={isSelf || busyKey === `lock-${selected.id}`}
                            onClick={() => void handleUserLockToggle(selected)}
                          >
                            {selected.locked_at ? 'Unlock' : 'Lock'}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={isSelf || busyKey === `del-${selected.id}`}
                            onClick={() => void handleUserDelete(selected)}
                          >
                            <Trash2 className="size-3.5 text-danger" />
                            Delete
                          </Button>
                        </div>
                      </div>

                      <div className="space-y-2 rounded-control border border-subtle bg-surface p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-medium text-fg">
                            {messages.access.tabPermissions} ({filteredUserPerms.length})
                          </p>
                          <Input
                            type="search"
                            value={userBoardQuery}
                            onChange={(e) => setUserBoardQuery(e.target.value)}
                            placeholder={messages.access.filterBoardsPlaceholder}
                            aria-label={messages.access.filterBoardsPlaceholder}
                            className="w-full sm:w-56"
                          />
                        </div>
                        {loadingUserMatrix ? (
                          <p className="text-xs text-muted">{messages.common.loading}</p>
                        ) : filteredUserPerms.length === 0 ? (
                          <p className="text-xs text-muted">No boards found.</p>
                        ) : (
                          <div className="space-y-1.5">
                            {filteredUserPerms.map((perm) => {
                              const isExpanded = expandedPermBoardId === perm.board_id
                              return (
                                <div
                                  key={perm.board_id}
                                  className="space-y-2 rounded-control border border-subtle bg-bg px-2.5 py-2 text-xs"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate font-medium text-fg">{perm.board_name}</p>
                                      <p className="text-[11px] text-muted">
                                        Visibility: {perm.visibility} · Effective: {perm.effective_access}
                                      </p>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <Select
                                        aria-label={`Role for ${perm.board_name}`}
                                        value={perm.member_role ?? (perm.is_owner ? 'owner' : 'none')}
                                        disabled={busyKey === `perm-${selected.id}-${perm.board_id}`}
                                        onChange={(e) => {
                                          const val = e.target.value
                                          void handleUserBoardRoleChange(
                                            selected.id,
                                            perm.board_id,
                                            val === 'none' ? null : (val as BoardRole)
                                          )
                                        }}
                                        className="w-28"
                                      >
                                        <option value="none">None</option>
                                        <option value="viewer">Viewer</option>
                                        <option value="editor">Editor</option>
                                        <option value="owner">Owner</option>
                                      </Select>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant={isExpanded ? 'primary' : 'secondary'}
                                        onClick={() =>
                                          setExpandedPermBoardId(isExpanded ? null : perm.board_id)
                                        }
                                      >
                                        <Shield className="size-3.5" />
                                        {messages.access.scopeUser}
                                      </Button>
                                    </div>
                                  </div>
                                  {isExpanded && (
                                    <div className="border-t border-subtle pt-2">
                                      <UserActionMatrix
                                        boardId={perm.board_id}
                                        userId={selected.id}
                                        userLabel={`${selected.name} → ${perm.board_name}`}
                                        onError={(msg) => setError(msg)}
                                      />
                                    </div>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </div>

                      <div className="space-y-2 rounded-control border border-subtle bg-surface p-3">
                        <p className="text-xs font-medium text-fg">MCP API Tokens</p>
                        {loadingUserMatrix ? (
                          <p className="text-xs text-muted">{messages.common.loading}</p>
                        ) : userTokens.length === 0 ? (
                          <p className="text-xs text-muted">No API tokens for this user.</p>
                        ) : (
                          <div className="space-y-1.5">
                            {userTokens.map((tk) => (
                              <div
                                key={tk.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-subtle bg-bg px-2.5 py-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-medium text-fg">
                                    {tk.agent_name} · <code className="font-mono text-[11px] text-muted">{tk.token_prefix}…</code>
                                  </p>
                                  <p className="text-[11px] text-muted">
                                    {tk.revoked_at
                                      ? 'Revoked'
                                      : `Expires ${tk.expires_at.slice(0, 10)}`}
                                  </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={busyKey === `tok-${tk.id}`}
                                    onClick={() => void handleTokenUpdate(tk.id, { expires_in_days: 90, revoke: false })}
                                  >
                                    +90d
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={busyKey === `tok-${tk.id}`}
                                    onClick={() => void handleTokenUpdate(tk.id, { expires_in_days: 365, revoke: false })}
                                  >
                                    +365d
                                  </Button>
                                  {!tk.revoked_at && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      disabled={busyKey === `tok-${tk.id}`}
                                      onClick={() => void handleTokenUpdate(tk.id, { revoke: true })}
                                    >
                                      Revoke
                                    </Button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })()}
              </>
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
