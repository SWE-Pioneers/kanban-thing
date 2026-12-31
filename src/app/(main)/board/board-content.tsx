import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { arrayMove } from '@dnd-kit/sortable'
import { Lock, LogIn, Plus, X } from 'lucide-react'
import {
  Backlog,
  KanbanBoard,
  Navbar,
  ViewSwitcher,
} from '@/components'
import BoardBrief from '@/components/board-brief'
import CardFilters from '@/components/board/card-filters'
import type { CardEditorData } from '@/components/card-editor'
import type { NoteDraft } from '@/components/notes-view'
import type { BoardView } from '@/components/view-switcher'
import { CardPreview } from '@/components/sortable-card'
import { HorizontalScrollArea } from '@/components/horizontal-scroll-area'
import { PasswordProtection } from '@/components/password-protection'

const loadCardDetail = () => import('@/components/card-detail')
const loadCardEditor = () => import('@/components/card-editor')
const loadColumnEditor = () => import('@/components/column-editor')

const CardDetail = lazy(loadCardDetail)
const CardEditor = lazy(loadCardEditor)
const ColumnEditor = lazy(loadColumnEditor)
const CalendarView = lazy(() => import('@/components/calendar-view'))
const TimelineView = lazy(() => import('@/components/timeline-view'))
const PulseView = lazy(() => import('@/components/pulse-view'))
const NotesView = lazy(() => import('@/components/notes-view'))
const ReadOnlyBoard = lazy(() => import('@/components/read-only-board'))

let prefetchedBoardModals = false
import { Button, IconButton, Input, Modal, ModalFooter, Skeleton } from '@/components/ui'
import {
  boardScreenReaderInstructions,
  createBoardAnnouncements,
  deletedCardAnnouncement,
  focusTargetForDeletedCard,
  restoreFocusAfterDeletion,
  type DeletionFocusTarget,
} from '@/components/board/accessibility'
import {
  boardKeyboardCoordinates,
  boardCollisionDetection,
  cardsIn,
  columnOf,
  dropIndex,
  moveCard,
  numbered,
  touchedColumns,
} from '@/components/board/dnd'
import { useAuth } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import {
  createBoardTag,
  createClient,
  deleteBoardTag,
  fetchBoardDirectory,
  type ApiClient,
} from '@/lib/api-client'
import { BACKLOG_NAME, splitBacklog } from '@/lib/backlog'
import {
  DEFAULT_CARD_FILTERS,
  filterCards,
  hasCardFilters,
  type CardFilters as CardFiltersState,
} from '@/lib/card-filters'
import { boardRoute } from '@/lib/board-route'
import { rememberBoard } from '@/lib/board-library'
import { DEFAULT_LIFESPAN_DAYS } from '@/lib/board-lifespan'
import {
  boardPassword,
  cardRow,
  columnRow,
  createBoard,
  readBoard,
  saveCards,
  saveColumns,
  writeMessage,
  type WriteResult,
} from '@/lib/board-writes'
import { useBoardAuth } from '@/hooks/use-board-auth'
import { useBoardRealtime } from '@/hooks/use-board-realtime'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { createBoardPermissionHelpers } from '@/lib/board-permissions'
import {
  clearClientCache,
  dedupeFetch,
  getCached,
  invalidateCache,
  setCached,
} from '@/lib/client-cache'
import type {
  BoardRole,
  BoardTag,
  BoardVisibility,
  Card,
  Column,
  DirectoryUser,
  EffectiveBoardPermissions,
} from '@/types'

const fetchBoard = async (client: ApiClient, boardId: string) => {
  const payload = await readBoard(client, boardId)
  if (payload.status !== 'ok') return payload.status

  const { backlog, columns } = splitBacklog(payload.columns)
  return {
    board: payload.board,
    backlog,
    columns,
    cards: payload.cards,
    tags: payload.tags ?? [],
    permissions: payload.permissions,
  }
}

type LoadedBoardSnapshot = Exclude<Awaited<ReturnType<typeof fetchBoard>>, string>

const DIRECTORY_CACHE_TTL_MS = 60_000

