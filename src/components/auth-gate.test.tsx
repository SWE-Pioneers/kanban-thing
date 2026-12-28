import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AuthGate } from '@/components/auth-gate'

const mockAuthState = vi.hoisted(() => ({
  user: null as unknown,
  loading: false,
  bootstrapRequired: false,
  login: vi.fn(),
  requestOtp: vi.fn(),
  verifyOtp: vi.fn(),
}))

vi.mock('@/contexts/auth-context', () => ({
  useAuth: () => mockAuthState,
}))

afterEach(() => {
  cleanup()
  mockAuthState.user = null
  mockAuthState.loading = false
  mockAuthState.bootstrapRequired = false
})

describe('AuthGate', () => {
  it('blocks unauthenticated visitors with the workspace gate', () => {
    render(
      <MemoryRouter initialEntries={['/board?id=11111111-1111-4111-8111-111111111111']}>
        <AuthGate allowReadOnlyBoard>
          <div>Private workspace content</div>
        </AuthGate>
      </MemoryRouter>
    )

    expect(screen.queryByText('Private workspace content')).toBeNull()
    expect(screen.getByText('KanbanThing Workspace')).toBeTruthy()
    expect(screen.getByLabelText('Email or phone')).toBeTruthy()
  })

  it('allows read-only ?view=<token> board links without signing in', () => {
    render(
      <MemoryRouter initialEntries={['/board?view=22222222-2222-4222-8222-222222222222']}>
        <AuthGate allowReadOnlyBoard>
          <div>Shared read-only board</div>
        </AuthGate>
      </MemoryRouter>
    )

    expect(screen.getByText('Shared read-only board')).toBeTruthy()
  })

  it('shows the first-time admin setup banner when bootstrapRequired is true', () => {
    mockAuthState.bootstrapRequired = true

    render(
      <MemoryRouter initialEntries={['/']}>
        <AuthGate>
          <div>Protected home</div>
        </AuthGate>
      </MemoryRouter>
    )

    expect(
      screen.getByText(/First-time admin setup — create the administrator account/i)
    ).toBeTruthy()
  })
})
