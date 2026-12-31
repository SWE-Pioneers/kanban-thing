import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ViewSwitcher from '@/components/view-switcher'

afterEach(cleanup)

describe('ViewSwitcher', () => {
  it('renders Board, Calendar, Timeline, Pulse, and Notes tabs and switches to Notes', () => {
    const onViewChange = vi.fn()
    render(<ViewSwitcher currentView="kanban" onViewChange={onViewChange} boardId="board-1" />)

    const tablist = screen.getByRole('tablist')
    expect(tablist.className).toContain('overflow-x-auto')

    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
      'Board',
      'Calendar',
      'Timeline',
      'Pulse',
      'Notes',
    ])
    for (const tab of tabs) {
      expect(tab.className).toContain('shrink-0')
      expect(tab.className).toContain('whitespace-nowrap')
    }

    const notesTab = screen.getByRole('tab', { name: 'Notes' })
    expect(notesTab.getAttribute('aria-selected')).toBe('false')

    fireEvent.click(notesTab)
    expect(onViewChange).toHaveBeenCalledWith('notes')
  })
})
