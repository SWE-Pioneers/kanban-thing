import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import BoardBrief from '@/components/board-brief'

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
})
