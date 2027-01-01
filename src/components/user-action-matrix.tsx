import { useCallback, useEffect, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Badge, Button, Select } from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'
import { fetchBoardUserPolicies, updateBoardUserPolicies } from '@/lib/api-client'
import {
  BOARD_ACTIONS,
  type BoardAction,
  type BoardRole,
  type UserActionPolicy,
  type UserActionPolicyInput,
} from '@/types'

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

type OverrideMode = 'inherit' | 'allow' | 'deny'

interface OverrideDraft {
  mode: OverrideMode
  own_only: boolean
  assigned_only: boolean
  allowed_columns: string[]
}

function buildDraftMap(policies: UserActionPolicy[]): Record<BoardAction, OverrideDraft> {
  const map = {} as Record<BoardAction, OverrideDraft>
  for (const action of BOARD_ACTIONS) {
    map[action] = {
      mode: 'inherit',
      own_only: false,
      assigned_only: false,
      allowed_columns: [],
    }
  }
  for (const p of policies) {
    map[p.action] = {
      mode: p.allowed ? 'allow' : 'deny',
      own_only: Boolean(p.own_only),
      assigned_only: Boolean(p.assigned_only),
      allowed_columns: p.allowed_columns ?? [],
    }
  }
  return map
}

interface UserActionMatrixProps {
  boardId: string
  userId: string
  userLabel?: string
  onSaved?: () => void
  onError?: (msg: string) => void
}

export function UserActionMatrix({
  boardId,
  userId,
  userLabel,
  onSaved,
  onError,
}: UserActionMatrixProps) {
  const { messages } = useI18n()
  const [drafts, setDrafts] = useState<Record<BoardAction, OverrideDraft>>(() => buildDraftMap([]))
  const [userRole, setUserRole] = useState<BoardRole | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    if (!boardId || !userId) return
    setLoading(true)
    setNotice('')
    try {
      const res = await fetchBoardUserPolicies(boardId, userId)
      setDrafts(buildDraftMap(res.policies))
      setUserRole(res.role)
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Could not load user permissions.')
    } finally {
      setLoading(false)
    }
  }, [boardId, userId, onError])

  useEffect(() => {
    void load()
  }, [load])

  const updateDraft = (action: BoardAction, patch: Partial<OverrideDraft>) => {
    setNotice('')
    setDrafts((prev) => ({
      ...prev,
      [action]: { ...prev[action], ...patch },
    }))
  }

  const handleSave = async () => {
    setSaving(true)
    setNotice('')
    try {
      const payload: UserActionPolicyInput[] = []
      for (const action of BOARD_ACTIONS) {
        const d = drafts[action]
        if (d.mode === 'inherit') continue
        payload.push({
          action,
          allowed: d.mode === 'allow',
          own_only: d.mode === 'allow' ? d.own_only : false,
          assigned_only: d.mode === 'allow' ? d.assigned_only : false,
          allowed_columns: d.mode === 'allow' ? d.allowed_columns : [],
        })
      }
      await updateBoardUserPolicies(boardId, userId, payload)
      setNotice(messages.access.matrixSaved)
      onSaved?.()
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Could not save user permissions.')
    } finally {
      setSaving(false)
    }
  }

  const handleReset = async () => {
    setSaving(true)
    setNotice('')
    try {
      await updateBoardUserPolicies(boardId, userId, [])
      setDrafts(buildDraftMap([]))
      setNotice(messages.access.matrixSaved)
      onSaved?.()
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Could not reset user permissions.')
    } finally {
      setSaving(false)
    }
  }

  const roleLabels: Record<BoardRole, string> = {
    owner: messages.access.roleOwner,
    editor: messages.access.roleEditor,
    viewer: messages.access.roleViewer,
  }

  if (loading) {
    return <p className="text-xs text-subtle">{messages.common.loading}</p>
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {userLabel && <span className="font-medium text-fg">{userLabel}</span>}
          <Badge variant={userRole === 'owner' ? 'accent' : 'neutral'}>
            {userRole ? roleLabels[userRole] : messages.access.roleNone}
          </Badge>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={saving}
          onClick={() => void handleReset()}
        >
          <RotateCcw className="size-3.5" />
          {messages.access.resetUserOverrides}
        </Button>
      </div>

      <div className="overflow-x-auto rounded-card border border-subtle bg-surface">
        <table className="w-full border-collapse text-start text-xs">
          <thead>
            <tr className="border-b border-subtle bg-surface-raised text-2xs font-medium uppercase tracking-wide text-muted">
              <th className="px-3 py-2">{messages.access.matrixAction}</th>
              <th className="px-3 py-2">{messages.access.scopeUser}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-subtle">
            {BOARD_ACTIONS.map((action) => {
              const d = drafts[action]
              const supportsOwnOnly = OWN_ONLY_ACTIONS.has(action)
              const supportsAssignedOnly = ASSIGNED_ONLY_ACTIONS.has(action)
              const actionLabel = messages.access.actions[action] ?? action
              return (
                <tr key={action} className="align-top">
                  <td className="px-3 py-2.5 font-medium text-fg">{actionLabel}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Select
                        aria-label={`${actionLabel} override`}
                        value={d.mode}
                        onChange={(e) =>
                          updateDraft(action, { mode: e.target.value as OverrideMode })
                        }
                        className="w-36"
                      >
                        <option value="inherit">{messages.access.overrideInherit}</option>
                        <option value="allow">{messages.access.overrideAllow}</option>
                        <option value="deny">{messages.access.overrideDeny}</option>
                      </Select>

                      {d.mode === 'allow' && supportsOwnOnly && (
                        <label className="inline-flex cursor-pointer items-center gap-1 text-2xs text-muted">
                          <input
                            type="checkbox"
                            checked={d.own_only}
                            onChange={(e) => updateDraft(action, { own_only: e.target.checked })}
                            className="size-3.5 rounded accent-accent"
                          />
                          <span>{messages.access.ownOnly}</span>
                        </label>
                      )}

                      {d.mode === 'allow' && supportsAssignedOnly && (
                        <label className="inline-flex cursor-pointer items-center gap-1 text-2xs text-muted">
                          <input
                            type="checkbox"
                            checked={d.assigned_only}
                            onChange={(e) =>
                              updateDraft(action, { assigned_only: e.target.checked })
                            }
                            className="size-3.5 rounded accent-accent"
                          />
                          <span>{messages.access.assignedOnly}</span>
                        </label>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {notice ? <p className="text-xs text-success">{notice}</p> : <span />}
        <Button type="button" size="sm" variant="primary" disabled={saving} onClick={() => void handleSave()}>
          {saving ? messages.common.saving : messages.access.matrixSave}
        </Button>
      </div>
    </div>
  )
}
