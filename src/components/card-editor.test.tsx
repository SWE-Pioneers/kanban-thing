import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import CardEditor from '@/components/card-editor'
import type { DirectoryUser } from '@/types'

afterEach(cleanup)

const TEAM_MEMBERS: DirectoryUser[] = [
  {
    user_id: '11111111-1111-4111-8111-111111111111',
    name: 'Sanad Admin',
    email: 'sanad@example.com',
    phone: '+218910000001',
  },
  {
    user_id: '22222222-2222-4222-8222-222222222222',
    name: 'Omar Ali',
    email: 'omar@example.com',
    phone: '+218910000002',
  },
]

const renderEditor = (
  onSave = vi.fn(),
  props: Partial<React.ComponentProps<typeof CardEditor>> = {}
) => {
  render(<CardEditor isOpen onClose={() => {}} onSave={onSave} {...props} />)
  return onSave
}

describe('CardEditor', () => {
  it('reports an empty title inline and focuses the title field', () => {
    const onSave = renderEditor()
    const title = screen.getByLabelText('Title')

    fireEvent.click(screen.getByRole('button', { name: 'Save card' }))

    expect(screen.getByText('Title is required')).toBeTruthy()
    expect(title.getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(title)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('reports an invalid custom colour inline and focuses its field', () => {
    const onSave = renderEditor()
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'A card' } })
    const color = screen.getByPlaceholderText('Custom colour, e.g. #30a46c. Leave empty for none')
    fireEvent.change(color, { target: { value: 'not-a-colour' } })

    fireEvent.click(screen.getByRole('button', { name: 'Save card' }))

    expect(screen.getByText('Colour must be a 3- or 6-digit hex value')).toBeTruthy()
    expect(color.getAttribute('aria-invalid')).toBe('true')
    expect(color.getAttribute('aria-describedby')).toBe('card-color-error')
    expect(document.activeElement).toBe(color)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('renders an explicitly disabled image attachment control', () => {
    renderEditor()

    expect(screen.getByText('Disabled — coming soon')).toBeTruthy()
    const attachButton = screen.getByRole('button', { name: /attach images/i })
    expect((attachButton as HTMLButtonElement).disabled).toBe(true)
    expect(attachButton.getAttribute('aria-disabled')).toBe('true')
  })

  it('validates link URLs and saves assignees and attached links', async () => {
    const onSave = renderEditor(vi.fn(), { teamMembers: TEAM_MEMBERS })

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Ship feature' } })

    // Select a teammate
    const omarButton = screen.getByRole('button', { name: /Omar Ali/i })
    fireEvent.click(omarButton)
    expect(omarButton.getAttribute('aria-pressed')).toBe('true')

    // Reject invalid link URL
    fireEvent.change(screen.getByLabelText('Link URL'), { target: { value: 'ftp://bad.example' } })
    fireEvent.click(screen.getByRole('button', { name: /Add link/i }))
    expect(screen.getByText('Link URL must start with http:// or https://')).toBeTruthy()

    // Add valid link
    fireEvent.change(screen.getByLabelText('Link label'), { target: { value: 'Design spec' } })
    fireEvent.change(screen.getByLabelText('Link URL'), {
      target: { value: 'https://example.com/spec' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Add link/i }))
    expect(screen.getByText('Design spec')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Save card' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const payload = onSave.mock.calls[0][0]
    expect(payload.title).toBe('Ship feature')
    expect(payload.assignees).toEqual([
      {
        user_id: '22222222-2222-4222-8222-222222222222',
        name: 'Omar Ali',
        email: 'omar@example.com',
      },
    ])
    expect(payload.links).toHaveLength(1)
    expect(payload.links[0]).toMatchObject({
      label: 'Design spec',
      url: 'https://example.com/spec',
    })
  })
})
