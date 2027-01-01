import { Hono, type Context } from 'hono'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { z } from 'zod'
import {
  addMemberSchema,
  claimBoardSchema,
  createNoteSchema,
  createTagSchema,
  forgotPasswordSchema,
  loginSchema,
  pushSubscriptionSchema,
  pushUnsubscribeSchema,
  registerSchema,
  requestOtpSchema,
  resetPasswordSchema,
  rpcSchemas,
  updateBoardInfoSchema,
  updateNoteSchema,
  updateRolePoliciesSchema,
  updateUserPoliciesSchema,
  verifyOtpSchema,
  visibilityUpdateSchema,
  type AdminUserItem,
  type RpcName,
  type User,
  type WriteResult,
} from '../shared/contracts'
import type { SqlDriver } from './db/sql-driver'
import { createMcpServer } from './mcp/server'
import {
  AuthError,
  AuthService,
  buildClearSessionCookie,
  buildSessionCookie,
  parseSessionCookie,
} from './services/auth'
import { AdminService } from './services/admin'
import { KanbanService } from './services/kanban'
import { getUsageSnapshot } from './services/usage'
import { sha256Hex, timingSafeEqualBytes } from './security/crypto'

export interface AppRuntimeEnv {
  APP_BASE_URL?: string
  CLI_LATEST_VERSION?: string
  CLI_MINIMUM_VERSION?: string
  CLI_MESSAGE?: string
  ADMIN_OTP_WEBHOOK_URL?: string
  USAGE_ALERT_WEBHOOK_URL?: string
  D1_LIMIT_BYTES?: string
  MCP_ADMIN_TOKEN?: string
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
  VAPID_SUBJECT?: string
  PASSWORD_RESET_EMAIL_ENABLED?: string
  RESEND_API_KEY?: string
  EMAIL_FROM?: string
}

type McpAuthContext = {
  actor: User | null
  isAdmin: boolean
  tokenAgentName: string | null
}

export interface CreateAppOptions {
  getDriver: (c: Context) => SqlDriver
  getEnv?: (c: Context) => AppRuntimeEnv
  onBoardMutated?: (
    event: {
      boardId: string
      actorId: string | null
      reason: string
    },
    c: Context
  ) => void | Promise<void>
}

const FALLBACK_CLI_VERSION = '0.1.0'
const UUID_PARAM_SCHEMA = z.string().uuid()
const CLI_VERSION_REGEX = /^\d+\.\d+\.\d+(-[a-z0-9.]+)?$/i

function getCliVersionInfo(env: AppRuntimeEnv) {
  return {
    latest: env.CLI_LATEST_VERSION || FALLBACK_CLI_VERSION,
    minimum: env.CLI_MINIMUM_VERSION || FALLBACK_CLI_VERSION,
    message: env.CLI_MESSAGE || null,
  }
}

function extractDownloadCount(payload: unknown): number {
  const count = (payload as { downloads?: unknown } | null)?.downloads
  return typeof count === 'number' && Number.isFinite(count) && count > 0 ? count : 0
}

async function fetchNpmDownloads(period: 'last-week' | 'last-month'): Promise<number> {
  try {
    const response = await fetch(`https://api.npmjs.org/downloads/point/${period}/kanbanthing`, {
      signal: AbortSignal.timeout(3000),
    })
    if (!response.ok) return 0
    return extractDownloadCount(await response.json())
  } catch {
    return 0
  }
}

async function readJsonBody(c: Context): Promise<{ ok: true; body: unknown } | { ok: false }> {
  const text = await c.req.text()
  if (text.trim().length === 0) {
    return { ok: true, body: {} }
  }
  try {
    return { ok: true, body: JSON.parse(text) as unknown }
  } catch {
    return { ok: false }
  }
}

function statusCodeForWriteResult(result: WriteResult): 200 | 401 | 403 | 404 {
  switch (result) {
    case 'ok':
      return 200
    case 'wrong_password':
      return 401
    case 'forbidden':
      return 403
    case 'not_found':
      return 404
  }
}

function errorMessageForWriteResult(result: Exclude<WriteResult, 'ok'>): string {
  switch (result) {
    case 'wrong_password':
      return 'Incorrect board password.'
    case 'forbidden':
      return 'You do not have permission for this action.'
    case 'not_found':
      return 'Board not found.'
  }
}

const textEncoder = new TextEncoder()

async function tokensMatchConstantTime(provided: string, expected: string): Promise<boolean> {
  if (!provided || !expected) return false
  const [providedHash, expectedHash] = await Promise.all([
    sha256Hex(provided),
    sha256Hex(expected),
  ])
  return timingSafeEqualBytes(
    textEncoder.encode(providedHash),
    textEncoder.encode(expectedHash)
  )
}

