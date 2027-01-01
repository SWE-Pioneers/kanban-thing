import { Suspense, lazy, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  BellOff,
  CalendarClock,
  Copy,
  Download,
  Eye,
  History,
  LibraryBig,
  Lock,
  LogIn,
  LogOut,
  Menu,
  Palette,
  Pencil,
  Plus,
  Settings,
  ShieldCheck,
  Terminal as TerminalIcon,
  Trash2,
  TriangleAlert,
  UserCog,
  Users,
} from 'lucide-react'
import { Badge, Button, IconButton, Sheet } from '@/components/ui'
import { AccountMenu } from '@/components/account-menu'
import { BoardExpirationTimer } from '@/components/board-expiration-timer'
import { BoardSwitcher } from '@/components/board-switcher'
import { BrandLogo } from '@/components/brand-logo'
import type { CardEditorData } from '@/components/card-editor'
import { LanguageToggle } from '@/components/language-toggle'
import ShareLink from '@/components/share-link'
import { BoardMenu } from '@/components/navbar/board-menu'
import { NotificationsBell } from '@/components/navbar/notifications-bell'
import type { NoteDraft } from '@/components/notes-view'

const BoardAccessModal = lazy(() =>
  import('@/components/board-access-modal').then((m) => ({ default: m.BoardAccessModal }))
)
const CreateModal = lazy(() =>
  import('@/components/create-modal').then((m) => ({ default: m.CreateModal }))
)
const HistoryDrawer = lazy(() =>
  import('@/components/history-drawer').then((m) => ({ default: m.HistoryDrawer }))
)
const TerminalInterface = lazy(() =>
  import('@/components/terminal-interface').then((m) => ({ default: m.TerminalInterface }))
)
const BoardLifespanModal = lazy(() =>
  import('@/components/navbar/board-lifespan-modal').then((m) => ({
    default: m.BoardLifespanModal,
  }))
)
const DeleteBoardModal = lazy(() =>
  import('@/components/navbar/board-modals').then((m) => ({ default: m.DeleteBoardModal }))
)
const DuplicateBoardModal = lazy(() =>
  import('@/components/navbar/board-modals').then((m) => ({ default: m.DuplicateBoardModal }))
)
const RenameBoardModal = lazy(() =>
  import('@/components/navbar/board-modals').then((m) => ({ default: m.RenameBoardModal }))
)
const SetPasswordModal = lazy(() =>
  import('@/components/navbar/board-modals').then((m) => ({ default: m.SetPasswordModal }))
)
const ThemePicker = lazy(() =>
  import('@/components/theme-picker').then((m) => ({ default: m.ThemePicker }))
)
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
  const {
    user,
    logout,
    openAuthModal,
    openAdminOtpModal,
    openAdminSettingsModal,
    openProfileSettingsModal,
  } = useAuth()
  const { messages } = useI18n()
  const [openModal, setOpenModal] = useState<ModalKind>(null)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const client = useMemo(createClient, [])
  const hoursLeft = useHoursLeft(expiresAt ?? null)
  const showsBoard = Boolean(boardId) || Boolean(readOnly)
  const canEdit = Boolean(boardId) && !readOnly && !viewerOnly
  const isAdmin = user?.role === 'admin'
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

  const exportBoard = (format: 'json' | 'csv') => {
    if (!boardId) return
    import('@/components/navbar/board-export')
      .then(({ exportBoardAsCsv, exportBoardAsJson }) =>
        format === 'json' ? exportBoardAsJson(boardId) : exportBoardAsCsv(boardId)
      )
      .catch((error) => {
        console.error('Board export failed:', error)
        onError?.('Could not export this board.')
      })
  }

  const closeModal = () => setOpenModal(null)

  const openFromMobileMenu = (kind: Exclude<ModalKind, null>) => {
    setMobileMenuOpen(false)
    setOpenModal(kind)
  }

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

  const mobileRowClass =
    'min-h-[44px] w-full justify-start gap-2.5 px-3 text-sm font-normal text-fg'

  return (
    <>
      <header className="sticky top-0 z-40 flex h-14 flex-nowrap items-center gap-1.5 border-b bg-surface px-2.5 sm:h-12 sm:gap-2 sm:px-3">
        <Link
          to="/"
          aria-label={messages.common.brand}
          className="focus-ring inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-control text-sm font-medium text-muted transition-colors duration-fast ease-out hover:text-fg sm:min-h-0 sm:min-w-0 sm:justify-start"
        >
          <BrandLogo className={showsBoard ? '[&>span]:hidden sm:[&>span]:inline' : undefined} />
        </Link>

        {showsBoard && (
          <>
            <span aria-hidden className="hidden shrink-0 text-subtle sm:inline">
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
              <h1 dir="auto" className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">
                <bdi dir="auto">{boardName}</bdi>
              </h1>
            )}

            <div className="flex shrink-0 items-center gap-1">
              <div className="hidden items-center gap-1 md:flex">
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
                  </>
                )}
              </div>

              {boardId && !readOnly && (
                <NotificationsBell
                  boardId={boardId}
                  refreshKey={switcherRefreshKey}
                  canReplyWithNote={canReplyWithNote}
                  onReplyWithNote={onReplyWithNote}
                  onNotificationsCleared={onNotificationsCleared}
                  onError={onError}
                />
              )}

              {boardId && !readOnly && (
                <div className="hidden items-center gap-1 md:flex">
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
                </div>
              )}

              {boardId && !readOnly && canCreateAny && (
                <Button
                  variant="primary"
                  size="sm"
                  aria-label={messages.navbar.create}
                  onClick={() => setOpenModal('create')}
                  className="w-11 shrink-0 px-0 sm:w-auto sm:px-2.5"
                >
                  <Plus />
                  <span className="hidden sm:inline">{messages.navbar.create}</span>
                </Button>
              )}

              <div className="hidden items-center gap-1 md:flex">
                {boardId && !readOnly && (
                  <BoardMenu
                    canEdit={canEdit}
                    canManage={canManage}
                    onAppearance={() => setOpenModal('appearance')}
                    onHistory={() => setOpenModal('history')}
                    onAccess={() => setOpenModal('access')}
                    onAdminSettings={isAdmin ? openAdminSettingsModal : undefined}
                    onClearNotifications={user ? handleClearBoardNotifications : undefined}
                    onRename={() => setOpenModal('rename')}
                    onDuplicate={() => setOpenModal('duplicate')}
                    onSetPassword={() => setOpenModal('password')}
                    onLock={onLock}
                    canLock={canLock}
                    onLifespan={() => setOpenModal('lifespan')}
                    onExportJson={() => exportBoard('json')}
                    onExportCsv={() => exportBoard('csv')}
                    onDelete={() => setOpenModal('delete')}
                  />
                )}
                <LanguageToggle />
                <AccountMenu showAdminGear={!boardId || readOnly} />
              </div>

              <IconButton
                label={messages.navbar.moreMenu}
                size="sm"
                icon={<Menu />}
                aria-expanded={mobileMenuOpen}
                onClick={() => setMobileMenuOpen(true)}
                className="shrink-0 md:hidden"
              />
            </div>
          </>
        )}
        {!showsBoard && (
          <div className="ms-auto flex shrink-0 items-center gap-1">
            <LanguageToggle />
            <AccountMenu />
          </div>
        )}
      </header>

      {showsBoard && (
        <Sheet
          open={mobileMenuOpen}
          onClose={() => setMobileMenuOpen(false)}
          title={messages.navbar.moreMenu}
          className="max-w-[85vw]"
        >
          <div className="flex flex-col divide-y divide-subtle">
            {(viewerOnly || hoursLeft !== null) && (
              <div className="flex flex-wrap items-center gap-2 px-4 py-3">
                {viewerOnly && (
                  <Badge variant="neutral">
                    <Eye aria-hidden className="size-3" />
                    {messages.navbar.readOnly}
                  </Badge>
                )}
                {hoursLeft !== null && <BoardExpirationTimer hoursLeft={hoursLeft} />}
              </div>
            )}

            {boardId && !readOnly && (
              <>
                <div className="flex flex-col gap-0.5 p-2">
                  <Button asChild variant="ghost" className={mobileRowClass}>
                    <Link to="/boards" onClick={() => setMobileMenuOpen(false)}>
                      <LibraryBig />
                      {messages.navbar.library}
                    </Link>
                  </Button>
                  <Button
                    variant="ghost"
                    className={mobileRowClass}
                    onClick={() => openFromMobileMenu('history')}
                  >
                    <History />
                    {messages.views.historyTitle}
                  </Button>
                  <Button
                    variant="ghost"
                    className={mobileRowClass}
                    onClick={() => openFromMobileMenu('access')}
                  >
                    <Users />
                    {messages.navbar.access}
                  </Button>
                  {canManageShare && (
                    <div className="[&_button]:min-h-[44px] [&_button]:w-full [&_button]:justify-start [&_button]:gap-2.5 [&_button]:px-3 [&_button]:text-sm [&_button]:font-normal [&_button]:text-fg">
                      <ShareLink boardId={boardId} />
                    </div>
                  )}
                  {canEdit && (
                    <Button
                      variant="ghost"
                      className={mobileRowClass}
                      onClick={() => openFromMobileMenu('terminal')}
                    >
                      <TerminalIcon />
                      {messages.navbar.terminal}
                    </Button>
                  )}
                </div>

                <div className="flex flex-col gap-0.5 p-2">
                  <p className="px-3 py-1 text-2xs font-medium uppercase tracking-wide text-subtle">
                    {messages.navbar.boardOptions}
                  </p>
                  <Button
                    variant="ghost"
                    className={mobileRowClass}
                    onClick={() => openFromMobileMenu('appearance')}
                  >
                    <Palette />
                    {messages.board.appearance}
                  </Button>
                  {user && (
                    <Button
                      variant="ghost"
                      className={mobileRowClass}
                      onClick={() => {
                        setMobileMenuOpen(false)
                        handleClearBoardNotifications()
                      }}
                    >
                      <BellOff />
                      {messages.navbar.clearNotifications}
                    </Button>
                  )}
                  {canEdit && (
                    <>
                      <Button
                        variant="ghost"
                        className={mobileRowClass}
                        onClick={() => openFromMobileMenu('rename')}
                      >
                        <Pencil />
                        {messages.board.renameBoard}
                      </Button>
                      <Button
                        variant="ghost"
                        className={mobileRowClass}
                        onClick={() => openFromMobileMenu('duplicate')}
                      >
                        <Copy />
                        {messages.board.duplicateBoard}
                      </Button>
                      {canManage && (
                        <Button
                          variant="ghost"
                          className={mobileRowClass}
                          onClick={() => openFromMobileMenu('password')}
                        >
                          <Lock />
                          {messages.board.boardPassword}
                        </Button>
                      )}
                    </>
                  )}
                  {canLock && (
                    <Button
                      variant="ghost"
                      className={mobileRowClass}
                      onClick={() => {
                        setMobileMenuOpen(false)
                        onLock()
                      }}
                    >
                      <Lock />
                      {messages.board.lockBoard}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    className={mobileRowClass}
                    onClick={() => openFromMobileMenu('lifespan')}
                  >
                    <CalendarClock />
                    {messages.board.boardLifespan}
                  </Button>
                  <Button
                    variant="ghost"
                    className={mobileRowClass}
                    onClick={() => {
                      setMobileMenuOpen(false)
                      exportBoard('json')
                    }}
                  >
                    <Download />
                    {messages.board.exportJson}
                  </Button>
                  <Button
                    variant="ghost"
                    className={mobileRowClass}
                    onClick={() => {
                      setMobileMenuOpen(false)
                      exportBoard('csv')
                    }}
                  >
                    <Download />
                    {messages.board.exportCsv}
                  </Button>
                  {canManage && (
                    <Button
                      variant="ghost"
                      className="min-h-[44px] w-full justify-start gap-2.5 px-3 text-sm font-normal text-danger hover:bg-danger-soft hover:text-danger"
                      onClick={() => openFromMobileMenu('delete')}
                    >
                      <Trash2 />
                      {messages.board.deleteBoard}
                    </Button>
                  )}
                </div>
              </>
            )}

            <div className="flex flex-col gap-0.5 p-2">
              <LanguageToggle className={mobileRowClass} />
              {user ? (
                <>
                  <div className="px-3 py-2">
                    <p className="text-2xs text-subtle">{messages.auth.signedInAs}</p>
                    <p dir="auto" className="truncate text-sm font-medium text-fg">
                      <bdi dir="auto">{user.name}</bdi>
                    </p>
                    <p dir="ltr" className="truncate text-2xs text-subtle">
                      {user.email}
                    </p>
                  </div>
                  {isAdmin && (
                    <>
                      <Button
                        variant="ghost"
                        className={mobileRowClass}
                        onClick={() => {
                          setMobileMenuOpen(false)
                          openAdminSettingsModal()
                        }}
                      >
                        <Settings />
                        {messages.adminSettings.title}
                      </Button>
                      <Button
                        variant="ghost"
                        className={mobileRowClass}
                        onClick={() => {
                          setMobileMenuOpen(false)
                          openAdminOtpModal()
                        }}
                      >
                        <ShieldCheck />
                        {messages.auth.adminOtps}
                      </Button>
                    </>
                  )}
                  <Button
                    variant="ghost"
                    className={mobileRowClass}
                    onClick={() => {
                      setMobileMenuOpen(false)
                      openProfileSettingsModal()
                    }}
                  >
                    <UserCog />
                    {messages.profileSettings.title}
                  </Button>
                  <Button
                    variant="ghost"
                    className="min-h-[44px] w-full justify-start gap-2.5 px-3 text-sm font-normal text-danger hover:bg-danger-soft hover:text-danger"
                    onClick={() => {
                      setMobileMenuOpen(false)
                      void logout()
                    }}
                  >
                    <LogOut />
                    {messages.auth.signOut}
                  </Button>
                </>
              ) : (
                <Button
                  variant="ghost"
                  className={mobileRowClass}
                  onClick={() => {
                    setMobileMenuOpen(false)
                    openAuthModal('login')
                  }}
                >
                  <LogIn />
                  {messages.auth.signIn}
                </Button>
              )}
            </div>
          </div>
        </Sheet>
      )}

      {showsBoard && hoursLeft !== null && hoursLeft < 24 && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 border-b border-danger bg-danger-soft px-3 py-2"
        >
          <TriangleAlert aria-hidden className="size-4 shrink-0 text-danger" />
          <p className="min-w-0 flex-1 text-sm text-danger">{expiryWarningText(hoursLeft)}</p>
          <Button size="sm" onClick={() => exportBoard('json')}>
            {messages.board.exportJson}
          </Button>
        </div>
      )}

      <Suspense fallback={null}>
        {openModal === 'appearance' && <ThemePicker open onClose={closeModal} />}

        {boardId && !readOnly && (
          <>
            {openModal === 'history' && (
              <HistoryDrawer open onClose={closeModal} boardId={boardId} />
            )}

            {openModal === 'access' && (
              <BoardAccessModal
                open
                onClose={closeModal}
                boardId={boardId}
                ownerId={ownerId}
                visibility={visibility}
                role={role}
                onUpdated={onAccessUpdated}
              />
            )}

            {canEdit && (
              <>
                {openModal === 'create' && (
                  <CreateModal
                    isOpen
                    onClose={closeModal}
                    columns={columns}
                    teamMembers={teamMembers}
                    onCreateCard={handleCreateCard}
                    onCreateColumn={handleCreateColumn}
                    onCreateCards={handleCreateCards}
                  />
                )}

                {openModal === 'terminal' && (
                  <TerminalInterface
                    isOpen
                    onClose={closeModal}
                    onCommand={async (command) => {
                      const { runBoardCommand } = await import('@/components/navbar/board-commands')
                      return runBoardCommand(command, {
                        boardId,
                        columns,
                        cards,
                        backlogColumnId,
                        setBoardCards,
                        setBacklogCards,
                      })
                    }}
                    availableCards={cardTitles}
                    availableColumns={columns}
                  />
                )}

                {openModal === 'rename' && (
                  <RenameBoardModal
                    open
                    onClose={closeModal}
                    boardId={boardId}
                    boardName={boardName}
                    onRenamed={onRenamed}
                  />
                )}

                {openModal === 'duplicate' && (
                  <DuplicateBoardModal
                    open
                    onClose={closeModal}
                    boardId={boardId}
                    boardName={boardName}
                  />
                )}

                {canManage && (
                  <>
                    {openModal === 'password' && (
                      <SetPasswordModal
                        open
                        onClose={closeModal}
                        boardId={boardId}
                        onPasswordChanged={onPasswordChanged}
                      />
                    )}

                    {openModal === 'delete' && (
                      <DeleteBoardModal open onClose={closeModal} boardId={boardId} />
                    )}
                  </>
                )}
              </>
            )}

            {openModal === 'lifespan' && (
              <BoardLifespanModal open onClose={closeModal} expiresAt={expiresAt} />
            )}
          </>
        )}
      </Suspense>
    </>
  )
}
