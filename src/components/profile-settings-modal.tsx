import { useEffect, useState } from 'react'
import { Button, Input, Modal, ModalFooter } from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import { updateProfile } from '@/lib/api-client'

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

export function ProfileSettingsModal({ open, onClose }: ProfileSettingsModalProps) {
  const { user } = useAuth()
  const { messages } = useI18n()
  const t = messages.profileSettings

  if (!user) return null

  return (
    <Modal open={open} onClose={onClose} size="md" title={t.title} description={t.description}>
      <ProfileSettingsForm showCancel onCancel={onClose} />
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {messages.common.close}
        </Button>
      </ModalFooter>
    </Modal>
  )
}
