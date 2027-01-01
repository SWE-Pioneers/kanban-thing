import { useEffect, useState } from 'react'
import type { UserApiToken } from '@shared/contracts'
import { Button, Input, Modal, ModalFooter } from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import {
  createUserApiToken,
  listUserApiTokens,
  renewUserApiToken,
  revokeUserApiToken,
  updateProfile,
} from '@/lib/api-client'

interface ProfileSettingsFormProps {
  onSaved?: () => void
  onCancel?: () => void
  showCancel?: boolean
}

export function ProfileSettingsForm({
  onSaved,
  onCancel,
  showCancel = false,
}: ProfileSettingsFormProps) {
  const { user, refreshUser } = useAuth()
  const { messages } = useI18n()
  const t = messages.profileSettings

  const [name, setName] = useState(user?.name ?? '')
  const [email, setEmail] = useState(user?.email ?? '')
  const [phone, setPhone] = useState(user?.phone ?? '')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    setName(user?.name ?? '')
    setEmail(user?.email ?? '')
    setPhone(user?.phone ?? '')
  }, [user?.name, user?.email, user?.phone])

  if (!user) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setNotice('')

    if (!name.trim()) {
      setError(messages.auth.errNameRequired)
      return
    }
    if (!email.trim()) {
      setError(messages.auth.errEmailRequired)
      return
    }
    if (newPassword) {
      if (newPassword.length < 8) {
        setError(messages.auth.errPasswordMin)
        return
      }
      if (newPassword !== confirmNewPassword) {
        setError(t.errPasswordMismatch)
        return
      }
      if (!currentPassword) {
        setError(t.errCurrentPasswordRequired)
        return
      }
    }

    setSaving(true)
    try {
      await updateProfile({
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim() ? phone.trim() : null,
        ...(newPassword
          ? { current_password: currentPassword, new_password: newPassword }
          : {}),
      })
      await refreshUser()
      setCurrentPassword('')
      setNewPassword('')
      setConfirmNewPassword('')
      setNotice(t.savedMessage)
      onSaved?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update profile.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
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

      <div className="space-y-3 rounded-control border border-subtle bg-surface p-3">
        <p className="text-xs font-medium text-fg">{t.accountSection}</p>
        <div>
          <label htmlFor="profile-name" className="mb-1 block text-xs font-medium text-muted">
            {messages.auth.fullName}
          </label>
          <Input
            id="profile-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>
        <div>
          <label htmlFor="profile-email" className="mb-1 block text-xs font-medium text-muted">
            {messages.auth.email}
          </label>
          <Input
            id="profile-email"
            type="email"
            dir="ltr"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div>
          <label htmlFor="profile-phone" className="mb-1 block text-xs font-medium text-muted">
            {messages.auth.phone}
          </label>
          <Input
            id="profile-phone"
            type="tel"
            dir="ltr"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder={messages.auth.phonePlaceholder}
          />
        </div>
      </div>

      <div className="space-y-3 rounded-control border border-subtle bg-surface p-3">
        <p className="text-xs font-medium text-fg">{t.passwordSection}</p>
        <div>
          <label
            htmlFor="profile-current-password"
            className="mb-1 block text-xs font-medium text-muted"
          >
            {t.currentPassword}
          </label>
          <Input
            id="profile-current-password"
            type="password"
            dir="ltr"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="profile-new-password"
              className="mb-1 block text-xs font-medium text-muted"
            >
              {t.newPassword}
            </label>
            <Input
              id="profile-new-password"
              type="password"
              dir="ltr"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={messages.auth.passwordMinPlaceholder}
            />
          </div>
          <div>
            <label
              htmlFor="profile-confirm-password"
              className="mb-1 block text-xs font-medium text-muted"
            >
              {t.confirmNewPassword}
            </label>
            <Input
              id="profile-confirm-password"
              type="password"
              dir="ltr"
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
            />
          </div>
        </div>
      </div>

      <div className="flex items-center justify-end gap-2">
        {showCancel && onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            {messages.common.cancel}
          </Button>
        )}
        <Button type="submit" variant="primary" disabled={saving}>
          {saving ? t.savingProfile : t.saveProfile}
        </Button>
      </div>
    </form>
  )
}

interface ProfileSettingsModalProps {
  open: boolean
  onClose: () => void
}