export function createApp(options: CreateAppOptions): Hono {
  const app = new Hono()
  const mcpAuthByRequest = new WeakMap<Request, McpAuthContext>()
  const apiAuthByRequest = new WeakMap<Request, User | null>()

  const envOf = (c: Context): AppRuntimeEnv => options.getEnv?.(c) ?? {}

  app.use('/api/*', async (c, next) => {
    const auth = new AuthService(options.getDriver(c))
    const authHeader = c.req.header('authorization')?.trim()

    if (authHeader && /^bearer\s+/i.test(authHeader)) {
      const token = authHeader.replace(/^bearer\s+/i, '').trim()
      const res = await auth.authenticateApiToken(token)
      if (res.status === 'locked') {
        return c.json({ error: 'This account has been locked by an administrator.' }, 403)
      }
      if (res.status === 'invalid') {
        return c.json({ error: 'Invalid, expired, or revoked API token.' }, 401)
      }
      apiAuthByRequest.set(c.req.raw, res.user)
      await next()
      return
    }

    const sessionToken = parseSessionCookie(c.req.header('cookie'))
    if (sessionToken) {
      const state = await auth.getSessionAuthState(sessionToken)
      if (state.status === 'locked' && c.req.path !== '/api/auth/logout') {
        return c.json({ error: 'This account has been locked by an administrator.' }, 403)
      }
      apiAuthByRequest.set(c.req.raw, state.status === 'ok' ? state.user : null)
    } else {
      apiAuthByRequest.set(c.req.raw, null)
    }

    await next()
  })

  const resolveActor = async (c: Context, auth: AuthService): Promise<User | null> => {
    if (apiAuthByRequest.has(c.req.raw)) {
      return apiAuthByRequest.get(c.req.raw) ?? null
    }
    const token = parseSessionCookie(c.req.header('cookie'))
    return auth.getSessionUser(token)
  }

  const emitBoardMutated = (
    c: Context,
    event: { boardId: string; actorId: string | null; reason: string }
  ): void => {
    if (!options.onBoardMutated) return
    const p = Promise.resolve(options.onBoardMutated(event, c)).catch((err: unknown) => {
      console.error('onBoardMutated error:', err)
    })
    try {
      c.executionCtx?.waitUntil(p)
    } catch {
      // No ExecutionContext in Node runtime
    }
  }

  // Security headers on every response
  app.use('*', async (c, next) => {
    await next()
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('X-Frame-Options', 'DENY')
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin')
  })

  // Structured error handler — never leaks SQL or stack traces to clients
  app.onError((err, c) => {
    if (err instanceof AuthError) {
      if (err.retryAfterSeconds) {
        c.header('Retry-After', String(err.retryAfterSeconds))
      }
      return c.json(
        { error: err.message, code: err.code },
        err.status as 400 | 401 | 403 | 404 | 409 | 429
      )
    }

    console.error(
      JSON.stringify({
        level: 'error',
        method: c.req.method,
        path: c.req.path,
        message: err instanceof Error ? err.message : 'Unknown error',
      })
    )

    return c.json({ error: 'Internal server error' }, 500)
  })

  // -------------------------------------------------------------------------
  // Health Check
  // -------------------------------------------------------------------------

  app.get('/api/health', async (c) => {
    const driver = options.getDriver(c)
    await driver.queryOne<{ ok: number }>('SELECT 1 AS ok')
    return c.json({
      status: 'ok',
      driver: driver.driverName,
      dialect: driver.dialect,
      timestamp: new Date().toISOString(),
    })
  })

  // -------------------------------------------------------------------------
  // Authentication
  // -------------------------------------------------------------------------

  app.post('/api/auth/register', async (c) => {
    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = registerSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const auth = new AuthService(options.getDriver(c))
    const { user, rawToken } = await auth.register({
      email: parsed.data.email,
      name: parsed.data.name,
      password: parsed.data.password,
      phone: parsed.data.phone,
    })

    c.header(
      'Set-Cookie',
      buildSessionCookie(rawToken, c.req.url, c.req.header('x-forwarded-proto'))
    )
    return c.json({ user }, 201)
  })

  app.post('/api/auth/request-otp', async (c) => {
    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = requestOtpSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const auth = new AuthService(options.getDriver(c))
    const result = await auth.requestRegistrationOtp(parsed.data, envOf(c))

    if (result.status === 'bootstrapped') {
      c.header(
        'Set-Cookie',
        buildSessionCookie(result.rawToken, c.req.url, c.req.header('x-forwarded-proto'))
      )
      return c.json({ status: 'bootstrapped', user: result.user }, 201)
    }

    return c.json(result, 202)
  })

  app.post('/api/auth/verify-otp', async (c) => {
    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = verifyOtpSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const auth = new AuthService(options.getDriver(c))
    const { user, rawToken } = await auth.verifyRegistrationOtp(parsed.data)

    c.header(
      'Set-Cookie',
      buildSessionCookie(rawToken, c.req.url, c.req.header('x-forwarded-proto'))
    )
    return c.json({ user }, 201)
  })

  app.post('/api/auth/forgot-password', async (c) => {
    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = forgotPasswordSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const auth = new AuthService(options.getDriver(c))
    const result = await auth.requestPasswordReset(parsed.data, envOf(c))
    return c.json(result, 200)
  })

  app.post('/api/auth/reset-password', async (c) => {
    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = resetPasswordSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const auth = new AuthService(options.getDriver(c))
    const { user, rawToken } = await auth.resetPassword(parsed.data)

    c.header(
      'Set-Cookie',
      buildSessionCookie(rawToken, c.req.url, c.req.header('x-forwarded-proto'))
    )
    return c.json({ user }, 200)
  })

  app.post('/api/auth/login', async (c) => {
    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = loginSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const auth = new AuthService(options.getDriver(c))
    const { user, rawToken } = await auth.login({
      email: parsed.data.email,
      identifier: parsed.data.identifier,
      password: parsed.data.password,
    })

    c.header(
      'Set-Cookie',
      buildSessionCookie(rawToken, c.req.url, c.req.header('x-forwarded-proto'))
    )
    return c.json({ user }, 200)
  })

  app.post('/api/auth/logout', async (c) => {
    const auth = new AuthService(options.getDriver(c))
    const token = parseSessionCookie(c.req.header('cookie'))
    await auth.logout(token)
    c.header(
      'Set-Cookie',
      buildClearSessionCookie(c.req.url, c.req.header('x-forwarded-proto'))
    )
    return c.json({ ok: true })
  })

  const resolvePublicBaseUrl = (c: Context): string | null => {
    const raw = envOf(c).APP_BASE_URL?.trim()
    if (!raw) return null
    return raw.replace(/\/+$/, '')
  }

  app.get('/api/config', (c) => {
    c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
    return c.json({ public_base_url: resolvePublicBaseUrl(c) })
  })

  app.get('/api/auth/me', async (c) => {
    const auth = new AuthService(options.getDriver(c))
    const user = await resolveActor(c, auth)
    const bootstrapRequired = (await auth.countUsers()) === 0
    return c.json({
      user,
      bootstrap_required: bootstrapRequired,
      public_base_url: resolvePublicBaseUrl(c),
    })
  })

  const profilePatchSchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    email: z.string().trim().email().max(254).optional(),
    phone: z.string().trim().max(32).nullable().optional(),
    current_password: z.string().max(128).optional(),
    new_password: z.string().min(8).max(128).optional(),
  })

  app.patch('/api/auth/me', async (c) => {
    const auth = new AuthService(options.getDriver(c))
    const actor = await resolveActor(c, auth)
    if (!actor) return c.json({ error: 'Authentication required' }, 401)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = profilePatchSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const user = await auth.updateProfile(actor, parsed.data)
    return c.json({ user })
  })

  app.get('/api/admin/otps', async (c) => {
    const auth = new AuthService(options.getDriver(c))
    const actor = await resolveActor(c, auth)
    if (!actor) return c.json({ error: 'Authentication required' }, 401)

    const otps = await auth.listAdminOtps(actor)
    return c.json({ otps })
  })

  app.get('/api/admin/usage', async (c) => {
    const driver = options.getDriver(c)
    const auth = new AuthService(driver)
    const actor = await resolveActor(c, auth)
    if (!actor) return c.json({ error: 'Authentication required' }, 401)
    if (actor.role !== 'admin') return c.json({ error: 'Admin access required' }, 403)

    const rawLimit = Number(envOf(c).D1_LIMIT_BYTES)
    const limitBytes = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : undefined
    const usage = await getUsageSnapshot(driver, limitBytes)
    return c.json({ usage })
  })

  const adminBoardPatchSchema = z.object({
    visibility: z.enum(['private', 'link', 'public']).optional(),
    new_password: z.string().max(128).nullable().optional(),
    view_token_action: z.enum(['generate', 'revoke']).optional(),
  })

  const adminUserPatchSchema = z.object({
    role: z.enum(['user', 'admin']).optional(),
    locked: z.boolean().optional(),
    locked_reason: z.string().max(240).nullable().optional(),
  })

  const createApiTokenSchema = z.object({
    agent_name: z.string().trim().min(1).max(60),
    label: z.string().trim().max(100).optional(),
    expires_in_days: z.number().int().min(1).max(30).optional(),
  })

  const adminTokenPatchSchema = z.object({
    expires_in_days: z.number().int().min(1).max(3650).optional(),
    expires_at: z.string().datetime().optional(),
    revoke: z.boolean().optional(),
  })

  app.get('/api/admin/boards', async (c) => {
    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    if (!actor) return c.json({ error: 'Authentication required' }, 401)
    if (actor.role !== 'admin') return c.json({ error: 'Admin access required' }, 403)

    const admin = new AdminService(driver)
    const boards = await admin.listBoards()
    return c.json({ boards })
  })

  app.patch('/api/admin/boards/:id', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    if (!actor) return c.json({ error: 'Authentication required' }, 401)
    if (actor.role !== 'admin') return c.json({ error: 'Admin access required' }, 403)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)
    const parsed = adminBoardPatchSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Invalid request payload' }, 400)
    }

    const admin = new AdminService(driver)
    const board = await admin.updateBoard(boardIdParsed.data, parsed.data)
    if (!board) return c.json({ error: 'Board not found' }, 404)

    await options.onBoardMutated?.(
      {
        boardId: board.id,
        actorId: actor.id,
        reason: 'admin_board_updated',
      },
      c
    )

    return c.json({ board })
  })

  app.get('/api/admin/users', async (c) => {
    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    if (!actor) return c.json({ error: 'Authentication required' }, 401)
    if (actor.role !== 'admin') return c.json({ error: 'Admin access required' }, 403)

    const admin = new AdminService(driver)
    const users = await admin.listUsers()
    return c.json({ users })
  })

  app.patch('/api/admin/users/:id', async (c) => {
    const userIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!userIdParsed.success) return c.json({ error: 'Invalid user id' }, 400)

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    if (!actor) return c.json({ error: 'Authentication required' }, 401)
    if (actor.role !== 'admin') return c.json({ error: 'Admin access required' }, 403)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)
    const parsed = adminUserPatchSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Invalid request payload' }, 400)
    }

    if (parsed.data.role !== undefined && userIdParsed.data === actor.id && parsed.data.role !== 'admin') {
      return c.json({ error: 'You cannot remove your own admin role' }, 400)
    }
    if (parsed.data.locked === true && userIdParsed.data === actor.id) {
      return c.json({ error: 'You cannot lock your own account' }, 400)
    }

    const admin = new AdminService(driver)
    let user: AdminUserItem | null = null

    if (parsed.data.role !== undefined) {
      user = await admin.updateUserRole(userIdParsed.data, parsed.data.role)
      if (!user) return c.json({ error: 'User not found' }, 404)
    }

    if (parsed.data.locked !== undefined) {
      user = await admin.setUserLocked(
        userIdParsed.data,
        parsed.data.locked,
        parsed.data.locked_reason
      )
      if (!user) return c.json({ error: 'User not found' }, 404)
    }

    if (!user) {
      return c.json({ error: 'No updates provided' }, 400)
    }

    return c.json({ user })
  })

  app.delete('/api/admin/users/:id', async (c) => {
    const userIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!userIdParsed.success) return c.json({ error: 'Invalid user id' }, 400)

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    if (!actor) return c.json({ error: 'Authentication required' }, 401)
    if (actor.role !== 'admin') return c.json({ error: 'Admin access required' }, 403)
    if (userIdParsed.data === actor.id) {
      return c.json({ error: 'You cannot delete your own account' }, 400)
    }

    const admin = new AdminService(driver)
    const deleted = await admin.deleteUser(userIdParsed.data)
    if (!deleted) return c.json({ error: 'User not found' }, 404)
    return c.json({ ok: true })
  })

  app.get('/api/auth/tokens', async (c) => {
    const driver = options.getDriver(c)
    const auth = new AuthService(driver)
    const actor = await resolveActor(c, auth)
    if (!actor) return c.json({ error: 'Authentication required' }, 401)

    const tokens = await auth.listUserApiTokens(actor.id)
    return c.json({ tokens })
  })

  app.post('/api/auth/tokens', async (c) => {
    const driver = options.getDriver(c)
    const auth = new AuthService(driver)
    const actor = await resolveActor(c, auth)
    if (!actor) return c.json({ error: 'Authentication required' }, 401)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)
    const parsed = createApiTokenSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const { token, rawToken } = await auth.createUserApiToken(actor.id, parsed.data)
    return c.json({ token, raw_token: rawToken }, 201)
  })

  app.post('/api/auth/tokens/:id/renew', async (c) => {
    const tokenIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!tokenIdParsed.success) return c.json({ error: 'Invalid token id' }, 400)

    const driver = options.getDriver(c)
    const auth = new AuthService(driver)
    const actor = await resolveActor(c, auth)
    if (!actor) return c.json({ error: 'Authentication required' }, 401)

    const token = await auth.renewUserApiToken(actor.id, tokenIdParsed.data)
    if (!token) return c.json({ error: 'Token not found or already revoked' }, 404)
    return c.json({ token })
  })

  app.delete('/api/auth/tokens/:id', async (c) => {
    const tokenIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!tokenIdParsed.success) return c.json({ error: 'Invalid token id' }, 400)

    const driver = options.getDriver(c)
    const auth = new AuthService(driver)
    const actor = await resolveActor(c, auth)
    if (!actor) return c.json({ error: 'Authentication required' }, 401)

    const revoked = await auth.revokeUserApiToken(actor.id, tokenIdParsed.data)
    if (!revoked) return c.json({ error: 'Token not found or already revoked' }, 404)
    return c.json({ ok: true })
  })

  app.get('/api/admin/tokens', async (c) => {
    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    if (!actor) return c.json({ error: 'Authentication required' }, 401)
    if (actor.role !== 'admin') return c.json({ error: 'Admin access required' }, 403)

    const admin = new AdminService(driver)
    const tokens = await admin.listTokens()
    return c.json({ tokens })
  })

  app.patch('/api/admin/tokens/:id', async (c) => {
    const tokenIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!tokenIdParsed.success) return c.json({ error: 'Invalid token id' }, 400)

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    if (!actor) return c.json({ error: 'Authentication required' }, 401)
    if (actor.role !== 'admin') return c.json({ error: 'Admin access required' }, 403)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)
    const parsed = adminTokenPatchSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Invalid request payload' }, 400)
    }

    const admin = new AdminService(driver)
    const token = await admin.updateToken(tokenIdParsed.data, parsed.data)
    if (!token) return c.json({ error: 'Token not found' }, 404)
    return c.json({ token })
  })

  app.get('/api/admin/users/:id/permissions', async (c) => {
    const userIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!userIdParsed.success) return c.json({ error: 'Invalid user id' }, 400)

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    if (!actor) return c.json({ error: 'Authentication required' }, 401)
    if (actor.role !== 'admin') return c.json({ error: 'Admin access required' }, 403)

    const admin = new AdminService(driver)
    const [users, boards, allTokens] = await Promise.all([
      admin.listUsers(),
      admin.getUserBoardPermissions(userIdParsed.data),
      admin.listTokens(),
    ])
    const targetUser = users.find((u) => u.id === userIdParsed.data) ?? null
    if (!targetUser || !boards) return c.json({ error: 'User not found' }, 404)

    return c.json({
      user: targetUser,
      boards,
      tokens: allTokens.filter((t) => t.user_id === userIdParsed.data),
    })
  })

  const adminUserBoardRoleSchema = z.object({
    role: z.enum(['owner', 'editor', 'viewer']).nullable(),
  })

  app.put('/api/admin/users/:id/boards/:boardId', async (c) => {
    const userIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('boardId'))
    if (!userIdParsed.success || !boardIdParsed.success) {
      return c.json({ error: 'Invalid user or board id' }, 400)
    }

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    if (!actor) return c.json({ error: 'Authentication required' }, 401)
    if (actor.role !== 'admin') return c.json({ error: 'Admin access required' }, 403)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)
    const parsed = adminUserBoardRoleSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Invalid request payload' }, 400)
    }

    const admin = new AdminService(driver)
    const permission = await admin.setUserBoardRole(
      userIdParsed.data,
      boardIdParsed.data,
      parsed.data.role
    )
    if (!permission) return c.json({ error: 'User or board not found' }, 404)

    await options.onBoardMutated?.(
      {
        boardId: boardIdParsed.data,
        actorId: actor.id,
        reason: 'admin_user_board_role_updated',
      },
      c
    )

    return c.json({ permission })
  })

  // -------------------------------------------------------------------------
  // Account Boards, RBAC & History Endpoints
  // -------------------------------------------------------------------------

  const handleListMyBoards = async (c: Context) => {
    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const kanban = new KanbanService(driver)
    const boards = await kanban.listMyBoards(user)
    return c.json({ boards })
  }

  app.get('/api/boards', handleListMyBoards)
  app.get('/api/boards/mine', handleListMyBoards)

  app.get('/api/boards/switcher', async (c) => {
    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const kanban = new KanbanService(driver)
    const result = await kanban.listSwitcherBoards(user)
    return c.json(result)
  })

  app.get('/api/boards/:id/directory', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    if (!actor) return c.json({ error: 'Authentication required' }, 401)
    const passwordAttempt = c.req.header('x-board-password') ?? ''

    const kanban = new KanbanService(driver)
    const res = await kanban.listDirectory(boardIdParsed.data, actor, passwordAttempt)
    if (res.status !== 'ok') {
      return c.json(
        { status: res.status, error: errorMessageForWriteResult(res.status) },
        statusCodeForWriteResult(res.status)
      )
    }
    return c.json({ users: res.users })
  })

  app.get('/api/boards/:id/notifications', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const kanban = new KanbanService(driver)
    const notifications = await kanban.listBoardNotifications(boardIdParsed.data, user)
    return c.json({ notifications })
  })

  app.post('/api/boards/:id/notifications/read', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const kanban = new KanbanService(driver)
    const result = await kanban.markBoardNotificationsRead(boardIdParsed.data, user)
    return c.json(result)
  })

  app.post('/api/boards/:id/notifications/:notifId/read', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    const notifIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('notifId'))
    if (!boardIdParsed.success || !notifIdParsed.success) {
      return c.json({ error: 'Invalid id parameter' }, 400)
    }

    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const kanban = new KanbanService(driver)
    const result = await kanban.markNotificationRead(boardIdParsed.data, notifIdParsed.data, user)
    emitBoardMutated(c, {
      boardId: boardIdParsed.data,
      actorId: user.id,
      reason: 'notification_read',
    })
    return c.json(result)
  })

  app.get('/api/boards/:id/info', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    const passwordAttempt = c.req.header('x-board-password') ?? ''

    const kanban = new KanbanService(driver)
    const res = await kanban.getBoardInfo(boardIdParsed.data, actor, passwordAttempt)
    if (res.status !== 'ok') {
      return c.json(
        { status: res.status, error: errorMessageForWriteResult(res.status) },
        statusCodeForWriteResult(res.status)
      )
    }
    return c.json(res)
  })

  app.patch('/api/boards/:id/info', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = updateBoardInfoSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    const passwordAttempt = c.req.header('x-board-password') ?? ''

    const kanban = new KanbanService(driver)
    const res = await kanban.updateBoardInfo(
      boardIdParsed.data,
      actor,
      passwordAttempt,
      parsed.data
    )
    if (res.status !== 'ok') {
      return c.json(
        { status: res.status, error: errorMessageForWriteResult(res.status) },
        statusCodeForWriteResult(res.status)
      )
    }
    emitBoardMutated(c, {
      boardId: boardIdParsed.data,
      actorId: actor?.id ?? null,
      reason: 'board_info_updated',
    })
    return c.json(res)
  })

  app.get('/api/boards/:id/tags', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    const passwordAttempt = c.req.header('x-board-password') ?? ''

    const kanban = new KanbanService(driver)
    const res = await kanban.listBoardTags(boardIdParsed.data, actor, passwordAttempt)
    if (res.status !== 'ok') {
      return c.json(
        { status: res.status, error: errorMessageForWriteResult(res.status) },
        statusCodeForWriteResult(res.status)
      )
    }
    return c.json({ tags: res.tags })
  })

  app.post('/api/boards/:id/tags', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = createTagSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    const passwordAttempt = c.req.header('x-board-password') ?? ''

    const kanban = new KanbanService(driver)
    const res = await kanban.createBoardTag(
      boardIdParsed.data,
      actor,
      passwordAttempt,
      parsed.data
    )
    if (res.status !== 'ok') {
      return c.json(
        { status: res.status, error: errorMessageForWriteResult(res.status) },
        statusCodeForWriteResult(res.status)
      )
    }
    if (res.created) {
      emitBoardMutated(c, {
        boardId: boardIdParsed.data,
        actorId: actor?.id ?? null,
        reason: 'tag_created',
      })
    }
    return c.json({ tag: res.tag, created: res.created }, res.created ? 201 : 200)
  })

  app.delete('/api/boards/:id/tags/:tagId', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    const tagIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('tagId'))
    if (!boardIdParsed.success || !tagIdParsed.success) {
      return c.json({ error: 'Invalid id parameter' }, 400)
    }

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    const passwordAttempt = c.req.header('x-board-password') ?? ''

    const kanban = new KanbanService(driver)
    const res = await kanban.deleteBoardTag(
      boardIdParsed.data,
      tagIdParsed.data,
      actor,
      passwordAttempt
    )
    if (res !== 'ok') {
      return c.json(
        { status: res, error: errorMessageForWriteResult(res) },
        statusCodeForWriteResult(res)
      )
    }
    emitBoardMutated(c, {
      boardId: boardIdParsed.data,
      actorId: actor?.id ?? null,
      reason: 'tag_deleted',
    })
    return c.json({ ok: true })
  })

  app.get('/api/boards/:id/notes', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    const passwordAttempt = c.req.header('x-board-password') ?? ''

    const kanban = new KanbanService(driver)
    const res = await kanban.listBoardNotes(boardIdParsed.data, actor, passwordAttempt)
    if (res.status !== 'ok') {
      return c.json(
        { status: res.status, error: errorMessageForWriteResult(res.status) },
        statusCodeForWriteResult(res.status)
      )
    }
    return c.json({ notes: res.notes })
  })

  app.post('/api/boards/:id/notes', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = createNoteSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    const passwordAttempt = c.req.header('x-board-password') ?? ''

    const kanban = new KanbanService(driver, envOf(c))
    const res = await kanban.createBoardNote(
      boardIdParsed.data,
      actor,
      passwordAttempt,
      parsed.data
    )
    if (res.status !== 'ok') {
      if (res.status === 'invalid_card') {
        return c.json({ status: 'invalid_card', error: 'Linked card does not belong to this board.' }, 400)
      }
      return c.json(
        { status: res.status, error: errorMessageForWriteResult(res.status) },
        statusCodeForWriteResult(res.status)
      )
    }
    emitBoardMutated(c, {
      boardId: boardIdParsed.data,
      actorId: actor?.id ?? null,
      reason: 'note_created',
    })
    return c.json(res, 201)
  })

  app.patch('/api/boards/:id/notes/:noteId', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    const noteIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('noteId'))
    if (!boardIdParsed.success || !noteIdParsed.success) {
      return c.json({ error: 'Invalid id parameter' }, 400)
    }

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = updateNoteSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    const passwordAttempt = c.req.header('x-board-password') ?? ''

    const kanban = new KanbanService(driver, envOf(c))
    const res = await kanban.updateBoardNote(
      boardIdParsed.data,
      noteIdParsed.data,
      actor,
      passwordAttempt,
      parsed.data
    )
    if (res.status !== 'ok') {
      if (res.status === 'invalid_card') {
        return c.json({ status: 'invalid_card', error: 'Linked card does not belong to this board.' }, 400)
      }
      if (res.status === 'note_not_found') {
        return c.json({ status: 'not_found', error: 'Note not found.' }, 404)
      }
      return c.json(
        { status: res.status, error: errorMessageForWriteResult(res.status) },
        statusCodeForWriteResult(res.status)
      )
    }
    emitBoardMutated(c, {
      boardId: boardIdParsed.data,
      actorId: actor?.id ?? null,
      reason: 'note_updated',
    })
    return c.json(res, 200)
  })

  app.delete('/api/boards/:id/notes/:noteId', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    const noteIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('noteId'))
    if (!boardIdParsed.success || !noteIdParsed.success) {
      return c.json({ error: 'Invalid id parameter' }, 400)
    }

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    const passwordAttempt = c.req.header('x-board-password') ?? ''

    const kanban = new KanbanService(driver)
    const status = await kanban.deleteBoardNote(
      boardIdParsed.data,
      noteIdParsed.data,
      actor,
      passwordAttempt
    )
    if (status === 'ok') {
      emitBoardMutated(c, {
        boardId: boardIdParsed.data,
        actorId: actor?.id ?? null,
        reason: 'note_deleted',
      })
    }
    return c.json(
      status === 'ok'
        ? { status, ok: true }
        : { status, ok: false, error: errorMessageForWriteResult(status) },
      statusCodeForWriteResult(status)
    )
  })

  app.post('/api/boards/:id/claim', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = claimBoardSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const kanban = new KanbanService(driver)
    const status = await kanban.claimBoard(boardIdParsed.data, user, parsed.data.password_attempt)
    return c.json(
      status === 'ok'
        ? { status, ok: true }
        : { status, ok: false, error: errorMessageForWriteResult(status) },
      statusCodeForWriteResult(status)
    )
  })

  app.patch('/api/boards/:id/visibility', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = visibilityUpdateSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const kanban = new KanbanService(driver)
    const status = await kanban.updateBoardVisibility(
      boardIdParsed.data,
      user,
      parsed.data.visibility
    )
    if (status === 'ok') {
      emitBoardMutated(c, {
        boardId: boardIdParsed.data,
        actorId: user.id,
        reason: 'visibility_changed',
      })
    }
    return c.json(
      status === 'ok'
        ? { status, visibility: parsed.data.visibility }
        : { status, error: errorMessageForWriteResult(status) },
      statusCodeForWriteResult(status)
    )
  })

  app.get('/api/boards/:id/members', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const kanban = new KanbanService(driver)
    const res = await kanban.listBoardMembers(boardIdParsed.data, user)
    if (res.status !== 'ok') {
      return c.json(
        { status: res.status, error: errorMessageForWriteResult(res.status) },
        res.status === 'not_found' ? 404 : 403
      )
    }
    return c.json(res)
  })

  app.post('/api/boards/:id/members', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = addMemberSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const kanban = new KanbanService(driver)
    const res = await kanban.addBoardMember(
      boardIdParsed.data,
      user,
      parsed.data.email,
      parsed.data.role
    )
    if (res.status !== 'ok') {
      if (res.status === 'user_not_found') {
        return c.json(
          {
            status: 'user_not_found',
            code: 'user_not_found',
            error: 'No account found with that email.',
          },
          404
        )
      }
      return c.json(
        { status: res.status, error: errorMessageForWriteResult(res.status) },
        res.status === 'not_found' ? 404 : 403
      )
    }
    emitBoardMutated(c, {
      boardId: boardIdParsed.data,
      actorId: user.id,
      reason: 'member_added',
    })
    return c.json(res, 201)
  })

  app.delete('/api/boards/:id/members/:userId', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    const userIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('userId'))
    if (!boardIdParsed.success || !userIdParsed.success) {
      return c.json({ error: 'Invalid id parameter' }, 400)
    }

    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const kanban = new KanbanService(driver)
    const status = await kanban.removeBoardMember(boardIdParsed.data, user, userIdParsed.data)
    if (status === 'ok') {
      emitBoardMutated(c, {
        boardId: boardIdParsed.data,
        actorId: user.id,
        reason: 'member_removed',
      })
    }
    return c.json(
      status === 'ok'
        ? { status, ok: true }
        : { status, ok: false, error: errorMessageForWriteResult(status) },
      statusCodeForWriteResult(status)
    )
  })

  app.get('/api/boards/:id/policies', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const kanban = new KanbanService(driver)
    const res = await kanban.getBoardPolicies(boardIdParsed.data, user)
    if (res.status !== 'ok') {
      return c.json(
        { status: res.status, error: errorMessageForWriteResult(res.status) },
        res.status === 'not_found' ? 404 : 403
      )
    }
    return c.json(res)
  })

  app.put('/api/boards/:id/policies', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = updateRolePoliciesSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const kanban = new KanbanService(driver)
    const status = await kanban.updateBoardPolicies(
      boardIdParsed.data,
      user,
      parsed.data.policies
    )
    if (status === 'ok') {
      emitBoardMutated(c, {
        boardId: boardIdParsed.data,
        actorId: user.id,
        reason: 'policies_updated',
      })
    }
    return c.json(
      status === 'ok'
        ? { status, ok: true }
        : { status, ok: false, error: errorMessageForWriteResult(status) },
      statusCodeForWriteResult(status)
    )
  })

  app.get('/api/boards/:id/user-policies/:userId', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    const userIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('userId'))
    if (!boardIdParsed.success || !userIdParsed.success) {
      return c.json({ error: 'Invalid board or user id' }, 400)
    }

    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const kanban = new KanbanService(driver)
    const res = await kanban.getBoardUserPolicies(boardIdParsed.data, user, userIdParsed.data)
    if (res.status !== 'ok') {
      return c.json(
        { status: res.status, error: errorMessageForWriteResult(res.status) },
        res.status === 'not_found' ? 404 : 403
      )
    }
    return c.json(res)
  })

  app.put('/api/boards/:id/user-policies/:userId', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    const userIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('userId'))
    if (!boardIdParsed.success || !userIdParsed.success) {
      return c.json({ error: 'Invalid board or user id' }, 400)
    }

    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = updateUserPoliciesSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const kanban = new KanbanService(driver)
    const status = await kanban.updateBoardUserPolicies(
      boardIdParsed.data,
      user,
      userIdParsed.data,
      parsed.data.policies
    )
    if (status === 'ok') {
      emitBoardMutated(c, {
        boardId: boardIdParsed.data,
        actorId: user.id,
        reason: 'user_policies_updated',
      })
    }
    return c.json(
      status === 'ok'
        ? { status, ok: true }
        : { status, ok: false, error: errorMessageForWriteResult(status) },
      statusCodeForWriteResult(status)
    )
  })

  app.get('/api/boards/:id/history', async (c) => {
    const boardIdParsed = UUID_PARAM_SCHEMA.safeParse(c.req.param('id'))
    if (!boardIdParsed.success) return c.json({ error: 'Invalid board id' }, 400)

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    const passwordAttempt = c.req.header('x-board-password') ?? ''
    const limitParam = Number(c.req.query('limit') ?? '50')
    const limit = Number.isFinite(limitParam) ? limitParam : 50
    const before = c.req.query('before') || undefined

    const kanban = new KanbanService(driver)
    const res = await kanban.getBoardHistory(
      boardIdParsed.data,
      actor,
      passwordAttempt,
      limit,
      before
    )

    if (res.status !== 'ok') {
      return c.json(
        { status: res.status, error: errorMessageForWriteResult(res.status) },
        statusCodeForWriteResult(res.status)
      )
    }
    return c.json(res)
  })

  // -------------------------------------------------------------------------
  // Unified RPC Gateway (All 18 Contracts)
  // -------------------------------------------------------------------------

  app.post('/api/rpc/:fn', async (c) => {
    const fnName = c.req.param('fn')
    if (!(fnName in rpcSchemas)) {
      return c.json({ error: 'Unknown RPC' }, 404)
    }

    const rpc = fnName as RpcName
    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const driver = options.getDriver(c)
    const actor = await resolveActor(c, new AuthService(driver))
    const kanban = new KanbanService(driver, envOf(c))
    const headerAgentName = c.req.header('x-agent-name')?.trim() || null
    const headerOwnerName = c.req.header('x-agent-owner')?.trim() || null
    const agentContext = headerAgentName
      ? { agentName: headerAgentName, ownerName: headerOwnerName }
      : undefined

    switch (rpc) {
      case 'board_create': {
        const parsed = rpcSchemas.board_create.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        return c.json({ data: await kanban.boardCreate(parsed.data, actor) })
      }
      case 'board_read': {
        const parsed = rpcSchemas.board_read.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        return c.json({ data: await kanban.boardRead(parsed.data, actor) })
      }
      case 'board_save_cards': {
        const parsed = rpcSchemas.board_save_cards.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        const data = await kanban.boardSaveCards(parsed.data, actor, agentContext)
        if (data === 'ok') {
          emitBoardMutated(c, {
            boardId: parsed.data.board_id_param,
            actorId: actor?.id ?? null,
            reason: 'cards_saved',
          })
        }
        return c.json({ data })
      }
      case 'board_save_columns': {
        const parsed = rpcSchemas.board_save_columns.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        const data = await kanban.boardSaveColumns(parsed.data, actor, agentContext)
        if (data === 'ok') {
          emitBoardMutated(c, {
            boardId: parsed.data.board_id_param,
            actorId: actor?.id ?? null,
            reason: 'columns_saved',
          })
        }
        return c.json({ data })
      }
      case 'board_rename': {
        const parsed = rpcSchemas.board_rename.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        const data = await kanban.boardRename(parsed.data, actor, agentContext)
        if (data === 'ok') {
          emitBoardMutated(c, {
            boardId: parsed.data.board_id_param,
            actorId: actor?.id ?? null,
            reason: 'board_renamed',
          })
        }
        return c.json({ data })
      }
      case 'board_delete': {
        const parsed = rpcSchemas.board_delete.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        const data = await kanban.boardDelete(parsed.data, actor, agentContext)
        if (data === 'ok') {
          emitBoardMutated(c, {
            boardId: parsed.data.board_id_param,
            actorId: actor?.id ?? null,
            reason: 'board_deleted',
          })
        }
        return c.json({ data })
      }
      case 'board_set_password': {
        const parsed = rpcSchemas.board_set_password.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        return c.json({ data: await kanban.boardSetPassword(parsed.data, actor) })
      }
      case 'board_requires_password': {
        const parsed = rpcSchemas.board_requires_password.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        return c.json({ data: await kanban.boardRequiresPassword(parsed.data, actor) })
      }
      case 'board_check_password': {
        const parsed = rpcSchemas.board_check_password.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        return c.json({ data: await kanban.boardCheckPassword(parsed.data, actor) })
      }
      case 'board_duplicate': {
        const parsed = rpcSchemas.board_duplicate.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        return c.json({ data: await kanban.boardDuplicate(parsed.data, actor, agentContext) })
      }
      case 'board_brief': {
        const parsed = rpcSchemas.board_brief.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        return c.json({ data: await kanban.boardBrief(parsed.data, actor) })
      }
      case 'board_set_brief': {
        const parsed = rpcSchemas.board_set_brief.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        const data = await kanban.boardSetBrief(parsed.data, actor, agentContext)
        if (data === 'ok') {
          emitBoardMutated(c, {
            boardId: parsed.data.board_id_param,
            actorId: actor?.id ?? null,
            reason: 'brief_updated',
          })
        }
        return c.json({ data })
      }
      case 'board_summary': {
        const parsed = rpcSchemas.board_summary.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        return c.json({ data: await kanban.boardSummary(parsed.data, actor) })
      }
      case 'board_read_shared': {
        const parsed = rpcSchemas.board_read_shared.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        return c.json({ data: await kanban.boardReadShared(parsed.data) })
      }
      case 'board_view_token': {
        const parsed = rpcSchemas.board_view_token.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        return c.json({ data: await kanban.boardViewToken(parsed.data, actor) })
      }
      case 'board_revoke_view_token': {
        const parsed = rpcSchemas.board_revoke_view_token.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        return c.json({ data: await kanban.boardRevokeViewToken(parsed.data, actor) })
      }
      case 'cli_usage_totals': {
        const parsed = rpcSchemas.cli_usage_totals.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        return c.json({ data: await kanban.cliUsageTotals() })
      }
      case 'bump_cli_check': {
        const parsed = rpcSchemas.bump_cli_check.safeParse(json.body)
        if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
        return c.json({ data: await kanban.bumpCliCheck(parsed.data) })
      }
    }
  })

  // -------------------------------------------------------------------------
  // Web Push Subscription Endpoints
  // -------------------------------------------------------------------------

  app.get('/api/push/vapid-public-key', (c) => {
    const publicKey = envOf(c).VAPID_PUBLIC_KEY?.trim() || null
    return c.json({ publicKey, configured: Boolean(publicKey) })
  })

  app.post('/api/push/subscribe', async (c) => {
    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = pushSubscriptionSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    const now = new Date().toISOString()
    const ua = c.req.header('user-agent')?.slice(0, 300) ?? null
    await driver.execute(
      `INSERT INTO push_subscriptions
        (id, user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET
         user_id = excluded.user_id,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         user_agent = excluded.user_agent,
         updated_at = excluded.updated_at`,
      [
        crypto.randomUUID(),
        user.id,
        parsed.data.endpoint,
        parsed.data.keys.p256dh,
        parsed.data.keys.auth,
        ua,
        now,
        now,
      ]
    )

    return c.json({ ok: true })
  })

  app.post('/api/push/unsubscribe', async (c) => {
    const driver = options.getDriver(c)
    const user = await resolveActor(c, new AuthService(driver))
    if (!user) return c.json({ error: 'Authentication required' }, 401)

    const json = await readJsonBody(c)
    if (!json.ok) return c.json({ error: 'Invalid JSON body' }, 400)

    const parsed = pushUnsubscribeSchema.safeParse(json.body)
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400)
    }

    await driver.execute(
      'DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?',
      [user.id, parsed.data.endpoint]
    )
    return c.json({ ok: true })
  })

  // -------------------------------------------------------------------------
  // Public Stats & CLI Endpoints
  // -------------------------------------------------------------------------

  app.get('/api/stats', async (c) => {
    const kanban = new KanbanService(options.getDriver(c))
    const stats = await kanban.getGlobalStats()
    c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
    return c.json(stats)
  })

  app.get('/api/cli/stats', async (c) => {
    const kanban = new KanbanService(options.getDriver(c))
    const env = envOf(c)

    const [lastWeek, lastMonth, totals] = await Promise.all([
      fetchNpmDownloads('last-week'),
      fetchNpmDownloads('last-month'),
      kanban.cliUsageTotals().catch(() => ({ total_checks: 0, checks_30d: 0 })),
    ])

    c.header('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400')
    return c.json({
      downloads: { lastWeek, lastMonth },
      checks: { total: totals.total_checks, last30Days: totals.checks_30d },
      latest: getCliVersionInfo(env).latest,
    })
  })

  app.get('/api/cli/version', async (c) => {
    const env = envOf(c)
    const version = c.req.query('v') ?? null

    if (version && CLI_VERSION_REGEX.test(version)) {
      const kanban = new KanbanService(options.getDriver(c))
      await kanban.bumpCliCheck({ version_param: version }).catch(() => {
        /* non-fatal telemetry failure */
      })
    }

    c.header('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600')
    return c.json(getCliVersionInfo(env))
  })

  // -------------------------------------------------------------------------
  // MCP Streamable HTTP Endpoint
  // -------------------------------------------------------------------------

  app.use('/mcp', async (c, next) => {
    const driver = options.getDriver(c)
    const auth = new AuthService(driver)
    const authHeader = c.req.header('authorization')?.trim()

    if (authHeader && /^bearer\s+/i.test(authHeader)) {
      const providedToken = authHeader.replace(/^bearer\s+/i, '').trim()
      const expectedAdminToken = envOf(c).MCP_ADMIN_TOKEN?.trim() ?? ''
      if (expectedAdminToken && (await tokensMatchConstantTime(providedToken, expectedAdminToken))) {
        mcpAuthByRequest.set(c.req.raw, { actor: null, isAdmin: true, tokenAgentName: null })
        await next()
        return
      }

      const tokenAuth = await auth.authenticateApiToken(providedToken)
      if (tokenAuth.status === 'locked') {
        return c.json({ error: 'This account has been locked by an administrator.' }, 403)
      }
      if (tokenAuth.status === 'invalid') {
        return c.json({ error: 'Invalid, expired, or revoked API token.' }, 401)
      }

      mcpAuthByRequest.set(c.req.raw, {
        actor: tokenAuth.user,
        isAdmin: tokenAuth.user.role === 'admin',
        tokenAgentName: tokenAuth.agentName,
      })
      await next()
      return
    }

    const sessionToken = parseSessionCookie(c.req.header('cookie'))
    if (sessionToken) {
      const state = await auth.getSessionAuthState(sessionToken)
      if (state.status === 'locked') {
        return c.json({ error: 'This account has been locked by an administrator.' }, 403)
      }
      mcpAuthByRequest.set(c.req.raw, {
        actor: state.status === 'ok' ? state.user : null,
        isAdmin: state.status === 'ok' && state.user.role === 'admin',
        tokenAgentName: null,
      })
    } else {
      mcpAuthByRequest.set(c.req.raw, { actor: null, isAdmin: false, tokenAgentName: null })
    }
    await next()
  })

  app.post('/mcp', async (c) => {
    const driver = options.getDriver(c)
    const mcpAuth = mcpAuthByRequest.get(c.req.raw)
    const actor = mcpAuth?.actor ?? null
    const isAdmin = mcpAuth?.isAdmin === true
    const env = envOf(c)
    const kanban = new KanbanService(driver, env)
    const baseUrl = env.APP_BASE_URL || new URL(c.req.url).origin
    const headerAgentName = c.req.header('x-agent-name')?.trim() || null
    const headerOwnerName = c.req.header('x-agent-owner')?.trim() || null
    const agentContext = {
      agentName: mcpAuth?.tokenAgentName || headerAgentName || 'MCP',
      ownerName: actor?.name || headerOwnerName,
    }
    const rawLimit = Number(env.D1_LIMIT_BYTES)
    const d1LimitBytes = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : undefined

    const server = createMcpServer(kanban, actor, baseUrl, agentContext, {
      isAdmin,
      admin: isAdmin ? new AdminService(driver) : undefined,
      auth: isAdmin ? new AuthService(driver) : undefined,
      driver: isAdmin ? driver : undefined,
      d1LimitBytes,
    })
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })

    await server.connect(transport)
    try {
      return await transport.handleRequest(c.req.raw)
    } finally {
      await server.close()
    }
  })

  return app
}
