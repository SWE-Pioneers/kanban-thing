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

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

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

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(screen.getByText('Colour must be a 3- or 6-digit hex value')).toBeTruthy()
    expect(color.getAttribute('aria-invalid')).toBe('true')
    expect(color.getAttribute('aria-describedby')).toBe('card-color-error')
    expect(document.activeElement).toBe(color)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('renders an explicitly disabled image attachment control', () => {
    renderEditor()

    expect(screen.getByText('Disabled — coming soon')).toBeTruthy()
    const attachButton = screen.getByRole('button', { name: /image attachments/i })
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
    const urlInput = screen.getByLabelText('https://..., +218..., or email')
    fireEvent.change(urlInput, { target: { value: 'ftp://bad.example' } })
    fireEvent.click(screen.getByRole('button', { name: /Add link/i }))
    expect(screen.getByText('Enter a valid URL (http/https), phone number, or email')).toBeTruthy()

    // Add valid link
    fireEvent.change(screen.getByLabelText('Label (optional)'), { target: { value: 'Design spec' } })
    fireEvent.change(urlInput, {
      target: { value: 'https://example.com/spec' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Add link/i }))
    expect(screen.getByText('Design spec')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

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

  it('supports ready-made link label presets, custom link labels, and custom board labels', async () => {
    const existingTag = {
      id: '33333333-3333-4333-8333-333333333333',
      board_id: '44444444-4444-4444-8444-444444444444',
      name: 'Urgent',
      color: '#ef4444',
    }
    const createdTag = {
      id: '55555555-5555-4555-8555-555555555555',
      board_id: '44444444-4444-4444-8444-444444444444',
      name: 'Networking',
      color: '#3b82f6',
    }
    const onCreateBoardTag = vi.fn().mockResolvedValue(createdTag)
    const onSave = renderEditor(vi.fn(), {
      boardTags: [existingTag],
      onCreateBoardTag,
    })

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Router upgrade' } })

    // Toggle existing board label
    const urgentBtn = screen.getByRole('button', { name: 'Urgent' })
    fireEvent.click(urgentBtn)
    expect(urgentBtn.getAttribute('aria-pressed')).toBe('true')

    // Add a new custom board label inline
    fireEvent.change(screen.getByLabelText(/New label name/i), {
      target: { value: 'Networking' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Add label/i }))
    await waitFor(() => expect(onCreateBoardTag).toHaveBeenCalledTimes(1))

    // Use ready-made link preset ("Figma")
    const urlInput = screen.getByLabelText('https://..., +218..., or email')
    fireEvent.click(screen.getByRole('button', { name: 'Figma' }))
    fireEvent.change(urlInput, {
      target: { value: 'https://figma.com/file/abc' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Add link/i }))

    // Switch to + Custom link label
    fireEvent.click(screen.getByRole('button', { name: '+ Custom' }))
    fireEvent.change(screen.getByLabelText('Label (optional)'), {
      target: { value: 'MikroTik Guide' },
    })
    fireEvent.change(urlInput, {
      target: { value: 'https://help.mikrotik.com/docs' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Add link/i }))

    // Add a phone number (even with non-breaking hyphen and callm: prefix)
    fireEvent.click(screen.getByRole('button', { name: 'Phone' }))
    fireEvent.change(urlInput, {
      target: { value: 'callm: +218 91\u20110646554' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Add link/i }))

    // Add an email address
    fireEvent.click(screen.getByRole('button', { name: 'Email' }))
    fireEvent.change(urlInput, {
      target: { value: 'client@wing.ly' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Add link/i }))

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const payload = onSave.mock.calls[0][0]
    expect(payload.tag_ids).toEqual([existingTag.id, createdTag.id])
    expect(payload.links).toHaveLength(4)
    expect(payload.links[0]).toMatchObject({ label: 'Figma', url: 'https://figma.com/file/abc' })
    expect(payload.links[1]).toMatchObject({
      label: 'MikroTik Guide',
      url: 'https://help.mikrotik.com/docs',
    })
    expect(payload.links[2]).toMatchObject({ label: 'Phone', url: 'tel:+218910646554' })
    expect(payload.links[3]).toMatchObject({ label: 'Email', url: 'mailto:client@wing.ly' })
  })

  it('allows moving a card to another column and avoids forced LTR on empty custom colour', async () => {
    const onSave = renderEditor(vi.fn(), {
      isEditing: true,
      columnId: 'col-backlog',
      moveTargets: [
        { id: 'col-backlog', name: 'Backlog' },
        { id: 'col-doing', name: 'In Progress' },
        { id: 'col-done', name: 'Done' },
      ],
      initialData: {
        title: 'Mobile card',
        description: '',
        color: null,
        due_date: null,
        column_id: 'col-backlog',
      },
    })

    const colorInput = screen.getByPlaceholderText(
      'Custom colour, e.g. #30a46c. Leave empty for none'
    )
    expect(colorInput.getAttribute('dir')).toBeNull()
    fireEvent.change(colorInput, { target: { value: '#30a46c' } })
    expect(colorInput.getAttribute('dir')).toBe('ltr')

    const columnSelect = screen.getByLabelText('Column') as HTMLSelectElement
    expect(columnSelect.value).toBe('col-backlog')
    fireEvent.change(columnSelect, { target: { value: 'col-doing' } })

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0]).toMatchObject({
      title: 'Mobile card',
      color: '#30a46c',
      column_id: 'col-doing',
    })
  })
})