function McpApiTokensSection({ employeeName }: { employeeName: string }) {
  const [tokens, setTokens] = useState<UserApiToken[]>([])
  const [agentName, setAgentName] = useState('Antigravity')
  const [label, setLabel] = useState('')
  const [loading, setLoading] = useState(false)
  const [creating, setCreating] = useState(false)
  const [rawToken, setRawToken] = useState<string | null>(null)
  const [error, setError] = useState('')

  const loadTokens = async () => {
    setLoading(true)
    try {
      const res = await listUserApiTokens()
      setTokens(res.tokens)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load API tokens.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadTokens()
  }, [])

  const handleCreate = async () => {
    if (!agentName.trim()) {
      setError('Agent name is required.')
      return
    }
    setError('')
    setCreating(true)
    try {
      const res = await createUserApiToken({
        agent_name: agentName.trim(),
        label: label.trim() || `${agentName.trim()} (${employeeName})`,
      })
      setRawToken(res.raw_token)
      setLabel('')
      await loadTokens()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create API token.')
    } finally {
      setCreating(false)
    }
  }

  const handleRenew = async (id: string) => {
    setError('')
    try {
      await renewUserApiToken(id)
      await loadTokens()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to renew token.')
    }
  }

  const handleRevoke = async (id: string) => {
    setError('')
    try {
      await revokeUserApiToken(id)
      await loadTokens()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke token.')
    }
  }

  return (
    <div className="mt-4 space-y-3 rounded-control border border-subtle bg-surface p-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-medium text-fg">MCP API Tokens (30-Day Renewal)</p>
          <p className="text-[11px] text-muted">
            Attributed to employee <span className="font-medium text-fg">{employeeName}</span> and your selected agent.
          </p>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-control border border-danger bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
          {error}
        </p>
      )}

      {rawToken && (
        <div className="space-y-1.5 rounded-control border border-accent bg-accent-soft p-2.5 text-xs">
          <p className="font-medium text-fg">Copy your new MCP token now (shown once):</p>
          <code className="block break-all rounded bg-bg px-2 py-1 font-mono text-[11px] text-fg">
            {rawToken}
          </code>
          <p className="text-[11px] text-muted">
            Use header: <code className="font-mono">Authorization: Bearer {rawToken}</code>
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <label htmlFor="mcp-agent-name" className="mb-1 block text-[11px] font-medium text-muted">
            Agent Name
          </label>
          <Input
            id="mcp-agent-name"
            value={agentName}
            onChange={(e) => setAgentName(e.target.value)}
            placeholder="Antigravity, Claude Code, Cursor"
          />
        </div>
        <div>
          <label htmlFor="mcp-token-label" className="mb-1 block text-[11px] font-medium text-muted">
            Label (optional)
          </label>
          <Input
            id="mcp-token-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={`${agentName || 'Agent'} (${employeeName})`}
          />
        </div>
      </div>

      <div className="flex justify-end">
        <Button type="button" variant="secondary" size="sm" onClick={handleCreate} disabled={creating}>
          {creating ? 'Generating...' : 'Generate 30-Day Token'}
        </Button>
      </div>

      <div className="space-y-1.5">
        {loading ? (
          <p className="text-xs text-muted">Loading tokens...</p>
        ) : tokens.length === 0 ? (
          <p className="text-xs text-muted">No API tokens generated yet.</p>
        ) : (
          tokens.map((tok) => {
            const isRevoked = Boolean(tok.revoked_at)
            const isExpired = Date.parse(tok.expires_at) <= Date.now()
            return (
              <div
                key={tok.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-subtle bg-bg px-2.5 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-fg">
                    {tok.agent_name} · <span className="font-mono text-[11px] text-muted">{tok.token_prefix}…</span>
                  </p>
                  <p className="text-[11px] text-muted">
                    {isRevoked
                      ? 'Revoked'
                      : isExpired
                        ? `Expired ${tok.expires_at.slice(0, 10)}`
                        : `Expires ${tok.expires_at.slice(0, 10)}`}
                  </p>
                </div>
                {!isRevoked && (
                  <div className="flex items-center gap-1.5">
                    <Button type="button" variant="ghost" size="sm" onClick={() => void handleRenew(tok.id)}>
                      Renew 30d
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => void handleRevoke(tok.id)}>
                      Revoke
                    </Button>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

export function ProfileSettingsModal({ open, onClose }: ProfileSettingsModalProps) {
  const { user } = useAuth()
  const { messages } = useI18n()
  const t = messages.profileSettings

  if (!user) return null

  return (
    <Modal open={open} onClose={onClose} size="md" title={t.title} description={t.description}>
      <ProfileSettingsForm showCancel onCancel={onClose} />
      <McpApiTokensSection employeeName={user.name} />
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {messages.common.close}
        </Button>
      </ModalFooter>
    </Modal>
  )
}
