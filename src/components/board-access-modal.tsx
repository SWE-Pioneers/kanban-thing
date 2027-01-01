import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Copy, Globe, Link2, Lock, Mail, Shield, ShieldCheck, Trash2, UserPlus, Users } from 'lucide-react'
import { UserActionMatrix } from '@/components/user-action-matrix'
import { Badge, Button, IconButton, Input, Modal, ModalFooter, Select } from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import {
  ApiError,
  addBoardMember,
  claimBoard,
  fetchAdminBoards,
  fetchBoardDirectory,
  fetchBoardMembers,
  fetchBoardPolicies,
  fetchMyBoards,
  removeBoardMember,
  setAdminUserBoardRole,
  updateBoardPolicies,
  updateBoardVisibility,
} from '@/lib/api-client'
import { boardPassword } from '@/lib/board-writes'
import { getShareOrigin } from '@/lib/metadata'
import {
  BOARD_ACTIONS,
  type BoardAction,
  type BoardMember,
  type BoardRole,
  type BoardVisibility,
  type DirectoryUser,
  type RoleActionPolicy,
} from '@/types'

interface BoardAccessModalProps {
  open: boolean
  onClose: () => void
  boardId: string
  ownerId: string | null
  visibility: BoardVisibility
  role: BoardRole | null
  onUpdated: (patch: {
    ownerId?: string | null
    visibility?: BoardVisibility
    role?: BoardRole | null
  }) => void
}

const OWN_ONLY_ACTIONS = new Set<BoardAction>([
  'card:edit',
  'card:delete',
  'note:edit',
  'note:delete',
])

const ASSIGNED_ONLY_ACTIONS = new Set<BoardAction>([
  'card:edit',
  'card:move',
  'card:delete',
])

const POLICY_ROLES: Exclude<BoardRole, 'owner'>[] = ['editor', 'viewer']

function defaultPolicyFor(
  role: Exclude<BoardRole, 'owner'>,
  action: BoardAction
): RoleActionPolicy {
  const allowed =
    role === 'editor'
      ? action !== 'board:manage'
      : action === 'board:read'
  return {
    role,
    action,
    allowed,
    own_only: false,
    assigned_only: false,
    allowed_columns: [],
  }
}

function buildInitialPolicies(incoming: RoleActionPolicy[]): RoleActionPolicy[] {
  const map = new Map<string, RoleActionPolicy>()
  for (const role of POLICY_ROLES) {
    for (const action of BOARD_ACTIONS) {
      map.set(`${role}:${action}`, defaultPolicyFor(role, action))
    }
  }
  for (const policy of incoming) {
    map.set(`${policy.role}:${policy.action}`, {
      ...policy,
      own_only: Boolean(policy.own_only),
      assigned_only: Boolean(policy.assigned_only),
      allowed_columns: policy.allowed_columns ?? [],
    })
  }
  return Array.from(map.values())
}

