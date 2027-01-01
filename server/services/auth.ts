import type { AdminOtpItem, User, UserApiToken, UserRole } from '../../shared/contracts'
import type { SqlDriver, SqlParam } from '../db/sql-driver'
import {
  generateToken,
  hashPassword,
  hexToBytes,
  sha256Hex,
  timingSafeEqualBytes,
  verifyPassword,
} from '../security/crypto'
import { sendPushToUsers, type WebPushEnv } from './web-push'

export const SESSION_COOKIE_NAME = 'kt_session'
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30 // 30 days
const API_TOKEN_DEFAULT_DAYS = 30
const API_TOKEN_PREFIX = 'kt_u_'
const OTP_TTL_MS = 15 * 60 * 1000 // 15 minutes
const OTP_MAX_ATTEMPTS = 5
const FORGOT_PASSWORD_COOLDOWN_MS = 60 * 1000 // 60 seconds
const FORGOT_PASSWORD_WINDOW_MS = 15 * 60 * 1000 // 15 minutes
const FORGOT_PASSWORD_MAX_REQUESTS = 3

// Valid PBKDF2-SHA256 hash format used when an identifier does not exist to equalize login timing.
const DUMMY_PASSWORD_HASH =
  'pbkdf2_sha256$100000$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'

export type AuthErrorCode =
  | 'EMAIL_EXISTS'
  | 'PHONE_EXISTS'
  | 'INVALID_CREDENTIALS'
  | 'INVALID_INPUT'
  | 'ACCOUNT_LOCKED'
  | 'NOT_FOUND'
  | 'NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INVALID_OTP'
  | 'OTP_EXPIRED'
  | 'OTP_CONSUMED'
  | 'OTP_TOO_MANY_ATTEMPTS'
  | 'OTP_NOT_FOUND'
  | 'RATE_LIMITED'

export class AuthError extends Error {
  readonly code: AuthErrorCode
  readonly status: number
  readonly retryAfterSeconds?: number

  constructor(
    code: AuthErrorCode,
    message: string,
    status: number,
    retryAfterSeconds?: number
  ) {
    super(message)
    this.name = 'AuthError'
    this.code = code
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export interface RegisterInput {
  email: string
  name: string
  password: string
  phone?: string | null
}

export interface RequestOtpInput {
  email: string
  name: string
  phone: string
  password: string
}

export interface VerifyOtpInput {
  request_id: string
  code: string
}

export interface LoginInput {
  email?: string
  identifier?: string
  password: string
}

export type RequestOtpResult =
  | { status: 'bootstrapped'; user: User; rawToken: string }
  | { status: 'otp_sent'; request_id: string; expires_at: string; message: string }

interface UserRow {
  id: string
  email: string
  name: string
  phone: string | null
  phone_verified: number | boolean | null
  password_hash: string
  role: UserRole
  locked_at: string | null
  created_at: string
}

interface SessionUserRow {
  session_id: string
  expires_at: string
  user_id: string
  email: string
  name: string
  phone: string | null
  phone_verified: number | boolean | null
  role: UserRole
  locked_at: string | null
  created_at: string
}

interface ApiTokenUserRow {
  token_id: string
  agent_name: string
  expires_at: string
  revoked_at: string | null
  user_id: string
  email: string
  name: string
  phone: string | null
  phone_verified: number | boolean | null
  role: UserRole
  locked_at: string | null
  created_at: string
}

interface OtpRequestRow {
  id: string
  phone: string
  email: string
  name: string
  password_hash: string
  code_hash: string
  admin_code: string
  purpose: string
  attempts: number | string
  expires_at: string
  consumed_at: string | null
  created_at: string
}

function normalizePhone(phone: string | null | undefined): string | null {
  if (!phone) return null
  const cleaned = phone.trim().replace(/[\s()-]+/g, '')
  return cleaned.length > 0 ? cleaned : null
}

function mapUser(row: {
  id: string
  email: string
  name: string
  phone: string | null
  phone_verified: number | boolean | null
  role: UserRole
  locked_at?: string | null
  created_at: string
}): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    phone: row.phone ?? null,
    phone_verified: Boolean(Number(row.phone_verified ?? 0)),
    role: row.role,
    locked_at: row.locked_at ?? null,
    created_at: row.created_at,
  }
}

function generateSixDigitOtp(): string {
  const max = 1_000_000
  const limit = Math.floor(0x1_0000_0000 / max) * max
  const buf = new Uint32Array(1)
  let value = 0
  do {
    crypto.getRandomValues(buf)
    value = buf[0]
  } while (value >= limit)
  return String(value % max).padStart(6, '0')
}

export class AuthService {
  constructor(private readonly db: SqlDriver) {}

  async countUsers(): Promise<number> {
    const row = await this.db.queryOne<{ total: number | string }>(
      'SELECT COUNT(*) AS total FROM users'
    )
    return Number(row?.total ?? 0)
  }

