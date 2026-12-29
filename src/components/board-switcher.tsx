import { useCallback, useEffect, useState } from 'react'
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
import { useLongPress } from '@/hooks/use-long-press'
import { fetchSwitcherBoards, markBoardNotificationsRead } from '@/lib/api-client'
import type { BoardSwitcherItem } from '@/types'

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
  onSelect,
  onClear,
  onLongPress,
}: {
  board: BoardSwitcherItem
  isCurrent: boolean
  clearing: boolean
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
        <span className="min-w-0 flex-1 truncate">{board.name}</span>
        {board.requires_password && <Lock aria-hidden className="size-3 shrink-0 text-subtle" />}
        {isCurrent && <Check aria-hidden className="size-3.5 shrink-0 text-accent" />}
      </DropdownMenuItem>

      {board.unread_count > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              label={`Notification actions for ${board.name}`}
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
              Clear notifications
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
  const [menuOpen, setMenuOpen] = useState(false)
  const [boards, setBoards] = useState<BoardSwitcherItem[]>([])
  const [loading, setLoading] = useState(false)
  const [clearingBoardId, setClearingBoardId] = useState<string | null>(null)
  const [sheetBoard, setSheetBoard] = useState<BoardSwitcherItem | null>(null)

  const loadBoards = useCallback(async () => {
    if (!user) {
      setBoards([])
      return
    }
    setLoading(true)
    try {
      const result = await fetchSwitcherBoards()
      setBoards(result.boards)
    } catch {
      // Non-fatal switcher fetch failure
    } finally {
      setLoading(false)
    }
  }, [user])

  useEffect(() => {
    if (!user) return
    void loadBoards()
    const timer = window.setInterval(() => {
      void loadBoards()
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [user, currentBoardId, refreshKey, loadBoards])

  const totalUnread = boards.reduce((sum, b) => sum + (b.unread_count || 0), 0)

  const handleClearBoardNotifications = async (targetBoardId: string) => {
    if (clearingBoardId === targetBoardId) return
    setClearingBoardId(targetBoardId)
    try {
      await markBoardNotificationsRead(targetBoardId)
      setBoards((prev) =>
        prev.map((board) => (board.id === targetBoardId ? { ...board, unread_count: 0 } : board))
      )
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
          if (open) void loadBoards()
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="max-w-full gap-1.5 px-1.5 font-semibold text-fg"
            aria-label={
              totalUnread > 0
                ? `Switch board (${boardName || 'Board'}, ${totalUnread} unread notifications)`
                : `Switch board (${boardName || 'Board'})`
            }
          >
            <h1 className="min-w-0 truncate text-sm font-semibold text-fg">
              {boardName || 'Board'}
            </h1>
            {totalUnread > 0 && (
              <span
                data-testid="board-switcher-unread-dot"
                aria-label={`${totalUnread} unread notifications`}
                className="size-2.5 shrink-0 rounded-full bg-red-500"
              />
            )}
            <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted" />
          </Button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="start" className="w-72">
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-2xs font-medium uppercase tracking-wide text-subtle">
              Switch board
            </span>
            {totalUnread > 0 && (
              <span className="text-2xs font-medium text-red-500 tabular-nums">
                {totalUnread} unread
              </span>
            )}
          </div>

          <div className="max-h-64 overflow-y-auto scrollbar-thin">
            {boards.length === 0 ? (
              <p className="px-2 py-3 text-center text-xs text-subtle">
                {loading ? 'Loading boards…' : 'No boards found.'}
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
              All boards
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/onboarding">
              <Plus />
              New board
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {sheetBoard && (
        <ActionSheet
          open={sheetBoard !== null}
          onClose={() => setSheetBoard(null)}
          title={sheetBoard.name}
          description={`${sheetBoard.unread_count} unread notifications`}
          items={[
            ...(sheetBoard.id !== currentBoardId
              ? ([
                  {
                    label: 'Open board',
                    icon: <ExternalLink className="size-4" />,
                    onSelect: () =>
                      navigate(`/board?id=${encodeURIComponent(sheetBoard.id)}`),
                  },
                ] satisfies ActionSheetItem[])
              : []),
            {
              label: 'Clear notifications',
              icon: <BellOff className="size-4" />,
              onSelect: () => void handleClearBoardNotifications(sheetBoard.id),
            },
          ]}
        />
      )}
    </div>
  )
}
