import { Button, Modal, ModalFooter } from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'
import { daysUntil, formatExpiryDate } from '@/lib/board-lifespan'

interface BoardLifespanModalProps {
  open: boolean
  onClose: () => void
  /** `undefined` while loading, `null` for a permanent board, or an ISO expiry timestamp. */
  expiresAt: string | null | undefined
}

export function BoardLifespanModal({ open, onClose, expiresAt }: BoardLifespanModalProps) {
  const { messages, format } = useI18n()
  const isPermanent = expiresAt === null

  const expiryLine = (iso: string) => {
    const date = formatExpiryDate(new Date(iso))
    if (new Date(iso).getTime() <= Date.now()) {
      return `${messages.lifespan.expired} (${date})`
    }
    const daysLeft = daysUntil(iso)
    return `${date} — ${format(messages.lifespan.daysLeft, { days: daysLeft })}`
  }

  return (
    <Modal open={open} onClose={onClose} title={messages.board.boardLifespan} size="sm">
      <p className="text-sm text-fg">
        {expiresAt === undefined
          ? messages.common.loading
          : isPermanent
            ? messages.lifespan.permanent
            : expiryLine(expiresAt)}
      </p>
      <ModalFooter>
        <Button onClick={onClose}>{messages.common.close}</Button>
      </ModalFooter>
    </Modal>
  )
}