  async register(input: RegisterInput): Promise<{ user: User; rawToken: string }>
  async register(
    email: string,
    name: string,
    password: string,
    phone?: string | null
  ): Promise<{ user: User; rawToken: string }>
  async register(
    emailOrInput: string | RegisterInput,
    nameArg?: string,
    passwordArg?: string,
    phoneArg?: string | null
  ): Promise<{ user: User; rawToken: string }> {
    const input: RegisterInput =
      typeof emailOrInput === 'string'
        ? {
            email: emailOrInput,
            name: nameArg ?? '',
            password: passwordArg ?? '',
            phone: phoneArg ?? null,
          }
        : emailOrInput

    const normalizedEmail = input.email.trim().toLowerCase()
    const normalizedName = input.name.trim()
    const normalizedPhone = normalizePhone(input.phone)

    await this.assertEmailAndPhoneAvailable(normalizedEmail, normalizedPhone)

    const isFirstUser = (await this.countUsers()) === 0
    const role: UserRole = isFirstUser ? 'admin' : 'user'
    const phoneVerifiedInt = isFirstUser && normalizedPhone ? 1 : 0

    const now = new Date().toISOString()
    const userId = crypto.randomUUID()
    const passwordHash = await hashPassword(input.password)

    try {
      await this.db.execute(
        `INSERT INTO users (id, email, name, phone, phone_verified, password_hash, role, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          userId,
          normalizedEmail,
          normalizedName,
          normalizedPhone,
          phoneVerifiedInt,
          passwordHash,
          role,
          now,
        ]
      )
    } catch (err) {
      throw mapUniqueConflict(err) ?? err
    }

    const rawToken = await this.createSession(userId, now)
    const user: User = {
      id: userId,
      email: normalizedEmail,
      name: normalizedName,
      phone: normalizedPhone,
      phone_verified: Boolean(phoneVerifiedInt),
      role,
      created_at: now,
    }

    return { user, rawToken }
  }

  async requestRegistrationOtp(
    input: RequestOtpInput,
    env?: { ADMIN_OTP_WEBHOOK_URL?: string }
  ): Promise<RequestOtpResult> {
    const normalizedEmail = input.email.trim().toLowerCase()
    const normalizedName = input.name.trim()
    const normalizedPhone = normalizePhone(input.phone)

    if (!normalizedPhone) {
      throw new AuthError('INVALID_CREDENTIALS', 'A valid phone number is required.', 400)
    }

    await this.assertEmailAndPhoneAvailable(normalizedEmail, normalizedPhone)

    // First-user Admin Bootstrap: immediately create verified admin account
    if ((await this.countUsers()) === 0) {
      const now = new Date().toISOString()
      const userId = crypto.randomUUID()
      const passwordHash = await hashPassword(input.password)

      try {
        await this.db.execute(
          `INSERT INTO users (id, email, name, phone, phone_verified, password_hash, role, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [userId, normalizedEmail, normalizedName, normalizedPhone, 1, passwordHash, 'admin', now]
        )
      } catch (err) {
        throw mapUniqueConflict(err) ?? err
      }

      const rawToken = await this.createSession(userId, now)
      const user: User = {
        id: userId,
        email: normalizedEmail,
        name: normalizedName,
        phone: normalizedPhone,
        phone_verified: true,
        role: 'admin',
        created_at: now,
      }

      return { status: 'bootstrapped', user, rawToken }
    }

    // Subsequent employee accounts require admin-mediated 6-digit OTP
    const code = generateSixDigitOtp()
    const passwordHash = await hashPassword(input.password)
    const codeHash = await sha256Hex(code)
    const now = new Date().toISOString()
    const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString()
    const requestId = crypto.randomUUID()

    await this.db.execute(
      `INSERT INTO otp_requests
        (id, phone, email, name, password_hash, code_hash, admin_code, purpose, attempts, expires_at, consumed_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      [
        requestId,
        normalizedPhone,
        normalizedEmail,
        normalizedName,
        passwordHash,
        codeHash,
        code,
        'register',
        0,
        expiresAt,
        now,
      ]
    )

    console.log(
      JSON.stringify({
        level: 'info',
        event: 'admin_otp_issued',
        phone: normalizedPhone,
        email: normalizedEmail,
        name: normalizedName,
        code,
        expires_at: expiresAt,
      })
    )

    const webhookUrl = env?.ADMIN_OTP_WEBHOOK_URL?.trim()
    if (webhookUrl) {
      try {
        await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            text: `KanbanThing verification code for ${normalizedName} (${normalizedPhone} / ${normalizedEmail}): ${code} (expires ${expiresAt})`,
            phone: normalizedPhone,
            email: normalizedEmail,
            name: normalizedName,
            code,
            expires_at: expiresAt,
          }),
          signal: AbortSignal.timeout(3000),
        })
      } catch {
        // Best-effort webhook delivery; never break OTP issuance
      }
    }

    return {
      status: 'otp_sent',
      request_id: requestId,
      expires_at: expiresAt,
      message:
        'Verification code sent to administrator. Ask your admin for the 6-digit code to complete sign up.',
    }
  }

  async verifyRegistrationOtp(
    input: VerifyOtpInput
  ): Promise<{ user: User; rawToken: string }> {
    const row = await this.db.queryOne<OtpRequestRow>(
      `SELECT id, phone, email, name, password_hash, code_hash, admin_code, purpose, attempts, expires_at, consumed_at, created_at
       FROM otp_requests
       WHERE id = ?`,
      [input.request_id]
    )

    if (!row) {
      throw new AuthError('OTP_NOT_FOUND', 'Verification request not found.', 400)
    }

    if (row.consumed_at !== null) {
      throw new AuthError('OTP_CONSUMED', 'This verification code has already been used.', 400)
    }

    if (Date.parse(row.expires_at) <= Date.now()) {
      throw new AuthError(
        'OTP_EXPIRED',
        'This verification code has expired. Please request a new one.',
        400
      )
    }

    if (Number(row.attempts) >= OTP_MAX_ATTEMPTS) {
      throw new AuthError(
        'OTP_TOO_MANY_ATTEMPTS',
        'Too many invalid attempts. Please request a new verification code.',
        400
      )
    }

    const candidateHash = await sha256Hex(input.code.trim())
    const candidateBytes = hexToBytes(candidateHash)
    const expectedBytes = hexToBytes(row.code_hash)
    const valid =
      candidateBytes !== null &&
      expectedBytes !== null &&
      timingSafeEqualBytes(candidateBytes, expectedBytes)

    if (!valid) {
      await this.db.execute(
        'UPDATE otp_requests SET attempts = attempts + 1 WHERE id = ? AND consumed_at IS NULL',
        [row.id]
      )
      throw new AuthError('INVALID_OTP', 'Invalid verification code.', 400)
    }

    await this.assertEmailAndPhoneAvailable(row.email, row.phone)

    const now = new Date().toISOString()
    const consumed = await this.db.execute(
      'UPDATE otp_requests SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND attempts < ?',
      [now, row.id, OTP_MAX_ATTEMPTS]
    )
    if (consumed.changes === 0) {
      throw new AuthError('OTP_CONSUMED', 'This verification code has already been used.', 400)
    }

    const userId = crypto.randomUUID()
    try {
      await this.db.execute(
        `INSERT INTO users (id, email, name, phone, phone_verified, password_hash, role, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [userId, row.email, row.name, row.phone, 1, row.password_hash, 'user', now]
      )
    } catch (err) {
      throw mapUniqueConflict(err) ?? err
    }

    const rawToken = await this.createSession(userId, now)
    const user: User = {
      id: userId,
      email: row.email,
      name: row.name,
      phone: row.phone,
      phone_verified: true,
      role: 'user',
      created_at: now,
    }

    return { user, rawToken }
  }

