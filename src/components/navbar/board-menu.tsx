import {
  BellOff,
  CalendarClock,
  Copy,
  Download,
  History,
  Lock,
  Palette,
  Pencil,
  Settings,
  Trash2,
  Users,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from '@/components/ui'
import { useI18n } from '@/contexts/locale-context'

interface BoardMenuProps {
  canEdit?: boolean
  canManage?: boolean
  onAppearance: () => void
  onHistory?: () => void
  onAccess?: () => void
  onAdminSettings?: () => void
  onClearNotifications?: () => void
  onRename: () => void
  onDuplicate: () => void
  onSetPassword: () => void
  onLock: () => void
  canLock: boolean
  onLifespan: () => void
  onExportJson: () => void
  onExportCsv: () => void
  onDelete: () => void
}

export function BoardMenu({
  canEdit = true,
  canManage = canEdit,
  onAppearance,
  onHistory,
  onAccess,
  onAdminSettings,
  onClearNotifications,
  onRename,
  onDuplicate,
  onSetPassword,
  onLock,
  canLock,
  onLifespan,
  onExportJson,
  onExportCsv,
  onDelete,
}: BoardMenuProps) {
  const { messages } = useI18n()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={messages.navbar.boardOptions} size="sm" icon={<Settings />} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="max-w-[calc(100vw-1rem)]">
        <DropdownMenuItem onSelect={onAppearance}>
          <Palette />
          {messages.board.appearance}
        </DropdownMenuItem>
        {onHistory && (
          <DropdownMenuItem onSelect={onHistory}>
            <History />
            {messages.views.historyTitle}
          </DropdownMenuItem>
        )}
        {onAccess && (
          <DropdownMenuItem onSelect={onAccess}>
            <Users />
            {messages.navbar.access}
          </DropdownMenuItem>
        )}
        {onAdminSettings && (
          <DropdownMenuItem onSelect={onAdminSettings}>
            <Settings />
            {messages.adminSettings.title}
          </DropdownMenuItem>
        )}
        {onClearNotifications && (
          <DropdownMenuItem onSelect={onClearNotifications}>
            <BellOff />
            {messages.navbar.clearNotifications}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        {canEdit && (
          <>
            <DropdownMenuItem onSelect={onRename}>
              <Pencil />
              {messages.board.renameBoard}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onDuplicate}>
              <Copy />
              {messages.board.duplicateBoard}
            </DropdownMenuItem>
            {canManage && (
              <DropdownMenuItem onSelect={onSetPassword}>
                <Lock />
                {messages.board.boardPassword}
              </DropdownMenuItem>
            )}
          </>
        )}
        {canLock && (
          <DropdownMenuItem onSelect={onLock}>
            <Lock />
            {messages.board.lockBoard}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={onLifespan}>
          <CalendarClock />
          {messages.board.boardLifespan}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onExportJson}>
          <Download />
          {messages.board.exportJson}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onExportCsv}>
          <Download />
          {messages.board.exportCsv}
        </DropdownMenuItem>
        {canManage && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={onDelete}>
              <Trash2 />
              {messages.board.deleteBoard}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