function BoardSkeleton() {
  return (
    <div className="flex flex-1 gap-3 px-3 pb-3">
      {[0, 1, 2].map((column) => (
        <div
          key={column}
          className="w-column shrink-0 rounded-panel border border-subtle bg-surface p-2"
        >
          <Skeleton className="mb-2 h-5 w-24" />
          <div className="flex flex-col gap-2">
            {[0, 1, 2, 3].map((card) => (
              <Skeleton key={card} className="h-12 w-full rounded-card" />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function ErrorBanner({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-center gap-2 rounded-panel border border-danger bg-danger-soft px-3 py-2 text-sm text-danger"
    >
      <span className="min-w-0 flex-1">{message}</span>
      <IconButton label="Dismiss error" size="sm" icon={<X />} onClick={onDismiss} />
    </div>
  )
}

export default function BoardContent() {
  const [searchParams] = useSearchParams()
  const route = boardRoute(searchParams)

  if (route.kind === 'read-only') {
    return (
      <Suspense fallback={<BoardSkeleton />}>
        <ReadOnlyBoard viewToken={route.viewToken} />
      </Suspense>
    )
  }

  return <EditableBoard />
}

function EditableBoard() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const boardId = searchParams.get('id')
  const client = useMemo(() => createClient(), [])
  const { user, openAuthModal, logout } = useAuth()
  const { messages, format, isRtl } = useI18n()
  const {
    isAuthenticated,
    isLoading: isAuthLoading,
    checkFailed,
    requiresPassword,
    unlock,
    lock,
    setPasswordRequired,
  } = useBoardAuth(boardId, user?.id ?? null)

  const initialBoardCacheKey = boardId ? `board:${boardId}:${user?.id ?? 'anon'}` : null
  const initialDirectoryCacheKey = boardId ? `directory:${boardId}` : null
  const initialSnapshot =
    isAuthenticated && initialBoardCacheKey
      ? (getCached<LoadedBoardSnapshot>(initialBoardCacheKey)?.data ?? null)
      : null
  const initialDirectory =
    isAuthenticated && initialDirectoryCacheKey
      ? (getCached<DirectoryUser[]>(initialDirectoryCacheKey, DIRECTORY_CACHE_TTL_MS)?.data ?? [])
      : []

  const [currentView, setCurrentView] = useState<BoardView>('kanban')
  const [columns, setColumns] = useState<Column[]>(() => initialSnapshot?.columns ?? [])
  const [cards, setCards] = useState<Card[]>(() => initialSnapshot?.cards ?? [])
  const [boardTags, setBoardTags] = useState<BoardTag[]>(() => initialSnapshot?.tags ?? [])
  const [teamMembers, setTeamMembers] = useState<DirectoryUser[]>(() => initialDirectory)
  const [switcherRefreshKey, setSwitcherRefreshKey] = useState(0)
  const [pendingNoteDraft, setPendingNoteDraft] = useState<NoteDraft | null>(null)
  const [realtimeVersion, setRealtimeVersion] = useState(0)
  const [backlogColumn, setBacklogColumn] = useState<Column | null>(
    () => initialSnapshot?.backlog ?? null
  )
  const [boardName, setBoardName] = useState(() => initialSnapshot?.board.name ?? '')
  const [expiresAt, setExpiresAt] = useState<string | null | undefined>(
    () => initialSnapshot?.board.expires_at ?? undefined
  )
  const [ownerId, setOwnerId] = useState<string | null>(
    () => initialSnapshot?.board.owner_id ?? null
  )
  const [visibility, setVisibility] = useState<BoardVisibility>(
    () => initialSnapshot?.board.visibility ?? 'link'
  )
  const [role, setRole] = useState<BoardRole | null>(() => initialSnapshot?.board.role ?? null)
  const [permissions, setPermissions] = useState<EffectiveBoardPermissions | undefined>(
    () => initialSnapshot?.permissions
  )
  const [isLoading, setIsLoading] = useState(() => initialSnapshot === null)
  const [boardNotFound, setBoardNotFound] = useState(false)
  const [boardForbidden, setBoardForbidden] = useState(false)
  const [newBoardName, setNewBoardName] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [cardFilters, setCardFilters] = useState<CardFiltersState>(DEFAULT_CARD_FILTERS)

  const [activeCardId, setActiveCardId] = useState<string | null>(null)
  const [detailCardId, setDetailCardId] = useState<string | null>(null)
  const [cardEditor, setCardEditor] = useState<{ columnId: string; card?: Card } | null>(null)
  const [deletingCard, setDeletingCard] = useState<Card | null>(null)
  const [columnEditor, setColumnEditor] = useState<{ column?: Column } | null>(null)
  const [deletingColumn, setDeletingColumn] = useState<Column | null>(null)
  const [liveMessage, setLiveMessage] = useState('')
  const [dndContextKey, setDndContextKey] = useState(0)

  const dragOrigin = useRef<{ cards: Card[]; columnId: string } | null>(null)
  const activeCardIdRef = useRef<string | null>(null)
  const pendingRefreshRef = useRef(false)
  const writeQueue = useRef<Promise<void>>(Promise.resolve())
  const pendingFocusAfterDelete = useRef<DeletionFocusTarget | null>(null)

  const isViewer = role === 'viewer'
  const perms = useMemo(
    () => createBoardPermissionHelpers(permissions, role, user?.id ?? null, ownerId),
    [permissions, role, user?.id, ownerId]
  )

  useDocumentTitle(
    boardName
      ? `${boardName} | ${messages.common.brand}`
      : `${messages.views.board} | ${messages.common.brand}`
  )

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: (event, args) => boardKeyboardCoordinates(event, args, isRtl),
    })
  )

  const allColumns = useMemo(
    () => (backlogColumn ? [backlogColumn, ...columns] : columns),
    [backlogColumn, columns]
  )

  const columnIds = useMemo(() => allColumns.map((column) => column.id), [allColumns])

  const moveTargets = useMemo(
    () => allColumns.map((column) => ({ id: column.id, name: column.name })),
    [allColumns]
  )

  const dndAnnouncements = useMemo(
    () => createBoardAnnouncements({ cards, columns: allColumns }),
    [allColumns, cards]
  )
  const filteredCards = useMemo(() => filterCards(cards, cardFilters), [cards, cardFilters])
  const cardColors = useMemo(
    () => Array.from(new Set(cards.flatMap((card) => (card.color ? [card.color] : [])))),
    [cards]
  )
  const hasActiveCardFilters = hasCardFilters(cardFilters)

  const nameOfColumn = (columnId: string) =>
    allColumns.find((column) => column.id === columnId)?.name ?? messages.common.unknown

  const boardCacheKey = boardId ? `board:${boardId}:${user?.id ?? 'anon'}` : null
  const directoryCacheKey = boardId ? `directory:${boardId}` : null

  const invalidateBoardCache = useCallback(() => {
    if (boardId) {
      invalidateCache(`board:${boardId}:`)
    }
  }, [boardId])

  const applyBoardSnapshot = useCallback((board: LoadedBoardSnapshot) => {
    setBoardName(board.board.name)
    setExpiresAt(board.board.expires_at ?? null)
    setOwnerId(board.board.owner_id ?? null)
    setVisibility(board.board.visibility ?? 'link')
    setRole(board.board.role ?? null)
    setPermissions(board.permissions)
    setBacklogColumn(board.backlog)
    setColumns(board.columns)
    setCards(board.cards)
    setBoardTags(board.tags)
  }, [])

  const handleWriteResult = (result: WriteResult, message: string) => {
    if (result === 'not_found') return setBoardNotFound(true)
    setErrorMessage(writeMessage(result, message))
    if (result === 'wrong_password') lock()
  }

  const refreshBoard = useCallback(async () => {
    if (!boardId || !isAuthenticated || !boardCacheKey || !directoryCacheKey) return

    const board = await fetchBoard(client, boardId).catch((error) => {
      console.error('Board refresh failed:', error)
      return null
    })
    if (board === null) return

    if (typeof board === 'string') {
      invalidateBoardCache()
      if (board === 'not_found') setBoardNotFound(true)
      else if (board === 'forbidden') setBoardForbidden(true)
      else lock()
      return
    }

    setCached(boardCacheKey, board)
    applyBoardSnapshot(board)

    void dedupeFetch(
      directoryCacheKey,
      async () => (await fetchBoardDirectory(boardId, boardPassword(boardId))).users,
      { ttlMs: DIRECTORY_CACHE_TTL_MS, force: true }
    )
      .then((users) => {
        setTeamMembers(users)
      })
      .catch(() => {
        // Keep existing team members on transient directory failure
      })
  }, [applyBoardSnapshot, boardCacheKey, boardId, client, directoryCacheKey, invalidateBoardCache, isAuthenticated, lock])

  const handleBoardUpdated = useCallback(() => {
    invalidateBoardCache()
    setRealtimeVersion((version) => version + 1)
    if (activeCardIdRef.current !== null) {
      pendingRefreshRef.current = true
      return
    }
    void refreshBoard()
  }, [invalidateBoardCache, refreshBoard])

  useBoardRealtime({
    boardId,
    enabled: Boolean(boardId && isAuthenticated && !boardNotFound && !boardForbidden),
    onBoardUpdated: handleBoardUpdated,
  })

  useEffect(() => {
    if (!boardId || !isAuthenticated || !boardCacheKey || !directoryCacheKey) return
    let cancelled = false

    const cachedBoard = getCached<LoadedBoardSnapshot>(boardCacheKey)
    const cachedDirectory = getCached<DirectoryUser[]>(directoryCacheKey, DIRECTORY_CACHE_TTL_MS)

    setBoardNotFound(false)
    setBoardForbidden(false)

    if (cachedBoard) {
      applyBoardSnapshot(cachedBoard.data)
      setIsLoading(false)
    } else {
      setIsLoading(true)
    }

    if (cachedDirectory) {
      setTeamMembers(cachedDirectory.data)
    }

    const loadBoard = async () => {
      const board = await fetchBoard(client, boardId).catch((error) => {
        console.error('Board load failed:', error)
        return null
      })
      if (cancelled) return

      if (board === null) {
        if (!cachedBoard) {
          setErrorMessage('Could not load this board.')
          setIsLoading(false)
        }
        return
      }

      if (typeof board === 'string') {
        invalidateBoardCache()
        invalidateCache(directoryCacheKey)
        if (board === 'not_found') setBoardNotFound(true)
        else if (board === 'forbidden') setBoardForbidden(true)
        else lock()
        setIsLoading(false)
        return
      }

      setCached(boardCacheKey, board)
      applyBoardSnapshot(board)
      setIsLoading(false)

      rememberBoard({
        id: boardId,
        name: board.board.name,
        expiresAt: board.board.expires_at ?? null,
        columns: board.backlog ? [board.backlog, ...board.columns] : board.columns,
        cards: board.cards,
      })

      if (!cachedDirectory?.fresh) {
        void dedupeFetch(
          directoryCacheKey,
          async () => (await fetchBoardDirectory(boardId, boardPassword(boardId))).users,
          { ttlMs: DIRECTORY_CACHE_TTL_MS }
        )
          .then((users) => {
            if (!cancelled) setTeamMembers(users)
          })
          .catch(() => {
            if (!cancelled && !cachedDirectory) setTeamMembers([])
          })
      }

      if (board.backlog || board.board.role === 'viewer') return

      const repaired: Column = {
        id: crypto.randomUUID(),
        board_id: boardId,
        name: BACKLOG_NAME,
        position: -1,
        created_at: new Date().toISOString(),
      }
      const result = await saveColumns(client, boardId, [columnRow(repaired)])
      if (!cancelled && result === 'ok') {
        setBacklogColumn(repaired)
        invalidateBoardCache()
      }
    }

    loadBoard()
    return () => {
      cancelled = true
    }
  }, [applyBoardSnapshot, boardCacheKey, boardId, client, directoryCacheKey, invalidateBoardCache, isAuthenticated, lock, user?.id])

  useEffect(() => {
    if (isLoading || !boardId || !isAuthenticated || prefetchedBoardModals) return

    const prefetch = () => {
      prefetchedBoardModals = true
      void loadCardDetail()
      void loadCardEditor()
    }

    if (typeof window !== 'undefined') {
      const idleWindow = window as Window & {
        requestIdleCallback?: (cb: IdleRequestCallback, opts?: IdleRequestOptions) => number
        cancelIdleCallback?: (handle: number) => void
      }
      if (typeof idleWindow.requestIdleCallback === 'function') {
        const handle = idleWindow.requestIdleCallback(prefetch, { timeout: 2500 })
        return () => idleWindow.cancelIdleCallback?.(handle)
      }
    }

    const timer = globalThis.setTimeout(prefetch, 1200)
    return () => globalThis.clearTimeout(timer)
  }, [boardId, isAuthenticated, isLoading])

  useEffect(() => {
    const target = pendingFocusAfterDelete.current
    if (!target) return
    if (restoreFocusAfterDeletion(target)) {
      pendingFocusAfterDelete.current = null
    }
  }, [cards])

  const enqueueWrite = (work: () => Promise<void>) => {
    const next = writeQueue.current.then(work).catch((error) => {
      console.error('Board write failed:', error)
      setErrorMessage('Could not save that change.')
    })
    writeQueue.current = next
    return next
  }

  const persistCards = (next: Card[], previous: Card[]) =>
    enqueueWrite(async () => {
      if (!boardId || isViewer) return
      const rows = touchedColumns(next, previous).flatMap((columnId) =>
        cardsIn(next, columnId).map(cardRow)
      )
      if (rows.length === 0) return

      const result = await saveCards(client, boardId, rows)
      if (result !== 'ok') {
        setCards(previous)
        handleWriteResult(result, 'Could not save that change.')
      } else {
        invalidateBoardCache()
      }
    })

  const handleDragStart = ({ active }: DragStartEvent) => {
    if (isViewer || active.data.current?.type !== 'card') return

    const card = cards.find((item) => item.id === active.id)
    if (!card) return

    activeCardIdRef.current = card.id
    setActiveCardId(card.id)
    dragOrigin.current = { cards, columnId: card.column_id }
  }

  const handleDragOver = ({ active, over, activatorEvent }: DragOverEvent) => {
    if (isViewer || !over || active.data.current?.type !== 'card') return

    setCards((current) => {
      const from = columnOf(current, String(active.id), columnIds)
      const to = columnOf(current, String(over.id), columnIds)
      // Same-column gaps are opened by the sortable strategy; re-splicing here would loop forever.
      if (!from || !to || from === to) return current
      return moveCard(
        current,
        String(active.id),
        to,
        dropIndex(current, to, active, over, activatorEvent)
      )
    })
  }

  const flushPendingRefresh = () => {
    if (pendingRefreshRef.current) {
      pendingRefreshRef.current = false
      void refreshBoard()
    }
  }

  const handleDragCancel = () => {
    activeCardIdRef.current = null
    setActiveCardId(null)
    if (dragOrigin.current) setCards(dragOrigin.current.cards)
    dragOrigin.current = null
    flushPendingRefresh()
  }

  const handleDragEnd = async ({ active, over, activatorEvent }: DragEndEvent) => {
    const origin = dragOrigin.current
    dragOrigin.current = null
    activeCardIdRef.current = null
    setActiveCardId(null)

    if (isViewer) {
      flushPendingRefresh()
      return
    }

    if (!over) {
      if (origin) setCards(origin.cards)
      flushPendingRefresh()
      return
    }

    if (active.data.current?.type === 'column') {
      await reorderColumns(String(active.id), String(over.id))
      flushPendingRefresh()
      return
    }

    if (!origin) {
      flushPendingRefresh()
      return
    }

    const toColumnId = columnOf(cards, String(over.id), columnIds)
    if (!toColumnId) {
      setCards(origin.cards)
      flushPendingRefresh()
      return
    }

    const next = moveCard(
      cards,
      String(active.id),
      toColumnId,
      dropIndex(cards, toColumnId, active, over, activatorEvent)
    )
    setCards(next)
    await persistCards(next, origin.cards)
    flushPendingRefresh()
  }

  const reorderColumns = async (activeId: string, overId: string) => {
    if (!boardId || isViewer) return

    const fromIndex = columns.findIndex((column) => column.id === activeId)
    const toIndex = columns.findIndex(
      (column) => column.id === columnOf(cards, overId, columnIds)
    )
    if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) return

    const previous = columns
    const next = arrayMove(columns, fromIndex, toIndex).map((column, position) => ({
      ...column,
      position,
    }))
    setColumns(next)

    const result = await saveColumns(client, boardId, next.map(columnRow))
    if (result !== 'ok') {
      setColumns(previous)
      handleWriteResult(result, 'Could not save the column order.')
    } else {
      invalidateBoardCache()
    }
  }

  const moveCardToColumn = async (card: Card, toColumnId: string) => {
    if (isViewer) return
    const previous = cards
    const next = moveCard(previous, card.id, toColumnId, cardsIn(previous, toColumnId).length)
    setCards(next)
    await persistCards(next, previous)
  }

  const updateCardFields = async (cardId: string, fields: Partial<Card>) => {
    if (!boardId || isViewer) return

    const previous = cards
    const next = previous.map((card) => (card.id === cardId ? { ...card, ...fields } : card))
    const updated = next.find((card) => card.id === cardId)
    if (!updated) return
    setCards(next)

    await enqueueWrite(async () => {
      const result = await saveCards(client, boardId, [cardRow(updated)])
      if (result !== 'ok') {
        setCards(previous)
        handleWriteResult(result, 'Could not update that card.')
      } else {
        invalidateBoardCache()
      }
    })
  }

  const handleCreateBoardTag = async (input: { name: string; color: string | null }) => {
    if (!boardId || isViewer) return null
    const res = await createBoardTag(boardId, input, boardPassword(boardId))
    setBoardTags((current) => {
      if (current.some((tag) => tag.id === res.tag.id)) return current
      return [...current, res.tag].sort((a, b) => a.name.localeCompare(b.name))
    })
    invalidateBoardCache()
    return res.tag
  }

  const handleDeleteBoardTag = async (tagId: string) => {
    if (!boardId || isViewer) return
    const previousTags = boardTags
    setBoardTags((current) => current.filter((tag) => tag.id !== tagId))
    setCards((current) =>
      current.map((card) =>
        card.tag_ids?.includes(tagId)
          ? { ...card, tag_ids: card.tag_ids.filter((id) => id !== tagId) }
          : card
      )
    )
    try {
      await deleteBoardTag(boardId, tagId, boardPassword(boardId))
      invalidateBoardCache()
    } catch (error) {
      setBoardTags(previousTags)
      setErrorMessage(error instanceof Error ? error.message : 'Could not delete label.')
    }
  }

  const saveCard = async (data: CardEditorData) => {
    const editor = cardEditor
    if (!editor || !boardId || isViewer) return

    const fields = {
      title: data.title,
      description: data.description || null,
      color: data.color,
      due_date: data.due_date,
      ...(data.assignees !== undefined ? { assignees: data.assignees } : {}),
      ...(data.links !== undefined ? { links: data.links } : {}),
      ...(data.images !== undefined ? { images: data.images } : {}),
      ...(data.tag_ids !== undefined ? { tag_ids: data.tag_ids } : {}),
    }

    if (editor.card) {
      const cardId = editor.card.id
      const previousColumnId = editor.card.column_id
      const targetColumnId =
        data.column_id &&
        data.column_id !== previousColumnId &&
        perms.canMoveCard(editor.card)
          ? data.column_id
          : null
      setCardEditor(null)
      if (targetColumnId) {
        const previous = cards
        const withFields = previous.map((c) => (c.id === cardId ? { ...c, ...fields } : c))
        const next = moveCard(
          withFields,
          cardId,
          targetColumnId,
          cardsIn(withFields, targetColumnId).length
        )
        setCards(next)
        await persistCards(next, previous)
      } else {
        await updateCardFields(cardId, fields)
      }
      return
    }

    setCardEditor(null)

    const targetColumnId = data.column_id || editor.columnId
    const created: Card = {
      ...fields,
      id: crypto.randomUUID(),
      column_id: targetColumnId,
      position: cardsIn(cards, targetColumnId).length,
      created_at: new Date().toISOString(),
    }
    setCards((current) => [...current, created])

    const result = await saveCards(client, boardId, [cardRow(created)])
    if (result !== 'ok') {
      setCards((current) => current.filter((card) => card.id !== created.id))
      handleWriteResult(result, 'Could not create that card.')
    } else {
      invalidateBoardCache()
    }
  }

  const saveCardDescription = (card: Card, description: string) =>
    updateCardFields(card.id, { description })

  const deleteCard = async (card: Card) => {
    setDeletingCard(null)
    if (!boardId || isViewer) return

    const previous = cards
    pendingFocusAfterDelete.current = focusTargetForDeletedCard(previous, card)
    setDndContextKey((key) => key + 1)
    const remaining = previous.filter((item) => item.id !== card.id)
    const renumbered = numbered(cardsIn(remaining, card.column_id))
    const next = [...remaining.filter((item) => item.column_id !== card.column_id), ...renumbered]
    setCards(next)

    await enqueueWrite(async () => {
      const result = await saveCards(client, boardId, renumbered.map(cardRow), [card.id])
      if (result !== 'ok') {
        setCards(previous)
        setLiveMessage(`Could not delete card ${card.title}.`)
        handleWriteResult(result, 'Could not delete that card.')
        return
      }

      invalidateBoardCache()
      setLiveMessage(deletedCardAnnouncement(card.title))
    })
  }

  const saveColumn = async (name: string) => {
    const editor = columnEditor
    if (!editor || !boardId || isViewer) return
    setColumnEditor(null)

    if (editor.column) {
      const previous = columns
      const renamed = { ...editor.column, name }
      setColumns(previous.map((column) => (column.id === renamed.id ? renamed : column)))

      const result = await saveColumns(client, boardId, [columnRow(renamed)])
      if (result !== 'ok') {
        setColumns(previous)
        handleWriteResult(result, 'Could not rename that column.')
      } else {
        invalidateBoardCache()
      }
      return
    }

    const created: Column = {
      id: crypto.randomUUID(),
      board_id: boardId,
      name,
      position: columns.length,
      created_at: new Date().toISOString(),
    }
    setColumns((current) => [...current, created])

    const result = await saveColumns(client, boardId, [columnRow(created)])
    if (result !== 'ok') {
      setColumns((current) => current.filter((column) => column.id !== created.id))
      handleWriteResult(result, 'Could not create that column.')
    } else {
      invalidateBoardCache()
    }
  }

  const deleteColumn = async (column: Column) => {
    setDeletingColumn(null)
    if (!boardId || isViewer) return

    const previousColumns = columns
    const previousCards = cards
    const nextColumns = previousColumns
      .filter((item) => item.id !== column.id)
      .map((item, position) => ({ ...item, position }))
    setColumns(nextColumns)
    setCards(previousCards.filter((card) => card.column_id !== column.id))

    const result = await saveColumns(client, boardId, nextColumns.map(columnRow), [column.id])
    if (result !== 'ok') {
      setColumns(previousColumns)
      setCards(previousCards)
      handleWriteResult(result, 'Could not delete that column.')
    } else {
      invalidateBoardCache()
    }
  }

  const handleCreateBoard = async (e: React.FormEvent) => {
    e.preventDefault()

    try {
      const newBoardId = await createBoard(client, newBoardName, '', [], DEFAULT_LIFESPAN_DAYS)
      navigate(`/board?id=${newBoardId}`)
    } catch (error) {
      console.error('Error creating board:', error)
      setErrorMessage(messages.writes.creationFailed)
    }
  }

  if (isAuthLoading) {
    return (
      <div className="flex h-full flex-col overflow-hidden bg-canvas">
        <BoardSkeleton />
      </div>
    )
  }

  if (boardId && !isAuthenticated) {
    const checkFailedNotice = checkFailed
      ? messages.board.checkPasswordFailed
      : null
    return <PasswordProtection unlock={unlock} notice={errorMessage ?? checkFailedNotice} />
  }

  if (boardForbidden) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-canvas px-4 text-center">
        <span
          aria-hidden
          className="flex size-11 items-center justify-center rounded-panel border border-subtle bg-surface text-accent"
        >
          <Lock className="size-5" />
        </span>
        <div>
          <h1 className="text-xl font-semibold text-fg">{messages.board.boardForbiddenTitle}</h1>
          <p className="mt-1.5 max-w-sm text-sm text-muted">
            {user
              ? messages.board.boardForbiddenOtherDesc
              : messages.board.boardForbiddenSignInDesc}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {!user ? (
            <Button variant="primary" onClick={() => openAuthModal('login')}>
              <LogIn />
              {messages.auth.signIn}
            </Button>
          ) : (
            <>
              <Button variant="primary" onClick={() => navigate('/boards')}>
                {messages.navbar.myBoards}
              </Button>
              <Button
                variant="ghost"
                onClick={async () => {
                  clearClientCache()
                  await logout()
                  openAuthModal('login')
                }}
              >
                {messages.auth.signOut}
              </Button>
            </>
          )}
          <Button variant="ghost" onClick={() => navigate('/')}>
            {messages.home.backHome}
          </Button>
        </div>
      </div>
    )
  }

  if (boardNotFound) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-canvas px-4 text-center">
        <h1 className="text-xl font-semibold text-fg">{messages.board.boardNotFoundTitle}</h1>
        <p className="text-sm text-muted">{messages.board.boardNotFoundDesc}</p>
        <Button variant="primary" onClick={() => navigate('/')}>
          {messages.home.backHome}
        </Button>
      </div>
    )
  }

  if (!boardId) {
    return (
      <div className="flex h-full items-center justify-center bg-canvas px-4">
        <form
          onSubmit={handleCreateBoard}
          className="w-full max-w-sm rounded-panel border border-subtle bg-surface-raised p-5"
        >
          <h1 className="mb-4 text-md font-semibold text-fg">{messages.board.createBoardTitle}</h1>
          {errorMessage && (
            <div className="mb-3">
              <ErrorBanner message={errorMessage} onDismiss={() => setErrorMessage(null)} />
            </div>
          )}
          <label htmlFor="board-name" className="block text-xs font-medium text-muted mb-1.5">
            {messages.board.boardNameLabel}
          </label>
          <Input
            id="board-name"
            value={newBoardName}
            onChange={(e) => setNewBoardName(e.target.value)}
            placeholder={messages.board.boardNamePlaceholder}
            required
          />
          <div className="mt-4 flex justify-end">
            <Button type="submit" variant="primary" disabled={!newBoardName.trim()}>
              <Plus />
              {messages.onboarding.createAction}
            </Button>
          </div>
        </form>
      </div>
    )
  }

  const activeCard = cards.find((card) => card.id === activeCardId)
  const detailCard = cards.find((card) => card.id === detailCardId)
  const openCardEditor = (card: Card) => {
    if (!isViewer) setCardEditor({ columnId: card.column_id, card })
  }
  const cardActions = {
    readOnly: isViewer,
    boardTags,
    moveTargets,
    canEditCard: perms.canEditCard,
    canMoveCard: perms.canMoveCard,
    canDeleteCard: perms.canDeleteCard,
    onOpenCard: (card: Card) => setDetailCardId(card.id),
    onEditCard: openCardEditor,
    onDeleteCard: (card: Card) => {
      if (!isViewer && perms.canDeleteCard(card)) setDeletingCard(card)
    },
    onMoveCard: moveCardToColumn,
    onAddCard: (columnId: string) => {
      if (!isViewer && perms.canCreateCards) setCardEditor({ columnId })
    },
  }

  return (
    <div className="flex h-full h-dvh min-h-0 w-full max-w-full min-w-0 flex-col overflow-hidden bg-canvas">
      <p data-board-status role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveMessage}
      </p>
      <Navbar
        boardId={boardId}
        viewerOnly={isViewer}
        boardName={boardName}
        expiresAt={expiresAt}
        ownerId={ownerId}
        visibility={visibility}
        role={role}
        permissions={permissions}
        onAccessUpdated={(patch) => {
          if (patch.ownerId !== undefined) setOwnerId(patch.ownerId)
          if (patch.visibility !== undefined) setVisibility(patch.visibility)
          if (patch.role !== undefined) setRole(patch.role)
          invalidateBoardCache()
        }}
        onRenamed={(name) => {
          setBoardName(name)
          invalidateBoardCache()
        }}
        onPasswordChanged={setPasswordRequired}
        onLock={lock}
        canLock={requiresPassword === true}
        cards={cards}
        setBoardCards={(next) => {
          setCards(next)
          invalidateBoardCache()
        }}
        setBacklogCards={(next) => {
          setCards(next)
          invalidateBoardCache()
        }}
        backlogColumnId={backlogColumn?.id ?? null}
        columns={allColumns}
        setColumns={(next) => {
          setColumns(next)
          invalidateBoardCache()
        }}
        teamMembers={teamMembers}
        switcherRefreshKey={switcherRefreshKey}
        onReplyWithNote={(draft) => {
          setPendingNoteDraft(draft)
          setCurrentView('notes')
        }}
        onNotificationsCleared={() => setSwitcherRefreshKey((k) => k + 1)}
        onError={setErrorMessage}
      />

      <div className="min-w-0 max-w-full overflow-x-auto px-3 py-1.5 scrollbar-none sm:py-2">
        <ViewSwitcher currentView={currentView} onViewChange={setCurrentView} boardId={boardId} />
      </div>

      {!isLoading && currentView !== 'notes' && (
        <CardFilters
          columns={allColumns}
          colors={cardColors}
          tags={boardTags}
          filters={cardFilters}
          totalCount={cards.length}
          visibleCount={filteredCards.length}
          onChange={setCardFilters}
        />
      )}

      <BoardBrief
        boardId={boardId}
        readOnly={isViewer || !perms.canEditBrief}
        cards={cards}
        onOpenCard={(card) => setDetailCardId(card.id)}
      />

      {errorMessage && (
        <div className="px-3 pb-2">
          <ErrorBanner message={errorMessage} onDismiss={() => setErrorMessage(null)} />
        </div>
      )}

      {isLoading && <BoardSkeleton />}

      {!isLoading && currentView === 'kanban' && (
        <DndContext
          key={dndContextKey}
          sensors={sensors}
          accessibility={{
            announcements: dndAnnouncements,
            screenReaderInstructions: boardScreenReaderInstructions,
          }}
          collisionDetection={boardCollisionDetection}
          measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <HorizontalScrollArea
            aria-label={messages.views.board}
            viewportClassName="flex h-full min-h-0 gap-3 px-3 pb-3"
          >
            {backlogColumn && (
              <Backlog
                columnId={backlogColumn.id}
                cards={cardsIn(filteredCards, backlogColumn.id)}
                emptyLabel={
                  hasActiveCardFilters ? messages.board.emptyColumn : messages.board.emptyBacklog
                }
                canAddCard={perms.canCreateCards}
                {...cardActions}
              />
            )}
            <KanbanBoard
              columns={columns}
              cards={filteredCards}
              emptyLabel={messages.board.emptyColumn}
              canAddCard={perms.canCreateCards}
              canAddColumn={perms.canCreateColumns}
              canEditColumn={perms.canEditColumns}
              canDeleteColumn={perms.canDeleteColumns}
              onAddColumn={() => !isViewer && perms.canCreateColumns && setColumnEditor({})}
              onRenameColumn={(column) =>
                !isViewer && perms.canEditColumns && setColumnEditor({ column })
              }
              onDeleteColumn={(column) =>
                !isViewer && perms.canDeleteColumns && setDeletingColumn(column)
              }
              {...cardActions}
            />
          </HorizontalScrollArea>

          <DragOverlay>{activeCard && <CardPreview card={activeCard} boardTags={boardTags} />}</DragOverlay>
        </DndContext>
      )}

      {!isLoading && currentView === 'calendar' && (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 scrollbar-thin">
          <Suspense fallback={<BoardSkeleton />}>
            <CalendarView
              cards={filteredCards}
              columns={allColumns}
              onOpenCard={(card) =>
                isViewer ? setDetailCardId(card.id) : setCardEditor({ columnId: card.column_id, card })
              }
              onSetDueDate={(card, due_date) => {
                if (!isViewer) void updateCardFields(card.id, { due_date })
              }}
            />
          </Suspense>
        </div>
      )}

      {!isLoading && currentView === 'timeline' && (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 scrollbar-thin">
          <Suspense fallback={<BoardSkeleton />}>
            <TimelineView
              boardId={boardId}
              filters={cardFilters}
              realtimeVersion={realtimeVersion}
            />
          </Suspense>
        </div>
      )}

      {!isLoading && currentView === 'pulse' && (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 scrollbar-thin">
          <Suspense fallback={<BoardSkeleton />}>
            <PulseView boardId={boardId} filters={cardFilters} />
          </Suspense>
        </div>
      )}

      {!isLoading && currentView === 'notes' && (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 scrollbar-thin">
          <Suspense fallback={<BoardSkeleton />}>
            <NotesView
              boardId={boardId}
              cards={cards}
              columns={allColumns}
              teamMembers={teamMembers}
              readOnly={isViewer}
              canCreateNotes={perms.canCreateNotes}
              canEditNote={perms.canEditNote}
              canDeleteNote={perms.canDeleteNote}
              isBoardOwner={role === 'owner'}
              isOwnedBoard={ownerId !== null}
              realtimeVersion={realtimeVersion}
              initialDraft={pendingNoteDraft}
              onDraftConsumed={() => setPendingNoteDraft(null)}
              onMutated={() => setSwitcherRefreshKey((k) => k + 1)}
              onOpenCard={(card) => setDetailCardId(card.id)}
              onError={setErrorMessage}
            />
          </Suspense>
        </div>
      )}

      {detailCard && (
        <Suspense fallback={null}>
          <CardDetail
            card={detailCard}
            columnName={nameOfColumn(detailCard.column_id)}
            boardTags={boardTags}
            moveTargets={moveTargets}
            readOnly={isViewer}
            canEdit={perms.canEditCard(detailCard)}
            canDelete={perms.canDeleteCard(detailCard)}
            canMove={perms.canMoveCard(detailCard)}
            onClose={() => setDetailCardId(null)}
            onEdit={(card) => {
              setDetailCardId(null)
              openCardEditor(card)
            }}
            onDelete={(card) => {
              setDetailCardId(null)
              setDeletingCard(card)
            }}
            onMoveCard={moveCardToColumn}
            onSaveDescription={saveCardDescription}
          />
        </Suspense>
      )}

      {cardEditor && !isViewer && (
        <Suspense fallback={null}>
          <CardEditor
            isOpen
            onClose={() => setCardEditor(null)}
            onSave={saveCard}
            isEditing={!!cardEditor.card}
            taskNumber={cardEditor.card?.task_number}
            columnId={cardEditor.columnId}
            columnName={nameOfColumn(cardEditor.columnId)}
            moveTargets={moveTargets}
            canMove={cardEditor.card ? perms.canMoveCard(cardEditor.card) : true}
            teamMembers={teamMembers}
            boardTags={boardTags}
            onCreateBoardTag={handleCreateBoardTag}
            onDeleteBoardTag={handleDeleteBoardTag}
            initialData={
              cardEditor.card && {
                title: cardEditor.card.title,
                description: cardEditor.card.description ?? '',
                color: cardEditor.card.color,
                due_date: cardEditor.card.due_date,
                column_id: cardEditor.card.column_id,
                assignees: cardEditor.card.assignees,
                links: cardEditor.card.links,
                images: cardEditor.card.images,
                tag_ids: cardEditor.card.tag_ids,
              }
            }
          />
        </Suspense>
      )}

      {columnEditor !== null && !isViewer && (
        <Suspense fallback={null}>
          <ColumnEditor
            isOpen
            initialName={columnEditor.column?.name}
            onClose={() => setColumnEditor(null)}
            onSave={saveColumn}
          />
        </Suspense>
      )}

      <Modal
        open={deletingCard !== null}
        onClose={() => setDeletingCard(null)}
        title={messages.board.deleteCard}
        size="sm"
      >
        <p className="text-sm text-muted">
          {format(messages.board.deleteCardConfirm, { title: deletingCard?.title ?? '' })}
        </p>
        <ModalFooter>
          <Button variant="ghost" onClick={() => setDeletingCard(null)}>
            {messages.common.cancel}
          </Button>
          <Button variant="danger" onClick={() => deletingCard && deleteCard(deletingCard)}>
            {messages.board.deleteCard}
          </Button>
        </ModalFooter>
      </Modal>

      <Modal
        open={deletingColumn !== null}
        onClose={() => setDeletingColumn(null)}
        title={messages.board.deleteColumn}
        size="sm"
      >
        <p className="text-sm text-muted">
          {format(messages.board.deleteColumnConfirm, {
            name: deletingColumn?.name ?? '',
            count: deletingColumn ? cardsIn(cards, deletingColumn.id).length : 0,
          })}
        </p>
        <ModalFooter>
          <Button variant="ghost" onClick={() => setDeletingColumn(null)}>
            {messages.common.cancel}
          </Button>
          <Button variant="danger" onClick={() => deletingColumn && deleteColumn(deletingColumn)}>
            {messages.board.deleteColumn}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  )
}
