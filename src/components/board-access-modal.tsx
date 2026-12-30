import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, Globe, Link2, Lock, Mail, Shield, ShieldCheck, Trash2, UserPlus, Users } from 'lucide-react'
import { Badge, Button, IconButton, Input, Modal, ModalFooter, Select } from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import {
  ApiError,
  addBoardMember,
  claimBoard,
  fetchBoardMembers,
  fetchBoardPolicies,
  removeBoardMember,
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

  const isOwner = role === 'owner'

  const loadMembers = useCallback(async () => {
    if (!isOwner) return
    setLoadingMembers(true)
    try {
      const res = await fetchBoardMembers(boardId)
      setMembers(res.members)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load board members.')
    } finally {
      setLoadingMembers(false)
    }
  }, [boardId, isOwner])

  const loadPolicies = useCallback(async () => {
    if (!isOwner) return
    setLoadingPolicies(true)
    try {
      const res = await fetchBoardPolicies(boardId)
      setPolicies(buildInitialPolicies(res.policies))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load permissions matrix.')
    } finally {
      setLoadingPolicies(false)
    }
  }, [boardId, isOwner])

  useEffect(() => {
    if (!open) return
    setActiveTab('members')
    setError('')
    setNotice('')
    setInviteEmail('')
    if (isOwner) void loadMembers()
  }, [open, isOwner, loadMembers])

  useEffect(() => {
    if (!open || !isOwner || activeTab !== 'permissions') return
    setError('')
    setNotice('')
    void loadPolicies()
  }, [open, isOwner, activeTab, loadPolicies])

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
    if (next === visibility) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const res = await updateBoardVisibility(boardId, next)
      onUpdated({ visibility: res.visibility ?? next })
      setNotice(`Visibility updated to ${next}.`)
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
      const res = await addBoardMember(boardId, trimmed, inviteRole)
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
      await removeBoardMember(boardId, member.user_id)
      setMembers((prev) => prev.filter((m) => m.user_id !== member.user_id))
      setNotice(`Removed ${member.email}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove member.')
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
      const res = await updateBoardPolicies(boardId, policies)
      setPolicies(buildInitialPolicies(res.policies))
      setNotice(messages.access.matrixSaved)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save permissions matrix.')
    } finally {
      setSavingPolicies(false)
    }
  }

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
                    const selected = visibility === option.value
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
                  {messages.access.membersLabel} ({members.length})
                </p>
                {loadingMembers ? (
                  <p className="text-xs text-subtle">{messages.common.loading}</p>
                ) : members.length === 0 ? (
                  <p className="text-xs text-subtle">{messages.access.noMembers}</p>
                ) : (
                  <ul className="divide-y divide-subtle rounded-card border border-subtle bg-surface">
                    {members.map((member) => (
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
              {loadingPolicies ? (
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
