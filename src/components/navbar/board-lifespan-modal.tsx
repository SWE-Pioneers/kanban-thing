import { Button, Modal, ModalFooter } from '@/components/ui'
import { daysUntil, formatExpiryDate } from '@/lib/board-lifespan'

interface BoardLifespanModalProps {
  open: boolean
  onClose: () => void
  /** `undefined` while loading, `null` for a permanent board, or an ISO expiry timestamp. */
  expiresAt: string | null | undefined
}

const expiryLine = (expiresAt: string) => {
  const date = formatExpiryDate(new Date(expiresAt))
  if (new Date(expiresAt).getTime() <= Date.now())
    return `Expired ${date}. This board has expired and will be deleted.`

  const daysLeft = daysUntil(expiresAt)
  if (daysLeft === 0) return `Expires ${date}. Less than a day left.`
  return `Expires ${date}. ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left.`
}

export function BoardLifespanModal({ open, onClose, expiresAt }: BoardLifespanModalProps) {
  const isPermanent = expiresAt === null

  return (
    <Modal open={open} onClose={onClose} title="Board lifespan" size="sm">
      <p className="text-sm text-fg">
        {expiresAt === undefined
          ? 'Loading lifespan…'
          : isPermanent
            ? 'Permanent — this board never expires.'
            : expiryLine(expiresAt)}
      </p>
      {isPermanent ? (
        <p className="mt-2 text-sm text-muted">
          This board stays available indefinitely until you delete it. You can still export a copy as
          JSON or CSV at any time.
        </p>
      ) : (
        <>
          <p className="mt-2 text-sm text-muted">
            Temporary boards live for the span they were created with. On the expiry date, this
            board and every card on it are deleted permanently.
          </p>
          <p className="mt-2 text-sm text-muted">
            To keep this work, export the board, or duplicate it into a fresh permanent board.
          </p>
        </>
      )}
      <ModalFooter>
        <Button onClick={onClose}>Close</Button>
      </ModalFooter>
    </Modal>
  )
}