export function BoardAccessModal({
  open,
  onClose,
  boardId,
  ownerId,
  visibility,
  role,
  onUpdated,
}: BoardAccessModalProps) {
  const { user, openAuthModal } = useAuth()
  const { messages, format } = useI18n()
  const [activeTab, setActiveTab] = useState<'members' | 'permissions'>('members')
  const [members, setMembers] = useState<BoardMember[]>([])
  const [loadingMembers, setLoadingMembers] = useState(false)
  const [policies, setPolicies] = useState<RoleActionPolicy[]>(() => buildInitialPolicies([]))
  const [loadingPolicies, setLoadingPolicies] = useState(false)
  const [savingPolicies, setSavingPolicies] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pendingInviteEmail, setPendingInviteEmail] = useState<string | null>(null)
  const [copiedInvite, setCopiedInvite] = useState(false)

  const isOwner = role === 'owner' || user?.role === 'admin'
  const isAdmin = user?.role === 'admin'

  const [targetBoardId, setTargetBoardId] = useState(boardId)
  const [targetVisibility, setTargetVisibility] = useState<BoardVisibility>(visibility)
  const [boardOptions, setBoardOptions] = useState<Array<{ id: string; name: string; visibility: BoardVisibility }>>([])
  const [boardQuery, setBoardQuery] = useState('')
  const [orgUsers, setOrgUsers] = useState<DirectoryUser[]>([])
  const [memberQuery, setMemberQuery] = useState('')
  const [selectedUserId, setSelectedUserId] = useState('')
  const [permScope, setPermScope] = useState<'roles' | 'user'>('roles')

  const loadBoardsAndDirectory = useCallback(async () => {
    if (!isOwner) return
    try {
      const [boardsList, dirRes] = await Promise.all([
        isAdmin
          ? fetchAdminBoards().then((r) =>
              r.boards.map((b) => ({ id: b.id, name: b.name, visibility: b.visibility }))
            )
          : fetchMyBoards().then((r) =>
              r.boards
                .filter((b) => b.role === 'owner')
                .map((b) => ({ id: b.id, name: b.name, visibility: b.visibility }))
            ),
        fetchBoardDirectory(boardId, boardPassword(boardId)).catch(() => ({ users: [] })),
      ])
      setBoardOptions((prev) => {
        const hasCurrent = boardsList.some((b) => b.id === boardId)
        if (hasCurrent) return boardsList
        const fallback = prev.find((b) => b.id === boardId) ?? {
          id: boardId,
          name: boardId.slice(0, 8),
          visibility,
        }
        return [fallback, ...boardsList]
      })
      setOrgUsers(dirRes.users)
      setSelectedUserId((prev) =>
        prev && dirRes.users.some((u) => u.user_id === prev)
          ? prev
          : (dirRes.users[0]?.user_id ?? '')
      )
    } catch {
      // Non-fatal: current board remains selectable
    }
  }, [isOwner, isAdmin, boardId, visibility])

  const loadMembers = useCallback(async () => {
    if (!isOwner) return
    setLoadingMembers(true)
    try {
      const res = await fetchBoardMembers(targetBoardId)
      setMembers(res.members)
      if (res.visibility) setTargetVisibility(res.visibility)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load board members.')
    } finally {
      setLoadingMembers(false)
    }
  }, [targetBoardId, isOwner])

  const loadPolicies = useCallback(async () => {
    if (!isOwner) return
    setLoadingPolicies(true)
    try {
      const res = await fetchBoardPolicies(targetBoardId)
      setPolicies(buildInitialPolicies(res.policies))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load permissions matrix.')
    } finally {
      setLoadingPolicies(false)
    }
  }, [targetBoardId, isOwner])

  useEffect(() => {
    if (!open) return
    setActiveTab('members')
    setPermScope('roles')
    setTargetBoardId(boardId)
    setTargetVisibility(visibility)
    setBoardQuery('')
    setMemberQuery('')
    setError('')
    setNotice('')
    setInviteEmail('')
    if (isOwner) {
      void loadBoardsAndDirectory()
    }
  }, [open, isOwner, boardId, visibility, loadBoardsAndDirectory])

  useEffect(() => {
    if (!open || !isOwner) return
    void loadMembers()
  }, [open, isOwner, targetBoardId, loadMembers])

  useEffect(() => {
    if (!open || !isOwner || activeTab !== 'permissions') return
    setError('')
    setNotice('')
    void loadPolicies()
  }, [open, isOwner, activeTab, targetBoardId, loadPolicies])

  const handleClaim = async () => {
    if (!user) {
      openAuthModal('login')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await claimBoard(boardId, boardPassword(boardId))
      onUpdated({ ownerId: user.id, role: 'owner' })
      setNotice('Board claimed to your account.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not claim this board.')
    } finally {
      setBusy(false)
    }
  }

  const handleVisibilityChange = async (next: BoardVisibility) => {
    if (next === targetVisibility) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const res = await updateBoardVisibility(targetBoardId, next)
      const applied = res.visibility ?? next
      setTargetVisibility(applied)
      if (targetBoardId === boardId) {
        onUpdated({ visibility: applied })
      }
      setNotice(`Visibility updated to ${applied}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update board visibility.')
    } finally {
      setBusy(false)
    }
  }

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = inviteEmail.trim().toLowerCase()
    if (!trimmed) return

    setBusy(true)
    setError('')
    setNotice('')
    setPendingInviteEmail(null)
    setCopiedInvite(false)
    try {
      const res = await addBoardMember(targetBoardId, trimmed, inviteRole)
      setMembers((prev) => {
        const filtered = prev.filter((m) => m.user_id !== res.member.user_id)
        return [...filtered, res.member]
      })
      setInviteEmail('')
      setNotice(`Added ${res.member.email} as ${res.member.role}.`)
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'user_not_found' || err.status === 404)) {
        setPendingInviteEmail(trimmed)
      } else {
        setError(err instanceof Error ? err.message : 'Could not add member.')
      }
    } finally {
      setBusy(false)
    }
  }

  const handleRemoveMember = async (member: BoardMember) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await removeBoardMember(targetBoardId, member.user_id)
      setMembers((prev) => prev.filter((m) => m.user_id !== member.user_id))
      setNotice(`Removed ${member.email}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove member.')
    } finally {
      setBusy(false)
    }
  }

  const handleTargetUserRoleChange = async (userId: string, nextRole: 'none' | BoardRole) => {
    const targetUser = orgUsers.find((u) => u.user_id === userId)
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (isAdmin) {
        await setAdminUserBoardRole(userId, targetBoardId, nextRole === 'none' ? null : nextRole)
      } else if (nextRole === 'none') {
        await removeBoardMember(targetBoardId, userId)
      } else if (nextRole === 'editor' || nextRole === 'viewer') {
        if (!targetUser) throw new Error('User not found in directory.')
        await addBoardMember(targetBoardId, targetUser.email, nextRole)
      }
      await loadMembers()
      setNotice(messages.access.matrixSaved)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update member role.')
    } finally {
      setBusy(false)
    }
  }

  const getPolicy = (
    targetRole: Exclude<BoardRole, 'owner'>,
    action: BoardAction
  ): RoleActionPolicy =>
    policies.find((p) => p.role === targetRole && p.action === action) ??
    defaultPolicyFor(targetRole, action)

  const patchPolicy = (
    targetRole: Exclude<BoardRole, 'owner'>,
    action: BoardAction,
    patch: Partial<Pick<RoleActionPolicy, 'allowed' | 'own_only' | 'assigned_only'>>
  ) => {
    setNotice('')
    setPolicies((prev) =>
      prev.map((p) => {
        if (p.role !== targetRole || p.action !== action) return p
        const next = { ...p, ...patch }
        if (!next.allowed) {
          next.own_only = false
          next.assigned_only = false
        }
        return next
      })
    )
  }

  const handleSavePolicies = async () => {
    setSavingPolicies(true)
    setError('')
    setNotice('')
    try {
      const res = await updateBoardPolicies(targetBoardId, policies)
      setPolicies(buildInitialPolicies(res.policies))
      setNotice(messages.access.matrixSaved)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save permissions matrix.')
    } finally {
      setSavingPolicies(false)
    }
  }

  const filteredBoardOptions = useMemo(() => {
    const q = boardQuery.trim().toLowerCase()
    if (!q) return boardOptions
    return boardOptions.filter((b) => b.name.toLowerCase().includes(q))
  }, [boardOptions, boardQuery])

  const filteredOrgUsers = useMemo(() => {
    const q = memberQuery.trim().toLowerCase()
    if (!q) return orgUsers
    return orgUsers.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.phone ?? '').toLowerCase().includes(q)
    )
  }, [orgUsers, memberQuery])

  const filteredMembers = useMemo(() => {
    const q = memberQuery.trim().toLowerCase()
    if (!q) return members
    return members.filter(
      (m) => m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)
    )
  }, [members, memberQuery])

  const visibilityOptions = [
    {
      value: 'private' as const,
      label: messages.access.visPrivate,
      description: messages.access.visPrivateDesc,
      icon: Lock,
    },
    {
      value: 'link' as const,
      label: messages.access.visLink,
      description: messages.access.visLinkDesc,
      icon: Link2,
    },
    {
      value: 'public' as const,
      label: messages.access.visPublic,
      description: messages.access.visPublicDesc,
      icon: Globe,
    },
  ]

  const roleLabels: Record<BoardRole, string> = {
    owner: messages.access.roleOwner,
    editor: messages.access.roleEditor,
    viewer: messages.access.roleViewer,
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={messages.access.title}
      size={isOwner && activeTab === 'permissions' ? 'lg' : 'md'}
    >
      {ownerId === null && (
        <div className="rounded-panel border border-subtle bg-surface p-4">
          <div className="flex items-start gap-3">
            <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-fg">{messages.access.unownedNotice}</p>
              <div className="mt-3">
                {user ? (
                  <Button variant="primary" size="sm" onClick={handleClaim} disabled={busy}>
                    {busy ? messages.access.claiming : messages.access.claimBoard}
                  </Button>
                ) : (
                  <Button variant="primary" size="sm" onClick={() => openAuthModal('login')}>
                    {messages.auth.signIn}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {ownerId !== null && !isOwner && (
        <div className="rounded-panel border border-subtle bg-surface p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-fg">{messages.access.visibilityLabel}</span>
            <Badge variant="neutral">
              {visibilityOptions.find((v) => v.value === visibility)?.label ?? visibility}
            </Badge>
          </div>
          {role && (
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-xs text-muted">{messages.access.membersLabel}</span>
              <Badge variant="accent">{roleLabels[role]}</Badge>
            </div>
          )}
        </div>
      )}

      {isOwner && (
        <div className="space-y-5">
          {boardOptions.length > 1 && (
            <div className="space-y-2 rounded-control border border-subtle bg-surface p-3">
              <p className="text-2xs font-medium uppercase tracking-wide text-muted">
                {messages.access.targetBoardLabel}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="search"
                  value={boardQuery}
                  onChange={(e) => setBoardQuery(e.target.value)}
                  placeholder={messages.access.filterBoardsPlaceholder}
                  aria-label={messages.access.filterBoardsPlaceholder}
                  className="min-w-[10rem] flex-1"
                />
                <Select
                  aria-label={messages.access.targetBoardLabel}
                  value={targetBoardId}
                  onChange={(e) => {
                    setTargetBoardId(e.target.value)
                    setNotice('')
                    setError('')
                  }}
                  className="min-w-[12rem] flex-1"
                >
                  {filteredBoardOptions.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                      {b.id === boardId ? ` (${messages.access.currentBoardBadge})` : ''}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          )}

          <div
            role="tablist"
            aria-label={messages.access.title}
            className="flex gap-1 rounded-panel border border-subtle bg-surface p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'members'}
              onClick={() => setActiveTab('members')}
              className={`focus-ring flex flex-1 items-center justify-center gap-1.5 rounded-control px-3 py-1.5 text-xs font-medium transition-colors duration-fast ${
                activeTab === 'members'
                  ? 'bg-surface-raised text-fg shadow-sm'
                  : 'text-muted hover:text-fg'
              }`}
            >
              <Users aria-hidden className="size-3.5" />
              {messages.access.tabMembers}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'permissions'}
              onClick={() => setActiveTab('permissions')}
              className={`focus-ring flex flex-1 items-center justify-center gap-1.5 rounded-control px-3 py-1.5 text-xs font-medium transition-colors duration-fast ${
                activeTab === 'permissions'
                  ? 'bg-surface-raised text-fg shadow-sm'
                  : 'text-muted hover:text-fg'
              }`}
            >
              <Shield aria-hidden className="size-3.5" />
              {messages.access.tabPermissions}
            </button>
          </div>

          {activeTab === 'members' && (
            <>
              <div>
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
                  {messages.access.visibilityLabel}
                </p>
                <div className="grid gap-2">
                  {visibilityOptions.map((option) => {
                    const Icon = option.icon
                    const selected = targetVisibility === option.value
                    return (
                      <button
                        key={option.value}
                        type="button"
                        disabled={busy}
                        onClick={() => void handleVisibilityChange(option.value)}
                        aria-pressed={selected}
                        className={`focus-ring flex items-start gap-3 rounded-card border p-3 text-start transition-colors duration-fast ${
                          selected
                            ? 'border-accent bg-accent-soft'
                            : 'border-subtle bg-surface hover:border-strong'
                        }`}
                      >
                        <Icon
                          aria-hidden
                          className={`mt-0.5 size-4 shrink-0 ${
                            selected ? 'text-accent' : 'text-muted'
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-fg">{option.label}</span>
                          </div>
                          <p className="mt-0.5 text-xs text-muted">{option.description}</p>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="border-t border-subtle pt-4">
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
                  {messages.access.inviteAction}
                </p>
                <form onSubmit={handleAddMember} className="flex flex-wrap items-center gap-2">
                  <Input
                    type="email"
                    dir="ltr"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder={messages.access.inviteEmailPlaceholder}
                    aria-label={messages.auth.email}
                    className="min-w-[12rem] flex-1"
                    disabled={busy}
                    required
                  />
                  <Select
                    aria-label={messages.access.membersLabel}
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as 'editor' | 'viewer')}
                    disabled={busy}
                    className="w-28"
                  >
                    <option value="editor">{messages.access.inviteRoleEditor}</option>
                    <option value="viewer">{messages.access.inviteRoleViewer}</option>
                  </Select>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={busy || !inviteEmail.trim()}
                  >
                    <UserPlus />
                    {messages.access.inviteAction}
                  </Button>
                </form>

                {pendingInviteEmail && (() => {
                  const inviteUrl = `${getShareOrigin()}/board?id=${encodeURIComponent(boardId)}&invite=1&email=${encodeURIComponent(pendingInviteEmail)}`
                  const subject = encodeURIComponent(messages.access.inviteEmailSubject)
                  const body = encodeURIComponent(
                    format(messages.access.inviteEmailBody, { url: inviteUrl })
                  )
                  const mailtoHref = `mailto:${encodeURIComponent(pendingInviteEmail)}?subject=${subject}&body=${body}`
                  return (
                    <div className="mt-3 rounded-control border border-accent/40 bg-accent-soft/50 p-3 text-xs">
                      <p className="font-semibold text-fg">
                        {format(messages.access.inviteUnregisteredTitle, {
                          email: pendingInviteEmail,
                        })}
                      </p>
                      <p className="mt-1 text-muted">{messages.access.inviteUnregisteredDesc}</p>
                      <p
                        dir="ltr"
                        className="mt-2 truncate rounded-tag border border-subtle bg-surface px-2 py-1 font-mono text-2xs text-fg"
                      >
                        {inviteUrl}
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="primary"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(inviteUrl)
                              setCopiedInvite(true)
                              setTimeout(() => setCopiedInvite(false), 2500)
                            } catch {
                              // Fallback ignored if clipboard blocked
                            }
                          }}
                        >
                          {copiedInvite ? <Check /> : <Copy />}
                          {copiedInvite ? messages.common.copied : messages.access.copyInviteLink}
                        </Button>
                        <Button asChild size="sm" variant="secondary">
                          <a href={mailtoHref}>
                            <Mail />
                            {messages.access.sendInviteEmail}
                          </a>
                        </Button>
                      </div>
                    </div>
                  )
                })()}
              </div>

              <div className="border-t border-subtle pt-4">
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
                  {messages.access.membersLabel} ({filteredMembers.length})
                </p>
                <Input
                  type="search"
                  value={memberQuery}
                  onChange={(e) => setMemberQuery(e.target.value)}
                  placeholder={messages.access.filterMembersPlaceholder}
                  aria-label={messages.access.filterMembersPlaceholder}
                  className="mb-2"
                />
                {loadingMembers ? (
                  <p className="text-xs text-subtle">{messages.common.loading}</p>
                ) : filteredMembers.length === 0 ? (
                  <p className="text-xs text-subtle">{messages.access.noMembers}</p>
                ) : (
                  <ul className="divide-y divide-subtle rounded-card border border-subtle bg-surface">
                    {filteredMembers.map((member) => (
                      <li key={member.user_id} className="flex items-center gap-2 px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-fg">{member.name}</p>
                          <p dir="ltr" className="truncate text-2xs text-subtle">
                            {member.email}
                          </p>
                        </div>
                        <Badge variant={member.role === 'owner' ? 'accent' : 'neutral'}>
                          {roleLabels[member.role]}
                        </Badge>
                        {member.role !== 'owner' && (
                          <IconButton
                            label={`${messages.access.removeMember}: ${member.email}`}
                            variant="danger"
                            size="sm"
                            icon={<Trash2 />}
                            disabled={busy}
                            onClick={() => void handleRemoveMember(member)}
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}

          {activeTab === 'permissions' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-1 rounded-panel border border-subtle bg-surface p-1">
                <button
                  type="button"
                  onClick={() => setPermScope('roles')}
                  className={`focus-ring flex-1 rounded-control px-3 py-1.5 text-xs font-medium transition-colors duration-fast ${
                    permScope === 'roles'
                      ? 'bg-surface-raised text-fg shadow-sm'
                      : 'text-muted hover:text-fg'
                  }`}
                >
                  {messages.access.scopeRoles}
                </button>
                <button
                  type="button"
                  onClick={() => setPermScope('user')}
                  className={`focus-ring flex-1 rounded-control px-3 py-1.5 text-xs font-medium transition-colors duration-fast ${
                    permScope === 'user'
                      ? 'bg-surface-raised text-fg shadow-sm'
                      : 'text-muted hover:text-fg'
                  }`}
                >
                  {messages.access.scopeUser}
                </button>
              </div>

              {permScope === 'user' ? (
                <div className="space-y-3">
                  <div className="space-y-2 rounded-control border border-subtle bg-surface p-3">
                    <p className="text-2xs font-medium uppercase tracking-wide text-muted">
                      {messages.access.pickOrgMemberLabel}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        type="search"
                        value={memberQuery}
                        onChange={(e) => {
                          const val = e.target.value
                          setMemberQuery(val)
                          const q = val.trim().toLowerCase()
                          const first = orgUsers.find(
                            (u) =>
                              !q ||
                              u.name.toLowerCase().includes(q) ||
                              u.email.toLowerCase().includes(q)
                          )
                          if (first) setSelectedUserId(first.user_id)
                        }}
                        placeholder={messages.access.filterMembersPlaceholder}
                        aria-label={messages.access.filterMembersPlaceholder}
                        className="min-w-[10rem] flex-1"
                      />
                      <Select
                        aria-label={messages.access.pickOrgMemberLabel}
                        value={selectedUserId}
                        onChange={(e) => setSelectedUserId(e.target.value)}
                        className="min-w-[12rem] flex-1"
                      >
                        {filteredOrgUsers.length === 0 ? (
                          <option value="">{messages.access.selectMemberPlaceholder}</option>
                        ) : (
                          filteredOrgUsers.map((u) => (
                            <option key={u.user_id} value={u.user_id}>
                              {u.name} ({u.email})
                            </option>
                          ))
                        )}
                      </Select>
                    </div>

                    {selectedUserId && (() => {
                      const currentMember = members.find((m) => m.user_id === selectedUserId)
                      const currentRole: 'none' | BoardRole = currentMember?.role ?? 'none'
                      return (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-subtle pt-2">
                          <span className="text-xs text-muted">
                            {messages.access.userBoardRoleLabel}
                          </span>
                          <Select
                            aria-label={messages.access.userBoardRoleLabel}
                            value={currentRole}
                            disabled={busy}
                            onChange={(e) =>
                              void handleTargetUserRoleChange(
                                selectedUserId,
                                e.target.value as 'none' | BoardRole
                              )
                            }
                            className="w-36"
                          >
                            <option value="none">{messages.access.roleNone}</option>
                            <option value="viewer">{messages.access.roleViewer}</option>
                            <option value="editor">{messages.access.roleEditor}</option>
                            {isAdmin && <option value="owner">{messages.access.roleOwner}</option>}
                          </Select>
                        </div>
                      )
                    })()}
                  </div>

                  {selectedUserId && (
                    <UserActionMatrix
                      boardId={targetBoardId}
                      userId={selectedUserId}
                      userLabel={
                        orgUsers.find((u) => u.user_id === selectedUserId)?.name
                      }
                      onError={(msg) => setError(msg)}
                    />
                  )}
                </div>
              ) : loadingPolicies ? (
                <p className="text-xs text-subtle">{messages.common.loading}</p>
              ) : (
                <div className="overflow-x-auto rounded-card border border-subtle bg-surface">
                  <table className="w-full border-collapse text-start text-xs">
                    <thead>
                      <tr className="border-b border-subtle bg-surface-raised text-2xs font-medium uppercase tracking-wide text-muted">
                        <th className="px-3 py-2">{messages.access.matrixAction}</th>
                        <th className="px-3 py-2">{messages.access.roleEditor}</th>
                        <th className="px-3 py-2">{messages.access.roleViewer}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-subtle">
                      {BOARD_ACTIONS.map((action) => {
                        const supportsOwnOnly = OWN_ONLY_ACTIONS.has(action)
                        const supportsAssignedOnly = ASSIGNED_ONLY_ACTIONS.has(action)
                        const actionLabel = messages.access.actions[action] ?? action
                        return (
                          <tr key={action} className="align-top">
                            <td className="px-3 py-2.5 font-medium text-fg">
                              {actionLabel}
                            </td>
                            {POLICY_ROLES.map((targetRole) => {
                              const policy = getPolicy(targetRole, action)
                              const roleLabel =
                                targetRole === 'editor'
                                  ? messages.access.roleEditor
                                  : messages.access.roleViewer
                              return (
                                <td key={targetRole} className="px-3 py-2.5">
                                  <div className="flex flex-col gap-1.5">
                                    <label className="inline-flex cursor-pointer items-center gap-2 text-fg">
                                      <input
                                        type="checkbox"
                                        checked={policy.allowed}
                                        disabled={savingPolicies}
                                        onChange={(e) =>
                                          patchPolicy(targetRole, action, {
                                            allowed: e.target.checked,
                                          })
                                        }
                                        aria-label={`${roleLabel} ${actionLabel}`}
                                        className="size-3.5 rounded border-subtle accent-accent"
                                      />
                                    </label>
                                    {supportsOwnOnly && (
                                      <label
                                        className={`inline-flex items-center gap-2 ps-5 text-2xs ${
                                          policy.allowed
                                            ? 'cursor-pointer text-muted'
                                            : 'cursor-not-allowed text-subtle opacity-60'
                                        }`}
                                      >
                                        <input
                                          type="checkbox"
                                          checked={policy.own_only}
                                          disabled={savingPolicies || !policy.allowed}
                                          onChange={(e) =>
                                            patchPolicy(targetRole, action, {
                                              own_only: e.target.checked,
                                            })
                                          }
                                          aria-label={`${roleLabel} ${messages.access.ownOnly} ${actionLabel}`}
                                          className="size-3 rounded border-subtle accent-accent"
                                        />
                                        <span>{messages.access.ownOnly}</span>
                                      </label>
                                    )}
                                    {supportsAssignedOnly && (
                                      <label
                                        className={`inline-flex items-center gap-2 ps-5 text-2xs ${
                                          policy.allowed
                                            ? 'cursor-pointer text-muted'
                                            : 'cursor-not-allowed text-subtle opacity-60'
                                        }`}
                                      >
                                        <input
                                          type="checkbox"
                                          checked={policy.assigned_only}
                                          disabled={savingPolicies || !policy.allowed}
                                          onChange={(e) =>
                                            patchPolicy(targetRole, action, {
                                              assigned_only: e.target.checked,
                                            })
                                          }
                                          aria-label={`${roleLabel} ${messages.access.assignedOnly} ${actionLabel}`}
                                          className="size-3 rounded border-subtle accent-accent"
                                        />
                                        <span>{messages.access.assignedOnly}</span>
                                      </label>
                                    )}
                                  </div>
                                </td>
                              )
                            })}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {permScope === 'roles' && (
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={loadingPolicies || savingPolicies}
                    onClick={() => void handleSavePolicies()}
                  >
                    {savingPolicies ? messages.common.saving : messages.access.matrixSave}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-xs text-danger">
          {error}
        </p>
      )}
      {notice && !error && (
        <p role="status" className="mt-3 text-xs text-muted">
          {notice}
        </p>
      )}

      <ModalFooter>
        <Button variant="ghost" onClick={onClose}>
          {messages.common.close}
        </Button>
      </ModalFooter>
    </Modal>
  )
}
