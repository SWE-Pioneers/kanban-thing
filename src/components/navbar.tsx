import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Eye,
  History,
  LibraryBig,
  Plus,
  Terminal as TerminalIcon,
  TriangleAlert,
  Users,
} from 'lucide-react'
import { Badge, Button, IconButton } from '@/components/ui'
import { AccountMenu } from '@/components/account-menu'
import { BoardAccessModal } from '@/components/board-access-modal'
import { BoardExpirationTimer } from '@/components/board-expiration-timer'
import { BoardSwitcher } from '@/components/board-switcher'
import { BrandLogo } from '@/components/brand-logo'
import type { CardEditorData } from '@/components/card-editor'
import { CreateModal } from '@/components/create-modal'
import { HistoryDrawer } from '@/components/history-drawer'
import { LanguageToggle } from '@/components/language-toggle'
import ShareLink from '@/components/share-link'
import { TerminalInterface } from '@/components/terminal-interface'
import { BoardMenu } from '@/components/navbar/board-menu'
import { BoardLifespanModal } from '@/components/navbar/board-lifespan-modal'
import { NotificationsBell } from '@/components/navbar/notifications-bell'
import type { NoteDraft } from '@/components/notes-view'
import {
  DeleteBoardModal,
  DuplicateBoardModal,
  RenameBoardModal,
  SetPasswordModal,
} from '@/components/navbar/board-modals'
import { ThemePicker } from '@/components/theme-picker'
import { exportBoardAsCsv, exportBoardAsJson } from '@/components/navbar/board-export'
import { runBoardCommand } from '@/components/navbar/board-commands'
import { useAuth } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import { useHoursLeft } from '@/hooks/use-board-expiration'
import { EXPIRY_WARNING_HOURS, expiryWarningText } from '@/lib/board-lifespan'
import { numbered } from '@/components/board/dnd'
import { createClient, markBoardNotificationsRead } from '@/lib/api-client'
import { createBoardPermissionHelpers } from '@/lib/board-permissions'
import { cardRow, columnRow, saveCards, saveColumns, writeMessage } from '@/lib/board-writes'
import type {
  BoardRole,
  BoardVisibility,
  Card,
  Column,
  DirectoryUser,
  EffectiveBoardPermissions,
} from '@/types'

interface NavbarProps {
  boardId?: string
  /** Renders the board name and expiry only: no Create, terminal, share or board menu. */
  readOnly?: boolean
  /** True when the user is a viewer member (can inspect history/export, cannot mutate). */
  viewerOnly?: boolean
  boardName?: string
  expiresAt?: string | null
  ownerId?: string | null
  visibility?: BoardVisibility
  role?: BoardRole | null
  permissions?: EffectiveBoardPermissions
  onAccessUpdated?: (patch: {
    ownerId?: string | null
    visibility?: BoardVisibility
    role?: BoardRole | null
  }) => void
  onRenamed?: (name: string) => void
  onPasswordChanged?: (required: boolean) => void
  onLock?: () => void
  canLock?: boolean
  cards?: Card[]
  setBoardCards?: React.Dispatch<React.SetStateAction<Card[]>>
  setBacklogCards?: React.Dispatch<React.SetStateAction<Card[]>>
  backlogColumnId?: string | null
  columns?: Column[]
  setColumns?: React.Dispatch<React.SetStateAction<Column[]>>
  teamMembers?: DirectoryUser[]
  switcherRefreshKey?: number
  onReplyWithNote?: (draft: NoteDraft) => void
  onNotificationsCleared?: () => void
  onError?: (message: string) => void
}

type ModalKind =
  | 'create'
  | 'terminal'
  | 'rename'
  | 'duplicate'
  | 'password'
  | 'lifespan'
  | 'delete'
  | 'appearance'
  | 'history'
  | 'access'
  | null

