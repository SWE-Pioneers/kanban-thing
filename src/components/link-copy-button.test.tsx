import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { LinkCopyButton } from './link-copy-button'

afterEach(cleanup)

describe('LinkCopyButton', () => {
  it('copies the clean destination for tel:, mailto:, and https: links', () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    const { rerender } = render(<LinkCopyButton url="tel:+218910646554" label="Phone" />)
    fireEvent.click(screen.getByRole('button', { name: 'Copy: Phone' }))
    expect(writeText).toHaveBeenLastCalledWith('+218910646554')

    rerender(<LinkCopyButton url="mailto:client@wing.ly" label="Email" />)
    fireEvent.click(screen.getByRole('button', { name: 'Copy: Email' }))
    expect(writeText).toHaveBeenLastCalledWith('client@wing.ly')

    rerender(<LinkCopyButton url="https://drive.google.com/drive/folders/abc" label="Drive" />)
    fireEvent.click(screen.getByRole('button', { name: 'Copy: Drive' }))
    expect(writeText).toHaveBeenLastCalledWith('https://drive.google.com/drive/folders/abc')
  })
})
