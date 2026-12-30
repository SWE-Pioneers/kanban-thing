export type CardLinkKind = 'http' | 'tel' | 'mailto'

export interface NormalizedCardLink {
  kind: CardLinkKind
  url: string
  display: string
  suggestedLabel: string | null
}

const INVISIBLE_MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g
const UNICODE_DASHES = /[\u2010-\u2015\u2212]/g
const EMAIL_PATTERN = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/
const PHONE_CHARS_PATTERN = /^\+?[\d\s().-]+$/

function cleanInput(raw: string): string {
  return raw.replace(INVISIBLE_MARKS, '').replace(UNICODE_DASHES, '-').trim()
}

function normalizePhoneDigits(candidate: string): string | null {
  const cleaned = cleanInput(candidate)
  if (!cleaned || !PHONE_CHARS_PATTERN.test(cleaned)) return null
  const hasPlus = cleaned.startsWith('+')
  const digits = cleaned.replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 18) return null
  return hasPlus ? `+${digits}` : digits
}

function suggestHttpLabel(parsed: URL): string | null {
  const host = parsed.hostname.toLowerCase()
  if (host.includes('docs.google.com') && parsed.pathname.includes('/spreadsheets/')) {
    return 'Google Sheets'
  }
  if (host.includes('drive.google.com')) return 'Google Drive'
  if (host.includes('docs.google.com')) return 'Document'
  if (host.includes('figma.com')) return 'Figma'
  if (host.includes('github.com') || host.includes('gitlab.com')) return 'GitHub'
  if (host.includes('youtube.com') || host.includes('youtu.be') || host.includes('loom.com')) {
    return 'Video'
  }
  if (host.includes('wa.me') || host.includes('whatsapp.com')) return 'WhatsApp'
  return null
}

/**
 * Validates and normalizes a card/board link target.
 * Supports:
 * - http:// and https:// URLs
 * - Phone numbers: tel:+218..., call:+218..., callm:+218..., phone:+218..., or raw +218 91-0646554
 * - Emails: mailto:user@domain.com or raw user@domain.com
 * Rejects dangerous or unsupported schemes (javascript:, data:, ftp:, etc.).
 */
export function normalizeCardLinkUrl(raw: string): NormalizedCardLink | null {
  const cleaned = cleanInput(raw)
  if (!cleaned || cleaned.length > 2048) return null

  // 1. Explicit tel / call / callto / callm / phone prefix
  const telPrefixMatch = /^(?:tel|call|callto|callm|phone)\s*:\s*(.+)$/i.exec(cleaned)
  if (telPrefixMatch) {
    const phone = normalizePhoneDigits(telPrefixMatch[1])
    if (!phone) return null
    return {
      kind: 'tel',
      url: `tel:${phone}`,
      display: phone,
      suggestedLabel: 'Phone',
    }
  }

  // 2. Explicit mailto: prefix
  const mailtoPrefixMatch = /^mailto\s*:\s*(.+)$/i.exec(cleaned)
  if (mailtoPrefixMatch) {
    const address = mailtoPrefixMatch[1].split('?')[0].trim()
    if (!EMAIL_PATTERN.test(address)) return null
    return {
      kind: 'mailto',
      url: `mailto:${address}`,
      display: address,
      suggestedLabel: 'Email',
    }
  }

  // 3. Raw email address (no scheme)
  if (!cleaned.includes('://') && EMAIL_PATTERN.test(cleaned)) {
    return {
      kind: 'mailto',
      url: `mailto:${cleaned}`,
      display: cleaned,
      suggestedLabel: 'Email',
    }
  }

  // 4. Raw phone number (no scheme)
  if (!cleaned.includes(':')) {
    const phone = normalizePhoneDigits(cleaned)
    if (phone) {
      return {
        kind: 'tel',
        url: `tel:${phone}`,
        display: phone,
        suggestedLabel: 'Phone',
      }
    }
  }

  // 5. Strict http:// or https:// URL
  try {
    const parsed = new URL(cleaned)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return {
        kind: 'http',
        url: cleaned,
        display: parsed.hostname,
        suggestedLabel: suggestHttpLabel(parsed),
      }
    }
    return null
  } catch {
    return null
  }
}

export function isSafeCardLinkUrl(url: string): boolean {
  return normalizeCardLinkUrl(url) !== null
}

export function getCardLinkKind(url: string): CardLinkKind {
  const lower = url.trim().toLowerCase()
  if (lower.startsWith('tel:')) return 'tel'
  if (lower.startsWith('mailto:')) return 'mailto'
  return 'http'
}

export function formatCardLinkDisplay(url: string): string {
  const trimmed = url.trim()
  if (trimmed.toLowerCase().startsWith('tel:')) return trimmed.slice(4)
  if (trimmed.toLowerCase().startsWith('mailto:')) return trimmed.slice(7)
  return trimmed
}