export default function Navbar({
  boardId,
  readOnly,
  viewerOnly = false,
  boardName = '',
  expiresAt,
  ownerId = null,
  visibility = 'link',
  role = null,
  permissions,
  onAccessUpdated = () => {},
  onRenamed = () => {},
  onPasswordChanged = () => {},
  onLock = () => {},
  canLock = false,
  cards = [],
  setBoardCards,
  setBacklogCards,
  backlogColumnId,
  columns = [],
  setColumns,
  teamMembers = [],
  switcherRefreshKey = 0,
  onReplyWithNote,
  onNotificationsCleared,
  onError,
}: NavbarProps) {
  const { user } = useAuth()
  const { messages } = useI18n()
  const [openModal, setOpenModal] = useState<ModalKind>(null)
  const client = useMemo(createClient, [])
  const hoursLeft = useHoursLeft(expiresAt ?? null)
  const showsBoard = Boolean(boardId) || Boolean(readOnly)
  const canEdit = Boolean(boardId) && !readOnly && !viewerOnly
  const perms = useMemo(
    () => createBoardPermissionHelpers(permissions, role, user?.id ?? null, ownerId),
    [permissions, role, user?.id, ownerId]
  )
  const canManage = canEdit && perms.canManageBoard
  const canCreateAny = canEdit && (perms.canCreateCards || perms.canCreateColumns)
  const canManageShare = canEdit && perms.canManageShare
  const canReplyWithNote = canEdit && perms.canCreateNotes

  const cardTitles = useMemo(
    () =>
      [...cards].sort((a, b) => a.title.localeCompare(b.title)).map(({ title }) => ({ title })),
    [cards]
  )

  const cardsInColumn = (columnId: string) => cards.filter((card) => card.column_id === columnId)

  const applyToColumn = (columnId: string) =>
    columnId === backlogColumnId ? setBacklogCards : setBoardCards

  const handleCreateCard = async (columnId: string, cardData: CardEditorData) => {
    if (!boardId || !canEdit) return

    const created: Card = {
      title: cardData.title,
      description: cardData.description || null,
      color: cardData.color,
      due_date: cardData.due_date,
      ...(cardData.assignees !== undefined ? { assignees: cardData.assignees } : {}),
      ...(cardData.links !== undefined ? { links: cardData.links } : {}),
      ...(cardData.images !== undefined ? { images: cardData.images } : {}),
      id: crypto.randomUUID(),
      column_id: columnId,
      position: cardsInColumn(columnId).length,
      created_at: new Date().toISOString(),
    }

    const result = await saveCards(client, boardId, [cardRow(created)])
    if (result !== 'ok') {
      onError?.(writeMessage(result, 'Could not create that card.'))
      return
    }

    applyToColumn(columnId)?.((prev) => [...prev, created])
  }

  const handleCreateCards = async (columnId: string, titles: string[]) => {
    if (!boardId || !canEdit) return

    const fresh = titles.map(
      (title): Card => ({
        id: crypto.randomUUID(),
        column_id: columnId,
        title,
        description: null,
        color: null,
        due_date: null,
        position: 0,
        created_at: new Date().toISOString(),
      })
    )
    const merged = numbered([...cardsInColumn(columnId), ...fresh])

    const result = await saveCards(client, boardId, merged.map(cardRow))
    if (result !== 'ok') {
      const message = writeMessage(result, 'Could not add those cards.')
      onError?.(message)
      throw new Error(message)
    }

    applyToColumn(columnId)?.((prev) => [
      ...prev.filter((card) => card.column_id !== columnId),
      ...merged,
    ])
  }

  const handleCreateColumn = async (name: string) => {
    if (!boardId || !canEdit) return

    const created: Column = {
      id: crypto.randomUUID(),
      board_id: boardId,
      name,
      position: columns.filter((column) => column.position >= 0).length,
      created_at: new Date().toISOString(),
    }

    const result = await saveColumns(client, boardId, [columnRow(created)])
    if (result !== 'ok') {
      onError?.(writeMessage(result, 'Could not create that column.'))
      return
    }

    setColumns?.((prev) => [...prev, created])
  }

  const exportBoard = (download: (boardId: string) => Promise<void>) => {
    if (!boardId) return
    download(boardId).catch((error) => {
      console.error('Board export failed:', error)
      onError?.('Could not export this board.')
    })
  }

  const closeModal = () => setOpenModal(null)

  const handleClearBoardNotifications = () => {
    if (!boardId || !user) return
    void markBoardNotificationsRead(boardId)
      .then(() => {
        onNotificationsCleared?.()
      })
      .catch(() => {
        onError?.('Could not clear board notifications.')
      })
  }

  return (
    <>
      <header className="sticky top-0 z-40 flex min-h-12 flex-wrap items-center gap-2 border-b bg-surface px-3 py-2 sm:h-12 sm:flex-nowrap sm:py-0">
        <Link
          to="/"
          className="focus-ring shrink-0 rounded-control text-sm font-medium text-muted transition-colors duration-fast ease-out hover:text-fg"
        >
          <BrandLogo />
        </Link>

        {showsBoard && (
          <>
            <span aria-hidden className="text-subtle">
              /
            </span>
            {boardId && !readOnly ? (
              <BoardSwitcher
                currentBoardId={boardId}
                boardName={boardName}
                refreshKey={switcherRefreshKey}
                onNotificationsCleared={onNotificationsCleared}
                onError={onError}
              />
            ) : (
              <h1 className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">{boardName}</h1>
            )}

            <div className="flex w-full basis-full shrink-0 flex-wrap items-center justify-end gap-1 sm:w-auto sm:basis-auto sm:flex-nowrap">
              {viewerOnly && (
                <Badge variant="neutral" className="shrink-0">
                  <Eye aria-hidden className="size-3" />
                  {messages.navbar.readOnly}
                </Badge>
              )}
              {hoursLeft !== null && (
                <span
                  className={
                    hoursLeft <= EXPIRY_WARNING_HOURS ? 'inline-flex' : 'hidden md:inline-flex'
                  }
                >
                  <BoardExpirationTimer hoursLeft={hoursLeft} />
                </span>
              )}
              {boardId && !readOnly && (
                <>
                  <Button asChild variant="ghost" size="sm">
                    <Link to="/boards">
                      <LibraryBig />
                      {messages.navbar.library}
                    </Link>
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setOpenModal('history')}>
                    <History />
                    <span className="hidden lg:inline">{messages.navbar.history}</span>
                  </Button>
                  <NotificationsBell
                    boardId={boardId}
                    refreshKey={switcherRefreshKey}
                    canReplyWithNote={canReplyWithNote}
                    onReplyWithNote={onReplyWithNote}
                    onNotificationsCleared={onNotificationsCleared}
                    onError={onError}
                  />
                  <IconButton
                    label={messages.navbar.access}
                    size="sm"
                    icon={<Users />}
                    onClick={() => setOpenModal('access')}
                  />
                  {canManageShare && <ShareLink boardId={boardId} />}
                  {canEdit && (
                    <IconButton
                      label={messages.navbar.terminal}
                      size="sm"
                      icon={<TerminalIcon />}
                      onClick={() => setOpenModal('terminal')}
                    />
                  )}
                  {canCreateAny && (
                    <Button variant="primary" size="sm" onClick={() => setOpenModal('create')}>
                      <Plus />
                      {messages.navbar.create}
                    </Button>
                  )}
                  <BoardMenu
                    canEdit={canEdit}
                    canManage={canManage}
                    onAppearance={() => setOpenModal('appearance')}
                    onHistory={() => setOpenModal('history')}
                    onAccess={() => setOpenModal('access')}
                    onClearNotifications={user ? handleClearBoardNotifications : undefined}
                    onRename={() => setOpenModal('rename')}
                    onDuplicate={() => setOpenModal('duplicate')}
                    onSetPassword={() => setOpenModal('password')}
                    onLock={onLock}
                    canLock={canLock}
                    onLifespan={() => setOpenModal('lifespan')}
                    onExportJson={() => exportBoard(exportBoardAsJson)}
                    onExportCsv={() => exportBoard(exportBoardAsCsv)}
                    onDelete={() => setOpenModal('delete')}
                  />
                </>
              )}
              <LanguageToggle />
              <AccountMenu />
            </div>
          </>
        )}
        {!showsBoard && (
          <div className="ms-auto flex items-center gap-1">
            <LanguageToggle />
            <AccountMenu />
          </div>
        )}
      </header>

      {showsBoard && hoursLeft !== null && hoursLeft < 24 && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 border-b border-danger bg-danger-soft px-3 py-2"
        >
          <TriangleAlert aria-hidden className="size-4 shrink-0 text-danger" />
          <p className="min-w-0 flex-1 text-sm text-danger">{expiryWarningText(hoursLeft)}</p>
          <Button size="sm" onClick={() => exportBoard(exportBoardAsJson)}>
            {messages.board.exportJson}
          </Button>
        </div>
      )}

      <ThemePicker open={openModal === 'appearance'} onClose={closeModal} />

      {boardId && !readOnly && (
        <>
          <HistoryDrawer open={openModal === 'history'} onClose={closeModal} boardId={boardId} />

          <BoardAccessModal
            open={openModal === 'access'}
            onClose={closeModal}
            boardId={boardId}
            ownerId={ownerId}
            visibility={visibility}
            role={role}
            onUpdated={onAccessUpdated}
          />

          {canEdit && (
            <>
              <CreateModal
                isOpen={openModal === 'create'}
                onClose={closeModal}
                columns={columns}
                teamMembers={teamMembers}
                onCreateCard={handleCreateCard}
                onCreateColumn={handleCreateColumn}
                onCreateCards={handleCreateCards}
              />

              <TerminalInterface
                isOpen={openModal === 'terminal'}
                onClose={closeModal}
                onCommand={(command) =>
                  runBoardCommand(command, {
                    boardId,
                    columns,
                    cards,
                    backlogColumnId,
                    setBoardCards,
                    setBacklogCards,
                  })
                }
                availableCards={cardTitles}
                availableColumns={columns}
              />

              <RenameBoardModal
                open={openModal === 'rename'}
                onClose={closeModal}
                boardId={boardId}
                boardName={boardName}
                onRenamed={onRenamed}
              />

              <DuplicateBoardModal
                open={openModal === 'duplicate'}
                onClose={closeModal}
                boardId={boardId}
                boardName={boardName}
              />

              {canManage && (
                <>
                  <SetPasswordModal
                    open={openModal === 'password'}
                    onClose={closeModal}
                    boardId={boardId}
                    onPasswordChanged={onPasswordChanged}
                  />

                  <DeleteBoardModal
                    open={openModal === 'delete'}
                    onClose={closeModal}
                    boardId={boardId}
                  />
                </>
              )}
            </>
          )}

          <BoardLifespanModal
            open={openModal === 'lifespan'}
            onClose={closeModal}
            expiresAt={expiresAt}
          />
        </>
      )}
    </>
  )
}
