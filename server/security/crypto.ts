const PBKDF2_PREFIX = 'pbkdf2_sha256'
const PBKDF2_ITERATIONS = 100_000
const SALT_BYTES = 16
const DERIVED_KEY_BITS = 256
const MAX_ALLOWED_ITERATIONS = 1_000_000

const textEncoder = new TextEncoder()

export function bytesToHex(bytes: Uint8Array): string {
  let hex = ''
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0')
  }
  return hex
}

export function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null
  }
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return bytes
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const lengthMatch = a.length === b.length
  const maxLen = Math.max(a.length, b.length)
  let diff = lengthMatch ? 0 : 1
  for (let i = 0; i < maxLen; i++) {
    const byteA = i < a.length ? a[i] : 0
    const byteB = i < b.length ? b[i] : 0
    diff |= byteA ^ byteB
  }
  return diff === 0
}

async function derivePbkdf2(
  password: string,
  salt: Uint8Array,
  iterations: number,
  bits: number
): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  )
  const saltBuffer = new Uint8Array(salt).buffer
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    bits
  )
  return new Uint8Array(derived)
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES))
  const derived = await derivePbkdf2(password, salt, PBKDF2_ITERATIONS, DERIVED_KEY_BITS)
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(derived)}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!stored) return false
  const parts = stored.split('$')
  if (parts.length !== 4) return false

  const [prefix, iterStr, saltHex, hashHex] = parts
  if (prefix !== PBKDF2_PREFIX) return false

  if (!/^\d+$/.test(iterStr)) return false
  const iterations = Number(iterStr)
  if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > MAX_ALLOWED_ITERATIONS) {
    return false
  }

  const salt = hexToBytes(saltHex)
  const expected = hexToBytes(hashHex)
  if (!salt || !expected || expected.length === 0) return false

  const derived = await derivePbkdf2(password, salt, iterations, expected.length * 8)
  return timingSafeEqualBytes(derived, expected)
}

export function generateToken(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength))
  return bytesToHex(bytes)
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(input))
  return bytesToHex(new Uint8Array(digest))
}
