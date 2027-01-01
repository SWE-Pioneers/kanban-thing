import type { SqlDriver } from '../db/sql-driver'

export interface WebPushEnv {
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
  VAPID_SUBJECT?: string
}

export interface WebPushPayload {
  title: string
  body: string
  url: string
  tag?: string
}

interface PushSubRow {
  id: string
  endpoint: string
  p256dh: string
  auth: string
}

const textEncoder = new TextEncoder()

function b64uEncode(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64uDecode(str: string): Uint8Array {
  const norm = str.replace(/-/g, '+').replace(/_/g, '/')
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4))
  const binary = atob(norm + pad)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buf).set(bytes)
  return buf
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

async function hkdfSha256(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  lengthBytes: number
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', toArrayBuffer(ikm), 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: toArrayBuffer(salt), info: toArrayBuffer(info) },
    key,
    lengthBytes * 8
  )
  return new Uint8Array(bits)
}

async function createVapidJwt(
  audience: string,
  subject: string,
  publicKeyB64u: string,
  privateKeyB64u: string
): Promise<string> {
  const pubBytes = b64uDecode(publicKeyB64u)
  if (pubBytes.length !== 65 || pubBytes[0] !== 4) {
    throw new Error('Invalid VAPID_PUBLIC_KEY (expected 65-byte uncompressed P-256 key)')
  }
  const x = b64uEncode(pubBytes.slice(1, 33))
  const y = b64uEncode(pubBytes.slice(33, 65))

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, d: privateKeyB64u },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  )

  const header = b64uEncode(textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600
  const claims = b64uEncode(textEncoder.encode(JSON.stringify({ aud: audience, exp, sub: subject })))
  const unsigned = `${header}.${claims}`

  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signingKey,
      textEncoder.encode(unsigned)
    )
  )
  return `${unsigned}.${b64uEncode(sig)}`
}

export async function encryptWebPushPayload(
  plaintext: Uint8Array,
  p256dhB64u: string,
  authB64u: string
): Promise<Uint8Array> {
  const uaPublic = b64uDecode(p256dhB64u)
  const authSecret = b64uDecode(authB64u)

  const uaKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(uaPublic),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  )

  type SubtleKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>
  const ephemeral = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )) as { publicKey: SubtleKey; privateKey: SubtleKey }
  const asPublic = new Uint8Array(
    (await crypto.subtle.exportKey('raw', ephemeral.publicKey)) as ArrayBuffer
  )
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaKey } as unknown as Parameters<typeof crypto.subtle.deriveBits>[0],
      ephemeral.privateKey,
      256
    )
  )

  const ikm = await hkdfSha256(
    authSecret,
    sharedSecret,
    concatBytes(textEncoder.encode('WebPush: info\0'), uaPublic, asPublic),
    32
  )

  const salt = crypto.getRandomValues(new Uint8Array(16))
  const cek = await hkdfSha256(salt, ikm, textEncoder.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdfSha256(salt, ikm, textEncoder.encode('Content-Encoding: nonce\0'), 12)

  const aesKey = await crypto.subtle.importKey('raw', toArrayBuffer(cek), 'AES-GCM', false, ['encrypt'])
  const padded = concatBytes(plaintext, new Uint8Array([2]))
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: toArrayBuffer(nonce) }, aesKey, toArrayBuffer(padded))
  )

  const rs = new Uint8Array(4)
  new DataView(rs.buffer).setUint32(0, 4096, false)
  const header = concatBytes(salt, rs, new Uint8Array([asPublic.length]), asPublic)
  return concatBytes(header, ciphertext)
}

export function isWebPushConfigured(env?: WebPushEnv): boolean {
  return Boolean(env?.VAPID_PUBLIC_KEY?.trim() && env?.VAPID_PRIVATE_KEY?.trim())
}

export async function sendPushToUsers(
  db: SqlDriver,
  env: WebPushEnv | undefined,
  userIds: string[],
  payload: WebPushPayload
): Promise<void> {
  if (!isWebPushConfigured(env) || userIds.length === 0) return

  const publicKey = env!.VAPID_PUBLIC_KEY!.trim()
  const privateKey = env!.VAPID_PRIVATE_KEY!.trim()
  const subject = env!.VAPID_SUBJECT?.trim() || 'mailto:admin@kanban.sanad.id.ly'

  const uniqueIds = [...new Set(userIds)]
  const placeholders = uniqueIds.map(() => '?').join(', ')
  const subs = await db.query<PushSubRow>(
    `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id IN (${placeholders})`,
    uniqueIds
  )
  if (subs.length === 0) return

  const bodyBytes = textEncoder.encode(JSON.stringify(payload))

  await Promise.allSettled(
    subs.map(async (sub) => {
      try {
        const endpointUrl = new URL(sub.endpoint)
        const audience = `${endpointUrl.protocol}//${endpointUrl.host}`
        const jwt = await createVapidJwt(audience, subject, publicKey, privateKey)
        const encrypted = await encryptWebPushPayload(bodyBytes, sub.p256dh, sub.auth)

        const res = await fetch(sub.endpoint, {
          method: 'POST',
          headers: {
            Authorization: `vapid t=${jwt}, k=${publicKey}`,
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            TTL: '86400',
            Urgency: 'high',
          },
          body: toArrayBuffer(encrypted),
        })

        if (res.status === 404 || res.status === 410) {
          await db.execute('DELETE FROM push_subscriptions WHERE id = ?', [sub.id])
        }
      } catch (err) {
        console.error('Web Push delivery error:', err)
      }
    })
  )
}
