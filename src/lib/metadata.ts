const normalizeOrigin = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim()
  if (!trimmed) return null
  return trimmed.replace(/\/+$/, '')
}

let runtimePublicBaseUrl: string | null = null

export function setPublicBaseUrl(value: string | null | undefined) {
  runtimePublicBaseUrl = normalizeOrigin(value)
}

export function getShareOrigin(): string {
  if (runtimePublicBaseUrl) return runtimePublicBaseUrl

  const buildEnvUrl = normalizeOrigin(
    typeof import.meta !== 'undefined' ? import.meta.env?.VITE_BASE_URL : undefined
  )
  if (buildEnvUrl) return buildEnvUrl

  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '')
  }

  return 'http://127.0.0.1:8787'
}

export const baseUrl = getShareOrigin()