  async login(input: LoginInput): Promise<{ user: User; rawToken: string }>
  async login(identifier: string, password: string): Promise<{ user: User; rawToken: string }>
  async login(
    identifierOrInput: string | LoginInput,
    passwordArg?: string
  ): Promise<{ user: User; rawToken: string }> {
    const input: LoginInput =
      typeof identifierOrInput === 'string'
        ? { identifier: identifierOrInput, password: passwordArg ?? '' }
        : identifierOrInput

    const rawIdentifier = (input.identifier ?? input.email ?? '').trim()
    const normalizedEmail = rawIdentifier.toLowerCase()
    const normalizedPhone = normalizePhone(rawIdentifier) ?? ''

    const row = await this.db.queryOne<UserRow>(
      `SELECT id, email, name, phone, phone_verified, password_hash, role, locked_at, created_at
       FROM users
       WHERE LOWER(email) = ? OR (phone IS NOT NULL AND phone = ?)`,
      [normalizedEmail, normalizedPhone]
    )

    if (!row) {
      // Equalize timing to avoid leaking whether an email or phone is registered.
      await verifyPassword(input.password, DUMMY_PASSWORD_HASH)
      throw new AuthError('INVALID_CREDENTIALS', 'Invalid email/phone or password.', 401)
    }

    const valid = await verifyPassword(input.password, row.password_hash)
    if (!valid) {
      throw new AuthError('INVALID_CREDENTIALS', 'Invalid email/phone or password.', 401)
    }

    if (row.locked_at) {
      throw new AuthError('ACCOUNT_LOCKED', 'This account has been locked by an administrator.', 403)
    }

    const now = new Date().toISOString()
    const rawToken = await this.createSession(row.id, now)
    return { user: mapUser(row), rawToken }
  }

  async listAdminOtps(actor: User): Promise<AdminOtpItem[]> {
    if (actor.role !== 'admin') {
      throw new AuthError('FORBIDDEN', 'Admin access required.', 403)
    }

    const rows = await this.db.query<{
      id: string
      phone: string
      email: string
      name: string
      admin_code: string
      purpose: string
      expires_at: string
      consumed_at: string | null
      created_at: string
    }>(
      `SELECT id, phone, email, name, admin_code, purpose, expires_at, consumed_at, created_at
       FROM otp_requests
       WHERE purpose != 'password_reset_email'
       ORDER BY created_at DESC
       LIMIT 30`
    )

    return rows.map((row) => ({
      id: row.id,
      phone: row.phone,
      email: row.email,
      name: row.name,
      code: row.admin_code,
      purpose:
        row.purpose === 'login'
          ? 'login'
          : row.purpose === 'password_reset'
            ? 'password_reset'
            : 'register',
      expires_at: row.expires_at,
      consumed_at: row.consumed_at,
      created_at: row.created_at,
    }))
  }

