import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { BoardSwitcher } from '@/components/board-switcher'
import { clearClientCache } from '@/lib/client-cache'
import type { BoardSwitcherItem, User } from '@/types'

const mockUser: User = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'sanad@example.com',
  name: 'Sanad',
  phone: '+218910000001',
  phone_verified: true,
  role: 'admin',
  created_at: '2026-01-01T00:00:00.000Z',
}

const mockBoards: BoardSwitcherItem[] = [
  {
    id: 'board-current',
    name: 'Current Board',
    visibility: 'private',
    role: 'owner',
    requires_password: false,
    expires_at: null,
    unread_count: 0,
  },
  {
    id: 'board-other',
    name: 'Design Board',
    visibility: 'private',
    role: 'editor',
    requires_password: true,
    expires_at: null,
    unread_count: 3,
  },
]

vi.mock('@/contexts/auth-context', () => ({
  useAuth: () => ({
    user: mockUser,
    loading: false,
  }),
}))

vi.mock('@/lib/api-client', () => ({
  fetchSwitcherBoards: vi.fn(async () => ({
    boards: mockBoards,
    total_unread: 3,
  })),
}))

afterEach(() => {
  cleanup()
  clearClientCache()
})

describe('BoardSwitcher', () => {
  it('shows a red circle unread dot on the trigger when other boards have unread notifications', async () => {
    render(
      <MemoryRouter>
        <BoardSwitcher currentBoardId="board-current" boardName="Current Board" />
      </MemoryRouter>
    )

    expect(screen.getByText('Current Board')).toBeTruthy()
    expect(screen.getByText('Current Board').tagName.toLowerCase()).toBe('bdi')
    expect(screen.getByText('Current Board').getAttribute('dir')).toBe('auto')
    await waitFor(() => {
      const dot = screen.getByTestId('board-switcher-unread-dot')
      expect(dot.className).toContain('bg-red-500')
      expect(dot.className).toContain('rounded-full')
    })
  })
})
