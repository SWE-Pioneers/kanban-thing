import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { BellOff, Check, ChevronDown, ExternalLink, LibraryBig, Lock, MoreHorizontal, Plus } from 'lucide-react'
import {
  ActionSheet,
  type ActionSheetItem,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import { useI18n } from '@/contexts/locale-context'
import { useLongPress } from '@/hooks/use-long-press'
import { fetchSwitcherBoards, markBoardNotificationsRead } from '@/lib/api-client'
import { dedupeFetch, getCached, invalidateCache, setCached } from '@/lib/client-cache'
import type { BoardSwitcherItem } from '@/types'

const SWITCHER_CACHE_KEY = 'switcher'
const SWITCHER_POLL_INTERVAL_MS = 90_000
const SWITCHER_OPEN_STALE_MS = 10_000
const SWITCHER_VISIBILITY_STALE_MS = 30_000

interface BoardSwitcherProps {
  currentBoardId: string
  boardName: string
  refreshKey?: number
  onNotificationsCleared?: () => void
  onError?: (message: string) => void
}

function BoardSwitcherRow({
  board,
  isCurrent,
  clearing,
  clearLabel,
  onSelect,
  onClear,
  onLongPress,
}: {
  board: BoardSwitcherItem
  isCurrent: boolean
  clearing: boolean
  clearLabel: string
  onSelect: () => void
  onClear: () => void
  onLongPress: () => void
}) {
  const longPressHandlers = useLongPress({
    onLongPress,
    disabled: board.unread_count <= 0,
  })

  return (
    <div {...longPressHandlers} className="flex items-center gap-0.5">
      <DropdownMenuItem
        onSelect={onSelect}
        className={
          isCurrent
            ? 'min-w-0 flex-1 bg-surface-hover font-medium text-fg'
            : 'min-w-0 flex-1'
        }
      >
        {board.unread_count > 0 && (
          <span
            data-testid={`board-unread-${board.id}`}
            className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-red-500 px-1.5 text-2xs font-bold text-white tabular-nums"
          >
            {board.unread_count}
          </span>
        )}
        {board.cover_image && (
          <img
            src={board.cover_image}
            alt=""
            aria-hidden
            className="size-5 shrink-0 rounded-tag border border-subtle bg-canvas object-contain p-0.5"
          />
        )}
        <span dir="auto" className="min-w-0 flex-1 truncate">
          <bdi dir="auto">{board.name}</bdi>
        </span>
        {board.requires_password && <Lock aria-hidden className="size-3 shrink-0 text-subtle" />}
        {isCurrent && <Check aria-hidden className="size-3.5 shrink-0 text-accent" />}
      </DropdownMenuItem>

      {board.unread_count > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              label={`${clearLabel}: ${board.name}`}
              size="sm"
              icon={<MoreHorizontal />}
              disabled={clearing}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              className="hidden sm:inline-flex"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onClear}>
              <BellOff />
              {clearLabel}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

export function BoardSwitcher({
  currentBoardId,
  boardName,
  refreshKey = 0,
  onNotificationsCleared,
  onError,
}: BoardSwitcherProps) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { messages } = useI18n()
  const [menuOpen, setMenuOpen] = useState(false)
  const [boards, setBoards] = useState<BoardSwitcherItem[]>(
    () => getCached<BoardSwitcherItem[]>(SWITCHER_CACHE_KEY)?.data ?? []
  )
  const [loading, setLoading] = useState(false)
  const [clearingBoardId, setClearingBoardId] = useState<string | null>(null)
  const [sheetBoard, setSheetBoard] = useState<BoardSwitcherItem | null>(null)
  const prevRefreshKeyRef = useRef(refreshKey)

  const loadBoards = useCallback(
    async (opts?: { force?: boolean; ttlMs?: number }) => {
      if (!user) {
        setBoards([])
        return
      }
      const ttlMs = opts?.ttlMs ?? SWITCHER_OPEN_STALE_MS
      const cached = getCached<BoardSwitcherItem[]>(SWITCHER_CACHE_KEY, ttlMs)
      if (cached) {
        setBoards(cached.data)
      }
      if (!opts?.force && cached?.fresh) {
        return
      }
      if (!cached) {
        setLoading(true)
      }
      try {
        const list = await dedupeFetch(
          SWITCHER_CACHE_KEY,
          async () => (await fetchSwitcherBoards()).boards,
          { ttlMs, force: opts?.force }
        )
        setBoards(list)
      } catch {
        // Non-fatal switcher fetch failure
      } finally {
        setLoading(false)
      }
    },
    [user]
  )

  useEffect(() => {
    if (!user) return
    const refreshChanged = refreshKey !== prevRefreshKeyRef.current
    prevRefreshKeyRef.current = refreshKey

    void loadBoards(
      refreshChanged ? { force: true } : { ttlMs: SWITCHER_OPEN_STALE_MS }
    )

    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void loadBoards({ force: true })
    }, SWITCHER_POLL_INTERVAL_MS)

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return
      const cached = getCached<BoardSwitcherItem[]>(
        SWITCHER_CACHE_KEY,
        SWITCHER_VISIBILITY_STALE_MS
      )
      if (!cached || !cached.fresh) {
        void loadBoards({ force: true })
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [user, currentBoardId, refreshKey, loadBoards])

  const totalUnread = boards.reduce((sum, b) => sum + (b.unread_count || 0), 0)
  const currentBoardCover = boards.find((b) => b.id === currentBoardId)?.cover_image ?? null

  const handleClearBoardNotifications = async (targetBoardId: string) => {
    if (clearingBoardId === targetBoardId) return
    setClearingBoardId(targetBoardId)
    try {
      await markBoardNotificationsRead(targetBoardId)
      setBoards((prev) => {
        const next = prev.map((board) =>
          board.id === targetBoardId ? { ...board, unread_count: 0 } : board
        )
        setCached(SWITCHER_CACHE_KEY, next)
        return next
      })
      invalidateCache(`notifs:${targetBoardId}`)
      onNotificationsCleared?.()
    } catch {
      onError?.('Could not clear notifications for that board.')
    } finally {
      setClearingBoardId(null)
    }
  }

  return (
    <div className="min-w-0 flex-1">
      <DropdownMenu
        open={menuOpen}
        onOpenChange={(open) => {
          setMenuOpen(open)
          if (open) void loadBoards({ ttlMs: SWITCHER_OPEN_STALE_MS })
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="my-0.5 min-w-0 max-w-full gap-1.5 px-1.5 font-semibold text-fg"
            aria-label={
              totalUnread > 0
                ? `${messages.navbar.switchBoard} (${boardName || messages.views.board}, ${totalUnread})`
                : `${messages.navbar.switchBoard} (${boardName || messages.views.board})`
            }
          >
            {currentBoardCover && (
              <img
                src={currentBoardCover}
                alt=""
                aria-hidden
                className="size-5 shrink-0 rounded-tag border border-subtle bg-canvas object-contain p-0.5"
              />
            )}
            <h1 dir="auto" className="min-w-0 truncate text-sm font-semibold text-fg">
              <bdi dir="auto">{boardName || messages.views.board}</bdi>
            </h1>
            {totalUnread > 0 && (
              <span
                data-testid="board-switcher-unread-dot"
                aria-label={`${totalUnread} ${messages.navbar.notifications}`}
                className="size-2.5 shrink-0 rounded-full bg-red-500"
              />
            )}
            <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted" />
          </Button>
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="start"
          collisionPadding={8}
          className="w-72 max-w-[calc(100vw-1.5rem)]"
        >
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-2xs font-medium uppercase tracking-wide text-subtle">
              {messages.navbar.switchBoard}
            </span>
            {totalUnread > 0 && (
              <span className="text-2xs font-medium text-red-500 tabular-nums">
                {totalUnread}
              </span>
            )}
          </div>

          <div className="max-h-64 overflow-y-auto scrollbar-thin">
            {boards.length === 0 ? (
              <p className="px-2 py-3 text-center text-xs text-subtle">
                {loading ? messages.common.loading : messages.navbar.noBoardsYet}
              </p>
            ) : (
              boards.map((board) => {
                const isCurrent = board.id === currentBoardId
                return (
                  <BoardSwitcherRow
                    key={board.id}
                    board={board}
                    isCurrent={isCurrent}
                    clearing={clearingBoardId === board.id}
                    clearLabel={messages.navbar.clearNotifications}
                    onSelect={() => {
                      if (!isCurrent) {
                        navigate(`/board?id=${encodeURIComponent(board.id)}`)
                      }
                    }}
                    onClear={() => void handleClearBoardNotifications(board.id)}
                    onLongPress={() => {
                      setMenuOpen(false)
                      setSheetBoard(board)
                    }}
                  />
                )
              })
            )}
          </div>

          <DropdownMenuSeparator />

          <DropdownMenuItem asChild>
            <Link to="/boards">
              <LibraryBig />
              {messages.navbar.allBoards}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/onboarding">
              <Plus />
              {messages.navbar.newBoard}
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {sheetBoard && (
        <ActionSheet
          open={sheetBoard !== null}
          onClose={() => setSheetBoard(null)}
          title={sheetBoard.name}
          description={`${sheetBoard.unread_count} ${messages.navbar.notifications}`}
          items={[
            ...(sheetBoard.id !== currentBoardId
              ? ([
                  {
                    label: messages.common.open,
                    icon: <ExternalLink className="size-4" />,
                    onSelect: () =>
                      navigate(`/board?id=${encodeURIComponent(sheetBoard.id)}`),
                  },
                ] satisfies ActionSheetItem[])
              : []),
            {
              label: messages.navbar.clearNotifications,
              icon: <BellOff className="size-4" />,
              onSelect: () => void handleClearBoardNotifications(sheetBoard.id),
            },
          ]}
        />
      )}
    </div>
  )
}
