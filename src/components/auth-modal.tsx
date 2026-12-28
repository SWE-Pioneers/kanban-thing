import { AuthForm } from '@/components/auth-form'
import { Modal } from '@/components/ui'
import { useAuth, type AuthModalMode } from '@/contexts/auth-context'

interface AuthModalProps {
  open: boolean
  mode: AuthModalMode
  onModeChange: (mode: AuthModalMode) => void
  onClose: () => void
}

export function AuthModal({ open, mode, onModeChange, onClose }: AuthModalProps) {
  const { bootstrapRequired } = useAuth()

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'login' ? 'Sign in' : bootstrapRequired ? 'Admin setup' : 'Create account'}
      description={
        mode === 'login'
          ? 'Sign in with your email or phone number to access your team workspace.'
          : bootstrapRequired
            ? 'Create the first administrator account to manage employee verification codes.'
            : 'Request a 6-digit verification code from your administrator to activate your account.'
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
