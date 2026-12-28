import { describe, expect, it } from 'vitest'
import {
  bytesToHex,
  generateToken,
  hashPassword,
  hexToBytes,
  sha256Hex,
  timingSafeEqualBytes,
  verifyPassword,
} from '@server/security/crypto'

describe('server/security/crypto', () => {
  describe('PBKDF2 password hashing and verification', () => {
    it('hashes and verifies a valid password', async () => {
      const hash = await hashPassword('Correct-Horse-Battery-Staple-42!')
      expect(hash).toMatch(/^pbkdf2_sha256\$100000\$[0-9a-f]{32}\$[0-9a-f]{64}$/)
      await expect(verifyPassword('Correct-Horse-Battery-Staple-42!', hash)).resolves.toBe(true)
    })

    it('supports Unicode passwords and rejects wrong passwords', async () => {
      const hash = await hashPassword('مرحبا-Kanban-🔑')
      await expect(verifyPassword('مرحبا-Kanban-🔑', hash)).resolves.toBe(true)
      await expect(verifyPassword('مرحبا-Kanban-🔒', hash)).resolves.toBe(false)
      await expect(verifyPassword('', hash)).resolves.toBe(false)
    })

    it('generates unique salts for identical passwords', async () => {
      const [h1, h2] = await Promise.all([
        hashPassword('same-password'),
        hashPassword('same-password'),
      ])
      expect(h1).not.toBe(h2)
      expect(h1.split('$')[2]).not.toBe(h2.split('$')[2])
      await expect(verifyPassword('same-password', h1)).resolves.toBe(true)
      await expect(verifyPassword('same-password', h2)).resolves.toBe(true)
    })

    it('rejects malformed, unsupported, or out-of-bounds stored hashes safely', async () => {
      const invalidHashes = [
        '',
        'not-a-hash',
        'pbkdf2_sha256$100000$001122',
        'pbkdf2_sha256$100000$001122$334455$extra',
        'bcrypt$100000$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff',
        'pbkdf2_sha256$0$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff',
        'pbkdf2_sha256$-10$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff',
        'pbkdf2_sha256$1000001$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff',
        'pbkdf2_sha256$abc$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff',
        'pbkdf2_sha256$1000$zzzz$00112233445566778899aabbccddeeff',
        'pbkdf2_sha256$1000$00112233$abc', // odd-length hex
        'pbkdf2_sha256$1000$00112233$',
      ]

      for (const bad of invalidHashes) {
        await expect(verifyPassword('any-password', bad)).resolves.toBe(false)
      }
    })
  })

  describe('timingSafeEqualBytes', () => {
    it('returns true for identical byte arrays including empty arrays', () => {
      expect(timingSafeEqualBytes(new Uint8Array([]), new Uint8Array([]))).toBe(true)
      expect(
        timingSafeEqualBytes(new Uint8Array([1, 2, 3, 255]), new Uint8Array([1, 2, 3, 255]))
      ).toBe(true)
    })

    it('returns false when any byte or length differs', () => {
      expect(
        timingSafeEqualBytes(new Uint8Array([0, 2, 3]), new Uint8Array([1, 2, 3]))
      ).toBe(false)
      expect(
        timingSafeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))
      ).toBe(false)
      expect(
        timingSafeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3, 0]))
      ).toBe(false)
      expect(timingSafeEqualBytes(new Uint8Array([0]), new Uint8Array([]))).toBe(false)
    })
  })

  describe('hex conversion helpers', () => {
    it('round-trips arbitrary bytes and rejects invalid hex', () => {
      const sample = new Uint8Array([0, 1, 15, 16, 127, 128, 254, 255])
      const hex = bytesToHex(sample)
      expect(hex).toBe('00010f107f80feff')
      expect(hexToBytes(hex)).toEqual(sample)
      expect(hexToBytes('AABB')).toEqual(new Uint8Array([0xaa, 0xbb]))

      expect(hexToBytes('')).toBeNull()
      expect(hexToBytes('abc')).toBeNull()
      expect(hexToBytes('zz')).toBeNull()
    })
  })

  describe('generateToken', () => {
    it('produces hex tokens of requested byte length with unique entropy', () => {
      const defaultToken = generateToken()
      expect(defaultToken).toMatch(/^[0-9a-f]{64}$/)

      const shortToken = generateToken(16)
      expect(shortToken).toMatch(/^[0-9a-f]{32}$/)

      const samples = new Set(Array.from({ length: 50 }, () => generateToken(32)))
      expect(samples.size).toBe(50)
    })
  })

  describe('sha256Hex', () => {
    it('matches standard SHA-256 test vectors', async () => {
      await expect(sha256Hex('')).resolves.toBe(
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
      )
      await expect(sha256Hex('abc')).resolves.toBe(
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
      )
    })
  })
})
