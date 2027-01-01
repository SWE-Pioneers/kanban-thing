import { AuthForm } from '@/components/auth-form'
import { Modal } from '@/components/ui'
import { useAuth, type AuthModalMode } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'

interface AuthModalProps {
  open: boolean
  mode: AuthModalMode
  onModeChange: (mode: AuthModalMode) => void
  onClose: () => void
}

export function AuthModal({ open, mode, onModeChange, onClose }: AuthModalProps) {
  const { bootstrapRequired } = useAuth()
  const { messages } = useI18n()

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        mode === 'login'
          ? messages.auth.signIn
          : mode === 'forgot'
            ? messages.auth.forgotPasswordTitle
            : bootstrapRequired
              ? messages.auth.firstTimeAdminTitle
              : messages.auth.createAccount
      }
      description={
        mode === 'login'
          ? messages.auth.workspaceSubtitle
          : mode === 'forgot'
            ? messages.auth.forgotPasswordDesc
            : bootstrapRequired
              ? messages.auth.firstTimeAdminDesc
              : messages.auth.pendingApprovalDesc
      }
      size="sm"
    >
      <AuthForm
        mode={mode}
        onModeChange={onModeChange}
        onSuccess={onClose}
        onCancel={onClose}
        idPrefix="modal-auth"
        showFooterBorder
      />
    </Modal>
  )
}
