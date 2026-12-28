import { useCallback, useEffect, useState } from 'react'
import { Globe, Link2, Lock, ShieldCheck, Trash2, UserPlus } from 'lucide-react'
import { Badge, Button, IconButton, Input, Modal, ModalFooter, Select } from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import {
  addBoardMember,
  claimBoard,
  fetchBoardMembers,
  removeBoardMember,
  updateBoardVisibility,
} from '@/lib/api-client'
import { boardPassword } from '@/lib/board-writes'
import type { BoardMember, BoardRole, BoardVisibility } from '@/types'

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
  const [members, setMembers] = useState<BoardMember[]>([])
  const [loadingMembers, setLoadingMembers] = useState(false)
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

  useEffect(() => {
    if (!open) return
    setError('')
    setNotice('')
    setInviteEmail('')
    if (isOwner) void loadMembers()
  }, [open, isOwner, loadMembers])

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

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Access & members"
      description="Manage ownership, visibility, and account collaborators for this board."
      size="md"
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
              <Button type="submit" variant="primary" size="sm" disabled={busy || !inviteEmail.trim()}>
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
