import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Check, ChevronDown, LibraryBig, Lock, Plus } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui'
import { useAuth } from '@/contexts/auth-context'
import { fetchSwitcherBoards } from '@/lib/api-client'
import type { BoardSwitcherItem } from '@/types'

interface BoardSwitcherProps {
  currentBoardId: string
  boardName: string
  refreshKey?: number
}

export function BoardSwitcher({
  currentBoardId,
  boardName,
  refreshKey = 0,
}: BoardSwitcherProps) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [boards, setBoards] = useState<BoardSwitcherItem[]>([])
  const [loading, setLoading] = useState(false)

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

  const otherBoardsUnread = boards
    .filter((b) => b.id !== currentBoardId)
    .reduce((sum, b) => sum + (b.unread_count || 0), 0)

  return (
    <div className="min-w-0 flex-1">
      <DropdownMenu onOpenChange={(open) => open && void loadBoards()}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="max-w-full gap-1.5 px-1.5 font-semibold text-fg"
            aria-label={
              otherBoardsUnread > 0
                ? `Switch board (${boardName || 'Board'}, ${otherBoardsUnread} unread notifications)`
                : `Switch board (${boardName || 'Board'})`
            }
          >
            <h1 className="min-w-0 truncate text-sm font-semibold text-fg">
              {boardName || 'Board'}
            </h1>
            {otherBoardsUnread > 0 && (
              <span
                data-testid="board-switcher-unread-dot"
                aria-label={`${otherBoardsUnread} unread notifications`}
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
            {otherBoardsUnread > 0 && (
              <span className="text-2xs font-medium text-red-500 tabular-nums">
                {otherBoardsUnread} unread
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
                  <DropdownMenuItem
                    key={board.id}
                    onSelect={() => {
                      if (!isCurrent) {
                        navigate(`/board?id=${encodeURIComponent(board.id)}`)
                      }
                    }}
                    className={isCurrent ? 'bg-surface-hover text-fg font-medium' : undefined}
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
                    {board.requires_password && (
                      <Lock aria-hidden className="size-3 shrink-0 text-subtle" />
                    )}
                    {isCurrent && <Check aria-hidden className="size-3.5 shrink-0 text-accent" />}
                  </DropdownMenuItem>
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
    </div>
  )
}
