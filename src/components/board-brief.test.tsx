import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import BoardBrief from '@/components/board-brief'
import { clearClientCache } from '@/lib/client-cache'

const { rpc, fetchBoardInfo, fetchSwitcherBoards, updateBoardInfo } = vi.hoisted(() => ({
  rpc: vi.fn(),
  fetchBoardInfo: vi.fn(),
  fetchSwitcherBoards: vi.fn(),
  updateBoardInfo: vi.fn(),
}))

vi.mock('@/lib/api-client', () => ({
  createClient: () => ({ rpc }),
  fetchBoardInfo,
  fetchSwitcherBoards,
  updateBoardInfo,
}))

afterEach(cleanup)

beforeEach(() => {
  localStorage.clear()
  clearClientCache()
  rpc.mockReset()
  fetchBoardInfo.mockReset()
  fetchSwitcherBoards.mockReset()
  updateBoardInfo.mockReset()

  fetchBoardInfo.mockResolvedValue({
    status: 'ok',
    brief: null,
    cover_image: null,
    links: [],
    related_boards: [],
  })
  fetchSwitcherBoards.mockResolvedValue({ boards: [], total_unread: 0 })
  updateBoardInfo.mockResolvedValue({
    status: 'ok',
    brief: null,
    cover_image: null,
    links: [],
    related_boards: [],
  })
})

describe('BoardBrief', () => {
  it('reports an empty brief inline without calling the save API', async () => {
    render(<BoardBrief boardId="board-1" />)

    await waitFor(() => expect(screen.getByRole('button', { name: 'Add brief' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Add brief' }))

    const textarea = screen.getByRole('textbox', { name: 'Board brief' })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.getByText('Brief cannot be empty.')).toBeTruthy())
    expect(updateBoardInfo).not.toHaveBeenCalled()
    expect(textarea.getAttribute('aria-invalid')).toBe('true')
    expect(textarea.getAttribute('aria-describedby')).toBe('board-brief-error')
    expect(document.activeElement).toBe(textarea)
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()
  })

  it('defaults to collapsed on mobile viewports when no preference is stored', async () => {
    fetchBoardInfo.mockResolvedValue({
      status: 'ok',
      brief: 'Mobile brief body content',
      cover_image: null,
      links: [],
      related_boards: [],
    })
    const originalWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 })
    try {
      render(<BoardBrief boardId="board-mobile" />)

      await waitFor(() => expect(screen.getByRole('region', { name: 'Board brief' })).toBeTruthy())
      expect(screen.queryByText('Mobile brief body content')).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: 'Board brief' }))
      expect(screen.getByText('Mobile brief body content')).toBeTruthy()
      expect(localStorage.getItem('kanbanthing.brief.collapsed.board-mobile')).toBe('0')
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth })
    }
  })
})
