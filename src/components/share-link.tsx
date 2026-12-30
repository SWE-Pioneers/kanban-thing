'use client'

import { useEffect, useMemo, useState } from 'react'
import { Check, Eye, EyeOff, Link as LinkIcon, UserPlus } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Modal,
  ModalFooter,
} from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'
import { createClient } from '@/lib/api-client'
import { boardPassword } from '@/lib/board-writes'
import { getShareOrigin } from '@/lib/metadata'
import type { BoardViewTokenResult, WriteResult } from '@/types'

type Status = 'idle' | 'copied' | 'revoked' | 'failed'

export default function ShareLink({ boardId }: { boardId: string }) {
  const { messages } = useI18n()
  const [status, setStatus] = useState<Status>('idle')
  const [isRevoking, setIsRevoking] = useState(false)
  const [viewUrl, setViewUrl] = useState<string | null>(null)
  const client = useMemo(createClient, [])

  const labels: Record<Status, string> = {
    idle: messages.navbar.share,
    copied: messages.navbar.shareCopied,
    revoked: messages.navbar.shareRevoked,
    failed: messages.navbar.shareFailed,
  }

  useEffect(() => {
    if (status === 'idle') return
    const timer = setTimeout(() => setStatus('idle'), 2500)
    return () => clearTimeout(timer)
  }, [status])

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setStatus('copied')
    } catch (error) {
      console.error('Failed to copy board link:', error)
      setStatus('failed')
    }
  }

  const copyEditLink = () => copy(`${getShareOrigin()}/board?id=${boardId}`)
  const copyInviteLink = () => copy(`${getShareOrigin()}/board?id=${boardId}&invite=1`)

  // WebKit drops transient user activation across an awaited non-clipboard promise,
  // so the token is minted when the menu opens and copied synchronously on select.
  const mintViewLink = async (open: boolean) => {
    if (!open) return
    setViewUrl(null)

    const { data, error } = await client.rpc<BoardViewTokenResult>('board_view_token', {
      board_id_param: boardId,
      password_attempt: boardPassword(boardId),
    })

    if (error || data?.status !== 'ok') {
      console.error('Failed to mint view-only token:', error ?? data?.status)
      return
    }

    setViewUrl(`${getShareOrigin()}/board?view=${data.view_token}`)
  }

  const revokeViewLink = async () => {
    setIsRevoking(false)

    const { data, error } = await client.rpc<WriteResult>('board_revoke_view_token', {
      board_id_param: boardId,
      password_attempt: boardPassword(boardId),
    })

    if (error || data !== 'ok') {
      console.error('Failed to revoke view-only token:', error ?? data)
      setStatus('failed')
      return
    }

    setViewUrl(null)
    setStatus('revoked')
  }

  return (
    <>
      <DropdownMenu onOpenChange={(open) => void mintViewLink(open)}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-live="polite">
            {status === 'idle' || status === 'failed' ? <LinkIcon /> : <Check />}
            {labels[status]}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={copyInviteLink}>
            <UserPlus />
            {messages.navbar.shareInviteLink}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={copyEditLink}>
            <LinkIcon />
            {messages.navbar.shareEditLink}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => (viewUrl ? copy(viewUrl) : setStatus('failed'))}>
            <Eye />
            {messages.navbar.shareViewLink}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive onSelect={() => setIsRevoking(true)}>
            <EyeOff />
            {messages.navbar.revokeViewLink}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Modal
        open={isRevoking}
        onClose={() => setIsRevoking(false)}
        title={messages.navbar.revokeTitle}
        size="sm"
      >
        <p className="text-sm text-muted">
          {messages.navbar.revokeDesc}
        </p>
        <ModalFooter>
          <Button variant="ghost" onClick={() => setIsRevoking(false)}>
            {messages.common.cancel}
          </Button>
          <Button variant="danger" onClick={revokeViewLink}>
            {messages.navbar.revokeAction}
          </Button>
        </ModalFooter>
      </Modal>
    </>
  )
}