  async requestPasswordReset(
    input: { identifier: string },
    env?: WebPushEnv & {
      ADMIN_OTP_WEBHOOK_URL?: string
      PASSWORD_RESET_EMAIL_ENABLED?: string
      RESEND_API_KEY?: string
      EMAIL_FROM?: string
      APP_BASE_URL?: string
    }
  ): Promise<{
    status: 'otp_sent' | 'email_sent'
    request_id?: string
    expires_at: string
    message: string
  }> {
    const raw = input.identifier.trim()
    const normalizedEmail = raw.toLowerCase()
    const normalizedPhone = normalizePhone(raw)
    const nowMs = Date.now()
    const now = new Date(nowMs).toISOString()
    const windowStart = new Date(nowMs - FORGOT_PASSWORD_WINDOW_MS).toISOString()

    // Rate-limit check per identifier (persisted in DB across Worker isolates)
    const recent = normalizedPhone
      ? await this.db.query<{ created_at: string }>(
          `SELECT created_at
           FROM otp_requests
           WHERE purpose IN ('password_reset', 'password_reset_email')
             AND (email = ? OR phone = ?)
             AND created_at >= ?
           ORDER BY created_at DESC`,
          [normalizedEmail, normalizedPhone, windowStart]
        )
      : await this.db.query<{ created_at: string }>(
          `SELECT created_at
           FROM otp_requests
           WHERE purpose IN ('password_reset', 'password_reset_email')
             AND email = ?
             AND created_at >= ?
           ORDER BY created_at DESC`,
          [normalizedEmail, windowStart]
        )

    if (recent.length > 0) {
      const latestMs = Date.parse(recent[0].created_at)
      if (Number.isFinite(latestMs) && nowMs - latestMs < FORGOT_PASSWORD_COOLDOWN_MS) {
        const retryAfter = Math.max(
          1,
          Math.ceil((FORGOT_PASSWORD_COOLDOWN_MS - (nowMs - latestMs)) / 1000)
        )
        throw new AuthError(
          'RATE_LIMITED',
          `Please wait ${retryAfter}s before requesting another password reset.`,
          429,
          retryAfter
        )
      }
      if (recent.length >= FORGOT_PASSWORD_MAX_REQUESTS) {
        const oldestMs = Date.parse(recent[recent.length - 1].created_at)
        const retryAfter = Number.isFinite(oldestMs)
          ? Math.max(1, Math.ceil((FORGOT_PASSWORD_WINDOW_MS - (nowMs - oldestMs)) / 1000))
          : 900
        throw new AuthError(
          'RATE_LIMITED',
          'Too many password reset requests. Please try again later.',
          429,
          retryAfter
        )
      }
    }

    const emailEnabled =
      env?.PASSWORD_RESET_EMAIL_ENABLED === 'true' &&
      Boolean(env?.RESEND_API_KEY?.trim() && env?.EMAIL_FROM?.trim())

    const userRow = normalizedPhone
      ? await this.db.queryOne<UserRow>(
          `SELECT id, email, name, phone, phone_verified, password_hash, role, created_at, locked_at
           FROM users
           WHERE email = ? OR phone = ?`,
          [normalizedEmail, normalizedPhone]
        )
      : await this.db.queryOne<UserRow>(
          `SELECT id, email, name, phone, phone_verified, password_hash, role, created_at, locked_at
           FROM users
           WHERE email = ?`,
          [normalizedEmail]
        )

    const expiresAt = new Date(nowMs + OTP_TTL_MS).toISOString()

    // Equalize response when user does not exist or is locked (prevent account enumeration)
    if (!userRow || userRow.locked_at) {
      return emailEnabled
        ? {
            status: 'email_sent',
            expires_at: expiresAt,
            message: 'If an account matches, a password reset link has been sent to your email.',
          }
        : {
            status: 'otp_sent',
            request_id: crypto.randomUUID(),
            expires_at: expiresAt,
            message:
              'If an account matches, a password reset code has been sent to the workspace administrator.',
          }
    }

    const requestId = crypto.randomUUID()

    if (emailEnabled) {
      const rawToken = generateToken(32)
      const tokenHash = await sha256Hex(rawToken)
      await this.db.execute(
        `INSERT INTO otp_requests
          (id, phone, email, name, password_hash, code_hash, admin_code, purpose, attempts, expires_at, consumed_at, created_at)
         VALUES (?, ?, ?, ?, '', ?, '', 'password_reset_email', 0, ?, NULL, ?)`,
        [
          requestId,
          userRow.phone ?? '',
          userRow.email,
          userRow.name,
          tokenHash,
          expiresAt,
          now,
        ]
      )

      const baseUrl = env?.APP_BASE_URL?.trim() || 'https://kanban.sanad.id.ly'
      const resetUrl = `${baseUrl.replace(/\/$/, '')}/?reset_token=${encodeURIComponent(rawToken)}`
      try {
        await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env!.RESEND_API_KEY!.trim()}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: env!.EMAIL_FROM!.trim(),
            to: [userRow.email],
            subject: 'WingKanban Password Reset',
            text: `Reset your WingKanban password using this link (expires at ${expiresAt}):\n\n${resetUrl}`,
          }),
          signal: AbortSignal.timeout(5000),
        })
      } catch {
        // Best-effort email delivery
      }

      return {
        status: 'email_sent',
        expires_at: expiresAt,
        message: 'If an account matches, a password reset link has been sent to your email.',
      }
    }

    // Default: Admin-mediated 6-digit OTP
    const code = generateSixDigitOtp()
    const codeHash = await sha256Hex(code)
    await this.db.execute(
      `INSERT INTO otp_requests
        (id, phone, email, name, password_hash, code_hash, admin_code, purpose, attempts, expires_at, consumed_at, created_at)
       VALUES (?, ?, ?, ?, '', ?, ?, 'password_reset', 0, ?, NULL, ?)`,
      [
        requestId,
        userRow.phone ?? '',
        userRow.email,
        userRow.name,
        codeHash,
        code,
        expiresAt,
        now,
      ]
    )

    console.log(
      JSON.stringify({
        level: 'info',
        event: 'admin_password_reset_otp_issued',
        phone: userRow.phone,
        email: userRow.email,
        name: userRow.name,
        code,
        expires_at: expiresAt,
      })
    )

    const webhookUrl = env?.ADMIN_OTP_WEBHOOK_URL?.trim()
    if (webhookUrl) {
      try {
        await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            text: `KanbanThing password reset code for ${userRow.name} (${userRow.email}): ${code} (expires ${expiresAt})`,
            phone: userRow.phone,
            email: userRow.email,
            name: userRow.name,
            code,
            purpose: 'password_reset',
            expires_at: expiresAt,
          }),
          signal: AbortSignal.timeout(3000),
        })
      } catch {
        // Best-effort webhook delivery
      }
    }

    const adminRows = await this.db.query<{ id: string }>(
      `SELECT id FROM users WHERE role = 'admin' AND locked_at IS NULL`
    )
    if (adminRows.length > 0) {
      await sendPushToUsers(
        this.db,
        env,
        adminRows.map((a) => a.id),
        {
          title: 'WingKanban · Password Reset OTP',
          body: `${userRow.name} (${userRow.email}) requested a password reset code: ${code}`,
          url: '/',
          tag: `password-reset-${requestId}`,
        }
      ).catch(() => {})
    }

    return {
      status: 'otp_sent',
      request_id: requestId,
      expires_at: expiresAt,
      message:
        'Password reset code sent to workspace administrator. Ask your admin for the 6-digit code.',
    }
  }

  async resetPassword(input: {
    request_id?: string
    code?: string
    token?: string
    new_password: string
  }): Promise<{ user: User; rawToken: string }> {
    let row: OtpRequestRow | null = null
    let secretCandidate = ''

    if (input.token) {
      secretCandidate = input.token.trim()
      const tokenHash = await sha256Hex(secretCandidate)
      row = await this.db.queryOne<OtpRequestRow>(
        `SELECT id, phone, email, name, password_hash, code_hash, admin_code, purpose, attempts, expires_at, consumed_at, created_at
         FROM otp_requests
         WHERE purpose = 'password_reset_email' AND code_hash = ?`,
        [tokenHash]
      )
    } else if (input.request_id && input.code) {
      secretCandidate = input.code.trim()
      row = await this.db.queryOne<OtpRequestRow>(
        `SELECT id, phone, email, name, password_hash, code_hash, admin_code, purpose, attempts, expires_at, consumed_at, created_at
         FROM otp_requests
         WHERE id = ? AND purpose = 'password_reset'`,
        [input.request_id]
      )
    }

    if (!row) {
      throw new AuthError('OTP_NOT_FOUND', 'Reset request not found or invalid.', 400)
    }
    if (row.consumed_at !== null) {
      throw new AuthError('OTP_CONSUMED', 'This reset code has already been used.', 400)
    }
    if (Date.parse(row.expires_at) <= Date.now()) {
      throw new AuthError('OTP_EXPIRED', 'This reset code has expired. Request a new one.', 400)
    }
    if (Number(row.attempts) >= OTP_MAX_ATTEMPTS) {
      throw new AuthError(
        'OTP_TOO_MANY_ATTEMPTS',
        'Too many invalid attempts. Please request a new reset code.',
        400
      )
    }

    const candidateHash = await sha256Hex(secretCandidate)
    const candidateBytes = hexToBytes(candidateHash)
    const expectedBytes = hexToBytes(row.code_hash)
    const valid =
      candidateBytes !== null &&
      expectedBytes !== null &&
      timingSafeEqualBytes(candidateBytes, expectedBytes)

    if (!valid) {
      await this.db.execute(
        'UPDATE otp_requests SET attempts = attempts + 1 WHERE id = ? AND consumed_at IS NULL',
        [row.id]
      )
      throw new AuthError('INVALID_OTP', 'Invalid verification code.', 400)
    }

    const userRow = await this.db.queryOne<UserRow>(
      `SELECT id, email, name, phone, phone_verified, password_hash, role, created_at, locked_at
       FROM users
       WHERE email = ?`,
      [row.email]
    )
    if (!userRow) {
      throw new AuthError('NOT_FOUND', 'Account not found.', 404)
    }
    if (userRow.locked_at) {
      throw new AuthError('ACCOUNT_LOCKED', 'This account has been locked by an administrator.', 403)
    }

    const now = new Date().toISOString()
    const consumed = await this.db.execute(
      'UPDATE otp_requests SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND attempts < ?',
      [now, row.id, OTP_MAX_ATTEMPTS]
    )
    if (consumed.changes === 0) {
      throw new AuthError('OTP_CONSUMED', 'This reset code has already been used.', 400)
    }

    const newHash = await hashPassword(input.new_password)
    await this.db.execute('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, userRow.id])
    await this.db.execute('DELETE FROM sessions WHERE user_id = ?', [userRow.id])

    const rawToken = await this.createSession(userRow.id, now)
    return {
      user: {
        id: userRow.id,
        email: userRow.email,
        name: userRow.name,
        phone: userRow.phone,
        phone_verified: Boolean(userRow.phone_verified),
        role: userRow.role,
        created_at: userRow.created_at,
      },
      rawToken,
    }
  }

  async getSessionAuthState(
    rawToken: string | null | undefined
  ): Promise<{ status: 'ok'; user: User } | { status: 'locked' } | { status: 'unauthenticated' }> {
    if (!rawToken || rawToken.trim().length === 0) {
      return { status: 'unauthenticated' }
    }

    const tokenHash = await sha256Hex(rawToken)
    const row = await this.db.queryOne<SessionUserRow>(
      `SELECT
        s.id AS session_id,
        s.expires_at AS expires_at,
        u.id AS user_id,
        u.email AS email,
        u.name AS name,
        u.phone AS phone,
        u.phone_verified AS phone_verified,
        u.role AS role,
        u.locked_at AS locked_at,
        u.created_at AS created_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`,
      [tokenHash]
    )

    if (!row) {
      return { status: 'unauthenticated' }
    }

    if (Date.parse(row.expires_at) <= Date.now()) {
      await this.db.execute('DELETE FROM sessions WHERE id = ?', [row.session_id])
      return { status: 'unauthenticated' }
    }

    if (row.locked_at) {
      return { status: 'locked' }
    }

    return {
      status: 'ok',
      user: mapUser({
        id: row.user_id,
        email: row.email,
        name: row.name,
        phone: row.phone,
        phone_verified: row.phone_verified,
        role: row.role,
        locked_at: row.locked_at,
        created_at: row.created_at,
      }),
    }
  }

  async getSessionUser(rawToken: string | null | undefined): Promise<User | null> {
    const state = await this.getSessionAuthState(rawToken)
    return state.status === 'ok' ? state.user : null
  }

  async createUserApiToken(
    userId: string,
    input: { agent_name: string; label?: string; expires_in_days?: number }
  ): Promise<{ token: UserApiToken; rawToken: string }> {
    const userRow = await this.db.queryOne<{ id: string; locked_at: string | null }>(
      'SELECT id, locked_at FROM users WHERE id = ?',
      [userId]
    )
    if (!userRow) {
      throw new AuthError('NOT_FOUND', 'User not found.', 404)
    }
    if (userRow.locked_at) {
      throw new AuthError('ACCOUNT_LOCKED', 'This account has been locked by an administrator.', 403)
    }

    const agentName = input.agent_name.trim()
    const label = (input.label ?? agentName).trim() || agentName
    const days = Math.max(1, Math.min(30, Math.floor(input.expires_in_days ?? API_TOKEN_DEFAULT_DAYS)))
    const now = new Date()
    const createdAt = now.toISOString()
    const expiresAt = new Date(now.getTime() + days * 86_400_000).toISOString()

    const rawToken = `${API_TOKEN_PREFIX}${generateToken(24)}`
    const tokenHash = await sha256Hex(rawToken)
    const tokenPrefix = rawToken.slice(0, 12)
    const id = crypto.randomUUID()

    await this.db.execute(
      `INSERT INTO user_api_tokens
        (id, user_id, agent_name, label, token_hash, token_prefix, expires_at, last_used_at, revoked_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
      [id, userId, agentName, label, tokenHash, tokenPrefix, expiresAt, createdAt]
    )

    return {
      rawToken,
      token: {
        id,
        user_id: userId,
        agent_name: agentName,
        label,
        token_prefix: tokenPrefix,
        expires_at: expiresAt,
        last_used_at: null,
        revoked_at: null,
        created_at: createdAt,
      },
    }
  }

  async listUserApiTokens(userId: string): Promise<UserApiToken[]> {
    return this.db.query<UserApiToken>(
      `SELECT id, user_id, agent_name, label, token_prefix, expires_at, last_used_at, revoked_at, created_at
       FROM user_api_tokens
       WHERE user_id = ?
       ORDER BY created_at DESC`,
      [userId]
    )
  }

  async renewUserApiToken(userId: string, tokenId: string): Promise<UserApiToken | null> {
    const existing = await this.db.queryOne<UserApiToken>(
      `SELECT id, user_id, agent_name, label, token_prefix, expires_at, last_used_at, revoked_at, created_at
       FROM user_api_tokens
       WHERE id = ? AND user_id = ?`,
      [tokenId, userId]
    )
    if (!existing || existing.revoked_at) return null

    const nextExpiresAt = new Date(Date.now() + API_TOKEN_DEFAULT_DAYS * 86_400_000).toISOString()
    await this.db.execute(
      'UPDATE user_api_tokens SET expires_at = ? WHERE id = ? AND user_id = ?',
      [nextExpiresAt, tokenId, userId]
    )

    return { ...existing, expires_at: nextExpiresAt }
  }

  async revokeUserApiToken(userId: string, tokenId: string): Promise<boolean> {
    const now = new Date().toISOString()
    const res = await this.db.execute(
      'UPDATE user_api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
      [now, tokenId, userId]
    )
    return res.changes > 0
  }

  async authenticateApiToken(
    rawToken: string | null | undefined
  ): Promise<
    | { status: 'ok'; user: User; agentName: string; tokenId: string }
    | { status: 'locked' }
    | { status: 'invalid' }
  > {
    if (!rawToken || rawToken.trim().length === 0) {
      return { status: 'invalid' }
    }

    const tokenHash = await sha256Hex(rawToken.trim())
    const row = await this.db.queryOne<ApiTokenUserRow>(
      `SELECT
        t.id AS token_id,
        t.agent_name AS agent_name,
        t.expires_at AS expires_at,
        t.revoked_at AS revoked_at,
        u.id AS user_id,
        u.email AS email,
        u.name AS name,
        u.phone AS phone,
        u.phone_verified AS phone_verified,
        u.role AS role,
        u.locked_at AS locked_at,
        u.created_at AS created_at
      FROM user_api_tokens t
      INNER JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ?`,
      [tokenHash]
    )

    if (!row || row.revoked_at !== null) {
      return { status: 'invalid' }
    }

    if (Date.parse(row.expires_at) <= Date.now()) {
      return { status: 'invalid' }
    }

    if (row.locked_at) {
      return { status: 'locked' }
    }

    const now = new Date().toISOString()
    await this.db.execute('UPDATE user_api_tokens SET last_used_at = ? WHERE id = ?', [
      now,
      row.token_id,
    ])

    return {
      status: 'ok',
      agentName: row.agent_name,
      tokenId: row.token_id,
      user: mapUser({
        id: row.user_id,
        email: row.email,
        name: row.name,
        phone: row.phone,
        phone_verified: row.phone_verified,
        role: row.role,
        locked_at: row.locked_at,
        created_at: row.created_at,
      }),
    }
  }

  async logout(rawToken: string | null | undefined): Promise<void> {
    if (!rawToken || rawToken.trim().length === 0) {
      return
    }
    const tokenHash = await sha256Hex(rawToken)
    await this.db.execute('DELETE FROM sessions WHERE token_hash = ?', [tokenHash])
  }

  private async assertEmailAndPhoneAvailable(
    normalizedEmail: string,
    normalizedPhone: string | null
  ): Promise<void> {
    const existingEmail = await this.db.queryOne<{ id: string }>(
      'SELECT id FROM users WHERE LOWER(email) = ?',
      [normalizedEmail]
    )
    if (existingEmail) {
      throw new AuthError('EMAIL_EXISTS', 'An account with this email already exists.', 409)
    }

    if (normalizedPhone) {
      const existingPhone = await this.db.queryOne<{ id: string }>(
        'SELECT id FROM users WHERE phone = ?',
        [normalizedPhone]
      )
      if (existingPhone) {
        throw new AuthError(
          'PHONE_EXISTS',
          'An account with this phone number already exists.',
          409
        )
      }
    }
  }

  async updateProfile(
    actor: User,
    input: {
      name?: string
      email?: string
      phone?: string | null
      current_password?: string
      new_password?: string
    }
  ): Promise<User> {
    const existing = await this.db.queryOne<UserRow>(
      `SELECT id, email, name, phone, phone_verified, password_hash, role, created_at
       FROM users WHERE id = ?`,
      [actor.id]
    )
    if (!existing) {
      throw new AuthError('NOT_FOUND', 'User not found.', 404)
    }

    const sets: string[] = []
    const params: SqlParam[] = []

    if (input.name !== undefined) {
      const trimmed = input.name.trim()
      if (!trimmed) {
        throw new AuthError('INVALID_INPUT', 'Full name is required.', 400)
      }
      sets.push('name = ?')
      params.push(trimmed)
    }

    if (input.email !== undefined) {
      const normalizedEmail = input.email.trim().toLowerCase()
      if (!normalizedEmail) {
        throw new AuthError('INVALID_INPUT', 'Email is required.', 400)
      }
      if (normalizedEmail !== existing.email) {
        const dup = await this.db.queryOne<{ id: string }>(
          'SELECT id FROM users WHERE email = ? AND id <> ?',
          [normalizedEmail, actor.id]
        )
        if (dup) {
          throw new AuthError('EMAIL_EXISTS', 'An account with this email already exists.', 409)
        }
        sets.push('email = ?')
        params.push(normalizedEmail)
      }
    }

    if (input.phone !== undefined) {
      const normalizedPhone = normalizePhone(input.phone)
      if (normalizedPhone !== existing.phone) {
        if (normalizedPhone) {
          const dupPhone = await this.db.queryOne<{ id: string }>(
            'SELECT id FROM users WHERE phone = ? AND id <> ?',
            [normalizedPhone, actor.id]
          )
          if (dupPhone) {
            throw new AuthError(
              'PHONE_EXISTS',
              'An account with this phone number already exists.',
              409
            )
          }
        }
        sets.push('phone = ?')
        params.push(normalizedPhone)
      }
    }

    if (input.new_password !== undefined && input.new_password.length > 0) {
      if (input.new_password.length < 8) {
        throw new AuthError('INVALID_INPUT', 'Password must be at least 8 characters.', 400)
      }
      if (!input.current_password) {
        throw new AuthError('INVALID_INPUT', 'Current password is required.', 400)
      }
      const valid = await verifyPassword(input.current_password, existing.password_hash)
      if (!valid) {
        throw new AuthError('INVALID_CREDENTIALS', 'Current password is incorrect.', 401)
      }
      const nextHash = await hashPassword(input.new_password)
      sets.push('password_hash = ?')
      params.push(nextHash)
    }

    if (sets.length > 0) {
      params.push(actor.id)
      try {
        await this.db.execute(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, params)
      } catch (err) {
        const conflict = mapUniqueConflict(err)
        if (conflict) throw conflict
        throw err
      }
    }

    const updated = await this.db.queryOne<UserRow>(
      `SELECT id, email, name, phone, phone_verified, password_hash, role, created_at
       FROM users WHERE id = ?`,
      [actor.id]
    )
    if (!updated) {
      throw new AuthError('NOT_FOUND', 'User not found.', 404)
    }
    return mapUser(updated)
  }

  private async createSession(userId: string, nowIso: string): Promise<string> {
    const rawToken = generateToken(32)
    const tokenHash = await sha256Hex(rawToken)
    const sessionId = crypto.randomUUID()
    const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString()

    await this.db.execute(
      'INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      [sessionId, userId, tokenHash, expiresAt, nowIso]
    )

    return rawToken
  }
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const record = err as { code?: unknown; message?: unknown }
  if (record.code === '23505' || record.code === 'SQLITE_CONSTRAINT_UNIQUE') {
    return true
  }
  const msg = typeof record.message === 'string' ? record.message : ''
  return /unique constraint failed|duplicate key value violates unique constraint/i.test(msg)
}

function mapUniqueConflict(err: unknown): AuthError | null {
  if (!isUniqueConstraintError(err)) return null
  const msg =
    err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string'
      ? (err as { message: string }).message
      : ''
  if (/phone/i.test(msg)) {
    return new AuthError('PHONE_EXISTS', 'An account with this phone number already exists.', 409)
  }
  return new AuthError('EMAIL_EXISTS', 'An account with this email already exists.', 409)
}

function isHttpsRequest(requestUrl: string, forwardedProto?: string | null): boolean {
  if (forwardedProto) {
    const first = forwardedProto.split(',')[0]?.trim().toLowerCase()
    if (first === 'https') return true
  }
  try {
    return new URL(requestUrl).protocol === 'https:'
  } catch {
    return false
  }
}

export function buildSessionCookie(
  rawToken: string,
  requestUrl: string,
  forwardedProto?: string | null
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${rawToken}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ]
  if (isHttpsRequest(requestUrl, forwardedProto)) {
    parts.push('Secure')
  }
  return parts.join('; ')
}

export function buildClearSessionCookie(
  requestUrl: string,
  forwardedProto?: string | null
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=0',
  ]
  if (isHttpsRequest(requestUrl, forwardedProto)) {
    parts.push('Secure')
  }
  return parts.join('; ')
}

export function parseSessionCookie(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null
  const pairs = cookieHeader.split(';')
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=')
    if (eqIndex === -1) continue
    const name = pair.slice(0, eqIndex).trim()
    if (name === SESSION_COOKIE_NAME) {
      const value = pair.slice(eqIndex + 1).trim()
      return value.length > 0 ? value : null
    }
  }
  return null
}
