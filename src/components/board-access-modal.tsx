import { useCallback, useEffect, useState } from 'react'
import { Globe, Link2, Lock, Shield, ShieldCheck, Trash2, UserPlus, Users } from 'lucide-react'
import { Badge, Button, IconButton, Input, Modal, ModalFooter, Select } from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import {
  addBoardMember,
  claimBoard,
  fetchBoardMembers,
  fetchBoardPolicies,
  removeBoardMember,
  updateBoardPolicies,
  updateBoardVisibility,
} from '@/lib/api-client'
import { boardPassword } from '@/lib/board-writes'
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

const VISIBILITY_OPTIONS: {
  value: BoardVisibility
  label: string
  description: string
  icon: typeof Lock
}[] = [
  {
    value: 'private',
    label: 'Private',
    description: 'Only the owner and invited members can access this board.',
    icon: Lock,
  },
  {
    value: 'link',
    label: 'Anyone with link',
    description: 'Anyone with the board link (and password, if set) can open it.',
    icon: Link2,
  },
  {
    value: 'public',
    label: 'Public',
    description: 'Open board accessible via link without account restrictions.',
    icon: Globe,
  },
]

const ACTION_LABELS: Record<BoardAction, string> = {
  'board:read': 'View board',
  'board:manage': 'Manage board',
  'board:brief_edit': 'Edit brief',
  'column:create': 'Create columns',
  'column:edit': 'Edit columns',
  'column:delete': 'Delete columns',
  'card:create': 'Create cards',
  'card:edit': 'Edit cards',
  'card:move': 'Move cards',
  'card:delete': 'Delete cards',
  'note:create': 'Create notes',
  'note:edit': 'Edit notes',
  'note:delete': 'Delete notes',
  'share:manage': 'Manage share links',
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
    try {
      const res = await addBoardMember(boardId, trimmed, inviteRole)
      setMembers((prev) => {
        const filtered = prev.filter((m) => m.user_id !== res.member.user_id)
        return [...filtered, res.member]
      })
      setInviteEmail('')
      setNotice(`Added ${res.member.email} as ${res.member.role}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add member.')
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
      setNotice('Permissions matrix saved.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save permissions matrix.')
    } finally {
      setSavingPolicies(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Access & members"
      description="Manage ownership, visibility, and account collaborators for this board."
      size={isOwner && activeTab === 'permissions' ? 'lg' : 'md'}
    >
      {ownerId === null && (
        <div className="rounded-panel border border-subtle bg-surface p-4">
          <div className="flex items-start gap-3">
            <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-fg">Unowned board</p>
              <p className="mt-1 text-xs text-muted">
                This board is currently accessible by link and password only. Claim it to your
                account to make it private, invite specific members, and keep it synced across
                devices.
              </p>
              <div className="mt-3">
                {user ? (
                  <Button variant="primary" size="sm" onClick={handleClaim} disabled={busy}>
                    {busy ? 'Claiming…' : 'Claim this board to your account'}
                  </Button>
                ) : (
                  <Button variant="primary" size="sm" onClick={() => openAuthModal('login')}>
                    Sign in to claim this board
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
            <span className="text-sm font-medium text-fg">Board visibility</span>
            <Badge variant="neutral">{visibility}</Badge>
          </div>
          {role && (
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-xs text-muted">Your role</span>
              <Badge variant="accent">{role}</Badge>
            </div>
          )}
          <p className="mt-3 text-xs text-subtle">
            Only the board owner can change visibility or manage members.
          </p>
        </div>
      )}

      {isOwner && (
        <div className="space-y-5">
          <div
            role="tablist"
            aria-label="Access settings"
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
              Members &amp; Visibility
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
              Permissions Matrix
            </button>
          </div>

          {activeTab === 'members' && (
            <>
              <div>
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
                  Visibility
                </p>
                <div className="grid gap-2">
                  {VISIBILITY_OPTIONS.map((option) => {
                    const Icon = option.icon
                    const selected = visibility === option.value
                    return (
                      <button
                        key={option.value}
                        type="button"
                        disabled={busy}
                        onClick={() => void handleVisibilityChange(option.value)}
                        aria-pressed={selected}
                        className={`focus-ring flex items-start gap-3 rounded-card border p-3 text-left transition-colors duration-fast ${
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
                            {selected && <Badge variant="accent">Active</Badge>}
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
                  Add member
                </p>
                <form onSubmit={handleAddMember} className="flex flex-wrap items-center gap-2">
                  <Input
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="collaborator@example.com"
                    aria-label="Member email"
                    className="min-w-[12rem] flex-1"
                    disabled={busy}
                    required
                  />
                  <Select
                    aria-label="Member role"
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as 'editor' | 'viewer')}
                    disabled={busy}
                    className="w-28"
                  >
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                  </Select>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={busy || !inviteEmail.trim()}
                  >
                    <UserPlus />
                    Add
                  </Button>
                </form>
              </div>

              <div className="border-t border-subtle pt-4">
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
                  Members ({members.length})
                </p>
                {loadingMembers ? (
                  <p className="text-xs text-subtle">Loading members…</p>
                ) : members.length === 0 ? (
                  <p className="text-xs text-subtle">No invited members yet.</p>
                ) : (
                  <ul className="divide-y divide-subtle rounded-card border border-subtle bg-surface">
                    {members.map((member) => (
                      <li key={member.user_id} className="flex items-center gap-2 px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-fg">{member.name}</p>
                          <p className="truncate text-2xs text-subtle">{member.email}</p>
                        </div>
                        <Badge variant={member.role === 'owner' ? 'accent' : 'neutral'}>
                          {member.role}
                        </Badge>
                        {member.role !== 'owner' && (
                          <IconButton
                            label={`Remove ${member.email}`}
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
              <p className="text-xs text-muted">
                Configure role permissions and attribute-based restrictions (Own only / Assigned
                only) for Editors and Viewers.
              </p>

              {loadingPolicies ? (
                <p className="text-xs text-subtle">Loading permissions…</p>
              ) : (
                <div className="overflow-x-auto rounded-card border border-subtle bg-surface">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-subtle bg-surface-raised text-2xs font-medium uppercase tracking-wide text-muted">
                        <th className="px-3 py-2">Action</th>
                        <th className="px-3 py-2">Editor</th>
                        <th className="px-3 py-2">Viewer</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-subtle">
                      {BOARD_ACTIONS.map((action) => {
                        const supportsOwnOnly = OWN_ONLY_ACTIONS.has(action)
                        const supportsAssignedOnly = ASSIGNED_ONLY_ACTIONS.has(action)
                        return (
                          <tr key={action} className="align-top">
                            <td className="px-3 py-2.5 font-medium text-fg">
                              {ACTION_LABELS[action]}
                            </td>
                            {POLICY_ROLES.map((targetRole) => {
                              const policy = getPolicy(targetRole, action)
                              const roleLabel = targetRole === 'editor' ? 'Editor' : 'Viewer'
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
                                        aria-label={`${roleLabel} allow ${ACTION_LABELS[action]}`}
                                        className="size-3.5 rounded border-subtle accent-accent"
                                      />
                                      <span>Allow</span>
                                    </label>
                                    {supportsOwnOnly && (
                                      <label
                                        className={`inline-flex items-center gap-2 pl-5 text-2xs ${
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
                                          aria-label={`${roleLabel} own only ${ACTION_LABELS[action]}`}
                                          className="size-3 rounded border-subtle accent-accent"
                                        />
                                        <span>Own only</span>
                                      </label>
                                    )}
                                    {supportsAssignedOnly && (
                                      <label
                                        className={`inline-flex items-center gap-2 pl-5 text-2xs ${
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
                                          aria-label={`${roleLabel} assigned only ${ACTION_LABELS[action]}`}
                                          className="size-3 rounded border-subtle accent-accent"
                                        />
                                        <span>Assigned only</span>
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
                  {savingPolicies ? 'Saving…' : 'Save permissions'}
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
          Close
        </Button>
      </ModalFooter>
    </Modal>
  )
}
