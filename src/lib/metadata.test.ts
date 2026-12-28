import { afterEach, describe, expect, it } from 'vitest'
import { getShareOrigin, setPublicBaseUrl } from '@/lib/metadata'

describe('getShareOrigin', () => {
  afterEach(() => {
    setPublicBaseUrl(null)
  })

  it('prefers runtime APP_BASE_URL over window.location.origin and strips trailing slashes', () => {
    setPublicBaseUrl('https://kanban.sanad.id.ly///')
    expect(getShareOrigin()).toBe('https://kanban.sanad.id.ly')
  })

  it('falls back to window.location.origin when runtime base URL is unset', () => {
    setPublicBaseUrl(null)
    expect(getShareOrigin()).toBe(window.location.origin)
  })
})
