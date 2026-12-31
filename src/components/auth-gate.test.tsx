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
    expect(screen.getByText('WingKanban')).toBeTruthy()
    expect(screen.getByText('You were invited to a WingKanban board')).toBeTruthy()
    expect(screen.getByLabelText('Email or phone number')).toBeTruthy()
  })

  it('defaults to Create account and pre-fills email for explicit board invite links', () => {
    render(
      <MemoryRouter
        initialEntries={[
          '/board?id=11111111-1111-4111-8111-111111111111&invite=1&email=newmember%40wing.ly',
        ]}
      >
        <AuthGate allowReadOnlyBoard>
          <div>Private workspace content</div>
        </AuthGate>
      </MemoryRouter>
    )

    expect(screen.queryByText('Private workspace content')).toBeNull()
    expect(screen.getByText('You were invited to a WingKanban board')).toBeTruthy()
    const emailInput = screen.getByLabelText('Email') as HTMLInputElement
    expect(emailInput.value).toBe('newmember@wing.ly')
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
      screen.getByText(/Create the initial administrator account/i)
    ).toBeTruthy()
  })

  it('renders a <main> landmark, explicit badge dimensions, and WCAG-compliant LanguageToggle', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <AuthGate>
          <div>Protected home</div>
        </AuthGate>
      </MemoryRouter>
    )

    expect(screen.getByRole('main')).toBeTruthy()

    const badge = screen.getByAltText('WingCo') as HTMLImageElement
    expect(badge.getAttribute('width')).toBe('40')
    expect(badge.getAttribute('height')).toBe('40')

    const toggle = screen.getByRole('button', { name: 'عربي (Switch to Arabic)' })
    expect(toggle.getAttribute('title')).toBe('Switch to Arabic')
    expect(toggle.textContent?.trim()).toBe('عربي')
  })

  it('renders a <main> landmark while auth state is loading', () => {
    mockAuthState.loading = true

    render(
      <MemoryRouter initialEntries={['/']}>
        <AuthGate>
          <div>Protected home</div>
        </AuthGate>
      </MemoryRouter>
    )

    expect(screen.getByRole('main')).toBeTruthy()
  })
})
