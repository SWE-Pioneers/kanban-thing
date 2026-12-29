import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Hono } from 'hono'
import type {
  AdminOtpItem,
  BoardEvent,
  BoardNote,
  BoardNotification,
  BoardRead,
  BoardSwitcherItem,
  DirectoryUser,
  User,
} from '@shared/contracts'
import { createApp } from '@server/app'
import { createNodeSqliteDriver } from '@server/db/adapters/node-sqlite'
import { runSqliteMigration } from '@server/db/migrate'
import type { SqlDriver } from '@server/db/sql-driver'

function extractCookiePair(res: Response): string {
  const setCookie = res.headers.get('set-cookie')
  if (!setCookie) throw new Error('Expected Set-Cookie header')
  return setCookie.split(';')[0]
}

async function rpc<T = unknown>(
  app: Hono,
  fn: string,
  args: Record<string, unknown> = {},
  cookie?: string
): Promise<{ status: number; data: T; body: Record<string, unknown> }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (cookie) headers.Cookie = cookie
  const res = await app.request(`http://localhost/api/rpc/${fn}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(args),
  })
  const body = (await res.json()) as Record<string, unknown>
  return { status: res.status, data: body.data as T, body }
}

async function bootstrapAdmin(
  app: Hono,
  overrides: Partial<{ name: string; email: string; phone: string; password: string }> = {}
): Promise<{ user: User; cookie: string; setCookie: string }> {
  const res = await app.request('http://localhost/api/auth/request-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: overrides.name ?? 'Workspace Admin',
      email: overrides.email ?? 'admin@team.test',
      phone: overrides.phone ?? '+218 91 100 0001',
      password: overrides.password ?? 'AdminSecret123!',
    }),
  })
  expect(res.status).toBe(201)
  const setCookie = res.headers.get('set-cookie') ?? ''
  const payload = (await res.json()) as { status: string; user: User }
  expect(payload.status).toBe('bootstrapped')
  return { user: payload.user, cookie: extractCookiePair(res), setCookie }
}

async function onboardEmployeeViaOtp(
  app: Hono,
  adminCookie: string,
  input: { name: string; email: string; phone: string; password: string }
): Promise<{ user: User; cookie: string; requestId: string; code: string }> {
  const reqRes = await app.request('http://localhost/api/auth/request-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  expect(reqRes.status).toBe(202)
  const reqPayload = (await reqRes.json()) as Record<string, unknown>
  expect(reqPayload.status).toBe('otp_sent')
  expect('code' in reqPayload).toBe(false)
  expect('admin_code' in reqPayload).toBe(false)
  const requestId = reqPayload.request_id as string

  const otpsRes = await app.request('http://localhost/api/admin/otps', {
    headers: { Cookie: adminCookie },
  })
  expect(otpsRes.status).toBe(200)
  const { otps } = (await otpsRes.json()) as { otps: AdminOtpItem[] }
  const otpItem = otps.find((item) => item.id === requestId)
  expect(otpItem).toBeDefined()

  const verifyRes = await app.request('http://localhost/api/auth/verify-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: requestId, code: otpItem!.code }),
  })
  expect(verifyRes.status).toBe(201)
  const verifyPayload = (await verifyRes.json()) as { user: User }
  return {
    user: verifyPayload.user,
    cookie: extractCookiePair(verifyRes),
    requestId,
    code: otpItem!.code,
  }
}

describe('Team Features — Admin OTP, Assignees/Links, Board Notes, Switcher & Unread Notifications', () => {
  let db: SqlDriver
  let app: Hono

  beforeEach(async () => {
    db = createNodeSqliteDriver(':memory:')
    await runSqliteMigration(db)
    app = createApp({ getDriver: () => db })
  })

  afterEach(async () => {
    await db.close?.()
  })

  describe('a. First-user Admin Bootstrap', () => {
    it('reports bootstrap_required: true when empty, bootstraps first user as verified admin, then flips bootstrap_required to false', async () => {
      const meBefore = await app.request('http://localhost/api/auth/me')
      expect(meBefore.status).toBe(200)
      expect(await meBefore.json()).toEqual({
        user: null,
        bootstrap_required: true,
        public_base_url: null,
      })

      // Reject non-digit garbage phone numbers
      const badPhoneRes = await app.request('http://localhost/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Bad Phone',
          email: 'bad@team.test',
          phone: '-------',
          password: 'AdminSecret123!',
        }),
      })
      expect(badPhoneRes.status).toBe(400)

      const { user, cookie, setCookie } = await bootstrapAdmin(app)
      expect(user.role).toBe('admin')
      expect(user.phone).toBe('+218911000001')
      expect(user.phone_verified).toBe(true)
      expect(setCookie).toContain('kt_session=')
      expect(setCookie).toContain('HttpOnly')
      expect(setCookie).toContain('SameSite=Lax')

      const meAfterAuth = await app.request('http://localhost/api/auth/me', {
        headers: { Cookie: cookie },
      })
      expect(meAfterAuth.status).toBe(200)
      const meAuthBody = (await meAfterAuth.json()) as {
        user: User
        bootstrap_required: boolean
      }
      expect(meAuthBody.bootstrap_required).toBe(false)
      expect(meAuthBody.user.id).toBe(user.id)
      expect(meAuthBody.user.role).toBe('admin')

      const meAnon = await app.request('http://localhost/api/auth/me')
      expect(await meAnon.json()).toEqual({
        user: null,
        bootstrap_required: false,
        public_base_url: null,
      })
    })
  })

  describe('b. Employee Phone + Email Admin-Mediated OTP Flow', () => {
    it('enforces non-leakage, admin RBAC on /api/admin/otps, wrong-code rejection, valid verify, replay block, max-attempts lockout, expiry, uniqueness, and phone login', async () => {
      const admin = await bootstrapAdmin(app)

      // Unauthenticated request to /api/admin/otps -> 401
      const unauthOtps = await app.request('http://localhost/api/admin/otps')
      expect(unauthOtps.status).toBe(401)

      // Duplicate phone or email rejected with 409
      const dupPhone = await app.request('http://localhost/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Duplicate Phone',
          email: 'unique@team.test',
          phone: '+218911000001',
          password: 'EmployeePassword123!',
        }),
      })
      expect(dupPhone.status).toBe(409)

      const dupEmail = await app.request('http://localhost/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Duplicate Email',
          email: 'ADMIN@TEAM.TEST',
          phone: '+218911000099',
          password: 'EmployeePassword123!',
        }),
      })
      expect(dupEmail.status).toBe(409)

      // Employee requests OTP -> 202 otp_sent, never leaking the 6-digit code
      const reqRes = await app.request('http://localhost/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Omar Employee',
          email: 'omar@team.test',
          phone: '+218 91 200 0002',
          password: 'EmployeePassword123!',
        }),
      })
      expect(reqRes.status).toBe(202)
      const reqText = await reqRes.text()
      const reqPayload = JSON.parse(reqText) as {
        status: string
        request_id: string
        expires_at: string
        message: string
      }
      expect(reqPayload.status).toBe('otp_sent')
      expect(reqPayload.request_id).toBeTruthy()
      expect('code' in reqPayload).toBe(false)
      expect('admin_code' in reqPayload).toBe(false)

      // Admin reads the 6-digit code from /api/admin/otps
      const adminOtpsRes = await app.request('http://localhost/api/admin/otps', {
        headers: { Cookie: admin.cookie },
      })
      expect(adminOtpsRes.status).toBe(200)
      const { otps } = (await adminOtpsRes.json()) as { otps: AdminOtpItem[] }
      const entry = otps.find((item) => item.id === reqPayload.request_id)!
      expect(entry).toBeDefined()
      expect(entry.code).toMatch(/^\d{6}$/)
      expect(reqText).not.toContain(entry.code)
      expect('password_hash' in entry).toBe(false)
      expect('code_hash' in entry).toBe(false)

      // Wrong code -> 400
      const wrongCode = entry.code === '000000' ? '999999' : '000000'
      const wrongRes = await app.request('http://localhost/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: reqPayload.request_id, code: wrongCode }),
      })
      expect(wrongRes.status).toBe(400)
      expect(((await wrongRes.json()) as { code: string }).code).toBe('INVALID_OTP')

      // Valid code -> 201 + HttpOnly cookie + standard user role
      const verifyRes = await app.request('http://localhost/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: reqPayload.request_id, code: entry.code }),
      })
      expect(verifyRes.status).toBe(201)
      const empSetCookie = verifyRes.headers.get('set-cookie') ?? ''
      expect(empSetCookie).toContain('kt_session=')
      expect(empSetCookie).toContain('HttpOnly')
      const empCookie = extractCookiePair(verifyRes)
      const { user: employee } = (await verifyRes.json()) as { user: User }
      expect(employee.role).toBe('user')
      expect(employee.phone).toBe('+218912000002')
      expect(employee.phone_verified).toBe(true)

      // Non-admin employee is strictly rejected (403) on /api/admin/otps
      const empOtpsRes = await app.request('http://localhost/api/admin/otps', {
        headers: { Cookie: empCookie },
      })
      expect(empOtpsRes.status).toBe(403)

      // Replay of consumed OTP -> 400 OTP_CONSUMED
      const replayRes = await app.request('http://localhost/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: reqPayload.request_id, code: entry.code }),
      })
      expect(replayRes.status).toBe(400)
      expect(((await replayRes.json()) as { code: string }).code).toBe('OTP_CONSUMED')

      // Employee logs in by phone number (formatted and normalized) via identifier
      const phoneLoginRes = await app.request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: '+218 91 200 0002',
          password: 'EmployeePassword123!',
        }),
      })
      expect(phoneLoginRes.status).toBe(200)
      const phoneLoginBody = (await phoneLoginRes.json()) as { user: User }
      expect(phoneLoginBody.user.id).toBe(employee.id)
      expect(phoneLoginRes.headers.get('set-cookie')).toContain('HttpOnly')

      // Max-attempts lockout (5 wrong attempts lock out even the valid code)
      const lockReqRes = await app.request('http://localhost/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Locked Out',
          email: 'locked@team.test',
          phone: '+218913000003',
          password: 'EmployeePassword123!',
        }),
      })
      expect(lockReqRes.status).toBe(202)
      const { request_id: lockReqId } = (await lockReqRes.json()) as { request_id: string }
      const { otps: refreshedOtps } = (await (
        await app.request('http://localhost/api/admin/otps', {
          headers: { Cookie: admin.cookie },
        })
      ).json()) as { otps: AdminOtpItem[] }
      const lockEntry = refreshedOtps.find((item) => item.id === lockReqId)!
      const badLockCode = lockEntry.code === '111111' ? '222222' : '111111'

      for (let i = 0; i < 5; i++) {
        const res = await app.request('http://localhost/api/auth/verify-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ request_id: lockReqId, code: badLockCode }),
        })
        expect(res.status).toBe(400)
        expect(((await res.json()) as { code: string }).code).toBe('INVALID_OTP')
      }

      const lockedRes = await app.request('http://localhost/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: lockReqId, code: lockEntry.code }),
      })
      expect(lockedRes.status).toBe(400)
      expect(((await lockedRes.json()) as { code: string }).code).toBe('OTP_TOO_MANY_ATTEMPTS')

      // Expired OTP rejected with OTP_EXPIRED
      const expReqRes = await app.request('http://localhost/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Expired User',
          email: 'expired@team.test',
          phone: '+218914000004',
          password: 'EmployeePassword123!',
        }),
      })
      const { request_id: expReqId } = (await expReqRes.json()) as { request_id: string }
      await db.execute('UPDATE otp_requests SET expires_at = ? WHERE id = ?', [
        '2020-01-01T00:00:00.000Z',
        expReqId,
      ])
      const expVerify = await app.request('http://localhost/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: expReqId, code: '123456' }),
      })
      expect(expVerify.status).toBe(400)
      expect(((await expVerify.json()) as { code: string }).code).toBe('OTP_EXPIRED')
    })
  })

  describe('c. Card Assignees, Safe Links (XSS Prevention) & Assignment Notifications', () => {
    it('accepts https:// links, rejects javascript:/data: links (400), and notifies assigned teammates (never self)', async () => {
      const admin = await bootstrapAdmin(app)
      const teammate = await onboardEmployeeViaOtp(app, admin.cookie, {
        name: 'Sara Designer',
        email: 'sara@team.test',
        phone: '+218915000005',
        password: 'SaraPassword123!',
      })

      const boardId = (
        await rpc<string>(
          app,
          'board_create',
          { name_param: 'Product Sprint', extra_columns: ['To Do'] },
          admin.cookie
        )
      ).data

      // Add Sara as editor
      const addRes = await app.request(`http://localhost/api/boards/${boardId}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
        body: JSON.stringify({ email: teammate.user.email, role: 'editor' }),
      })
      expect(addRes.status).toBe(201)

      const readRes = await rpc<BoardRead>(
        app,
        'board_read',
        { board_id_param: boardId },
        admin.cookie
      )
      if (readRes.data.status !== 'ok') throw new Error('expected ok')
      const todoCol = readRes.data.columns.find((c) => c.name === 'To Do')!

      const cardId = crypto.randomUUID()

      // Reject XSS javascript: URL (400)
      const jsLinkRes = await rpc(
        app,
        'board_save_cards',
        {
          board_id_param: boardId,
          cards_param: [
            {
              id: cardId,
              column_id: todoCol.id,
              title: 'XSS Link Attempt',
              position: 0,
              links: [{ id: 'l1', label: 'Evil', url: 'javascript:alert(1)' }],
            },
          ],
        },
        admin.cookie
      )
      expect(jsLinkRes.status).toBe(400)

      // Reject data: URL (400)
      const dataLinkRes = await rpc(
        app,
        'board_save_cards',
        {
          board_id_param: boardId,
          cards_param: [
            {
              id: cardId,
              column_id: todoCol.id,
              title: 'Data Link Attempt',
              position: 0,
              links: [
                { id: 'l2', label: 'Data', url: 'data:text/html,<script>alert(1)</script>' },
              ],
            },
          ],
        },
        admin.cookie
      )
      expect(dataLinkRes.status).toBe(400)

      // Accept valid https:// link + assign both admin (self) and Sara (teammate)
      const saveRes = await rpc(
        app,
        'board_save_cards',
        {
          board_id_param: boardId,
          cards_param: [
            {
              id: cardId,
              column_id: todoCol.id,
              title: 'Design Auth Flow',
              position: 0,
              assignees: [
                { user_id: admin.user.id, name: admin.user.name, email: admin.user.email },
                {
                  user_id: teammate.user.id,
                  name: teammate.user.name,
                  email: teammate.user.email,
                },
              ],
              links: [{ id: 'l-ok', label: 'Figma Spec', url: 'https://example.com/spec' }],
            },
          ],
        },
        admin.cookie
      )
      expect(saveRes.status).toBe(200)
      expect(saveRes.data).toBe('ok')

      // Verify persisted assignees & links on read
      const afterRead = await rpc<BoardRead>(
        app,
        'board_read',
        { board_id_param: boardId },
        admin.cookie
      )
      if (afterRead.data.status !== 'ok') throw new Error('expected ok')
      expect(afterRead.data.cards).toHaveLength(1)
      expect(afterRead.data.cards[0].assignees).toHaveLength(2)
      expect(afterRead.data.cards[0].links).toEqual([
        { id: 'l-ok', label: 'Figma Spec', url: 'https://example.com/spec' },
      ])

      // Sara received exactly 1 assignment notification; Admin did NOT receive self-assignment notification
      const saraNotifsRes = await app.request(
        `http://localhost/api/boards/${boardId}/notifications`,
        { headers: { Cookie: teammate.cookie } }
      )
      expect(saraNotifsRes.status).toBe(200)
      const { notifications: saraNotifs } = (await saraNotifsRes.json()) as {
        notifications: BoardNotification[]
      }
      expect(saraNotifs).toHaveLength(1)
      expect(saraNotifs[0].source_type).toBe('card')
      expect(saraNotifs[0].source_id).toBe(cardId)
      expect(saraNotifs[0].read_at).toBeNull()

      const adminNotifsRes = await app.request(
        `http://localhost/api/boards/${boardId}/notifications`,
        { headers: { Cookie: admin.cookie } }
      )
      const { notifications: adminNotifs } = (await adminNotifsRes.json()) as {
        notifications: BoardNotification[]
      }
      expect(adminNotifs).toHaveLength(0)
    })
  })

  describe('d. Board Notes CRUD, Cross-Board Isolation, Directory Security & RBAC', () => {
    it('creates notes linked to cards with tags, writes note notifications + board_events, rejects cross-board cards, protects directory, and enforces edit/delete RBAC', async () => {
      const owner = await bootstrapAdmin(app)
      const editorA = await onboardEmployeeViaOtp(app, owner.cookie, {
        name: 'Editor A',
        email: 'editor-a@team.test',
        phone: '+218916000001',
        password: 'Password123!',
      })
      const editorB = await onboardEmployeeViaOtp(app, owner.cookie, {
        name: 'Editor B',
        email: 'editor-b@team.test',
        phone: '+218916000002',
        password: 'Password123!',
      })
      const viewer = await onboardEmployeeViaOtp(app, owner.cookie, {
        name: 'Viewer C',
        email: 'viewer-c@team.test',
        phone: '+218916000003',
        password: 'Password123!',
      })
      const outsider = await onboardEmployeeViaOtp(app, owner.cookie, {
        name: 'Outsider D',
        email: 'outsider-d@team.test',
        phone: '+218916000004',
        password: 'Password123!',
      })

      // Create two private boards owned by owner
      const boardA = (
        await rpc<string>(
          app,
          'board_create',
          { name_param: 'Board Alpha', extra_columns: ['To Do'], visibility_param: 'private' },
          owner.cookie
        )
      ).data
      const boardB = (
        await rpc<string>(
          app,
          'board_create',
          { name_param: 'Board Beta', extra_columns: ['To Do'], visibility_param: 'private' },
          owner.cookie
        )
      ).data
      // Also create a link-visible board to verify directory auth gate (FAG-T1)
      const linkBoard = (
        await rpc<string>(
          app,
          'board_create',
          { name_param: 'Link Board', visibility_param: 'link' },
          owner.cookie
        )
      ).data

      // Add members to Board Alpha
      for (const m of [
        { email: editorA.user.email, role: 'editor' },
        { email: editorB.user.email, role: 'editor' },
        { email: viewer.user.email, role: 'viewer' },
      ]) {
        const res = await app.request(`http://localhost/api/boards/${boardA}/members`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
          body: JSON.stringify(m),
        })
        expect(res.status).toBe(201)
      }

      const readA = await rpc<BoardRead>(
        app,
        'board_read',
        { board_id_param: boardA },
        owner.cookie
      )
      const readB = await rpc<BoardRead>(
        app,
        'board_read',
        { board_id_param: boardB },
        owner.cookie
      )
      if (readA.data.status !== 'ok' || readB.data.status !== 'ok') throw new Error('expected ok')

      const cardAId = crypto.randomUUID()
      const cardBId = crypto.randomUUID()
      await rpc(
        app,
        'board_save_cards',
        {
          board_id_param: boardA,
          cards_param: [
            { id: cardAId, column_id: readA.data.columns[1].id, title: 'Alpha Task', position: 0 },
          ],
        },
        owner.cookie
      )
      await rpc(
        app,
        'board_save_cards',
        {
          board_id_param: boardB,
          cards_param: [
            { id: cardBId, column_id: readB.data.columns[1].id, title: 'Beta Task', position: 0 },
          ],
        },
        owner.cookie
      )

      // Directory security: unauthenticated blocked even on link board (401), outsider blocked on private board (403)
      expect(
        (await app.request(`http://localhost/api/boards/${linkBoard}/directory`)).status
      ).toBe(401)
      expect(
        (
          await app.request(`http://localhost/api/boards/${boardA}/directory`, {
            headers: { Cookie: outsider.cookie },
          })
        ).status
      ).toBe(403)
      const dirOk = await app.request(`http://localhost/api/boards/${boardA}/directory`, {
        headers: { Cookie: editorA.cookie },
      })
      expect(dirOk.status).toBe(200)
      const { users: directory } = (await dirOk.json()) as { users: DirectoryUser[] }
      expect(directory.length).toBeGreaterThanOrEqual(5)

      // Unauthorized users cannot read or create notes on private board
      expect((await app.request(`http://localhost/api/boards/${boardA}/notes`)).status).toBe(403)
      expect(
        (
          await app.request(`http://localhost/api/boards/${boardA}/notes`, {
            headers: { Cookie: outsider.cookie },
          })
        ).status
      ).toBe(403)
      expect(
        (
          await app.request(`http://localhost/api/boards/${boardA}/notes`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: viewer.cookie },
            body: JSON.stringify({ title: 'Viewer Note', body: 'Should fail' }),
          })
        ).status
      ).toBe(403)

      // Reject cross-board card_id on note creation (400 invalid_card)
      const crossCardRes = await app.request(`http://localhost/api/boards/${boardA}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: editorA.cookie },
        body: JSON.stringify({
          title: 'Cross Board Attempt',
          body: 'Linking card from Board Beta',
          card_id: cardBId,
        }),
      })
      expect(crossCardRes.status).toBe(400)
      expect(((await crossCardRes.json()) as { status: string }).status).toBe('invalid_card')

      // Editor A creates a valid note linked to cardA and tagging editorB + self
      const createNoteRes = await app.request(`http://localhost/api/boards/${boardA}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: editorA.cookie },
        body: JSON.stringify({
          title: 'API Contract Decision',
          body: 'Use **RFC 9457** problem details.',
          card_id: cardAId,
          tagged_user_ids: [editorB.user.id, editorA.user.id],
        }),
      })
      expect(createNoteRes.status).toBe(201)
      const { note } = (await createNoteRes.json()) as { note: BoardNote }
      expect(note.card_id).toBe(cardAId)
      expect(note.card_title).toBe('Alpha Task')
      expect(note.author_id).toBe(editorA.user.id)

      // Viewer CAN read notes (200)
      const viewerNotesRes = await app.request(`http://localhost/api/boards/${boardA}/notes`, {
        headers: { Cookie: viewer.cookie },
      })
      expect(viewerNotesRes.status).toBe(200)
      expect(((await viewerNotesRes.json()) as { notes: BoardNote[] }).notes).toHaveLength(1)

      // Verify board_notifications created for editorB (source_type: 'note') and NOT for editorA (self)
      const editorBNotifs = (await (
        await app.request(`http://localhost/api/boards/${boardA}/notifications`, {
          headers: { Cookie: editorB.cookie },
        })
      ).json()) as { notifications: BoardNotification[] }
      expect(editorBNotifs.notifications).toHaveLength(1)
      expect(editorBNotifs.notifications[0].source_type).toBe('note')
      expect(editorBNotifs.notifications[0].source_id).toBe(note.id)

      const editorANotifs = (await (
        await app.request(`http://localhost/api/boards/${boardA}/notifications`, {
          headers: { Cookie: editorA.cookie },
        })
      ).json()) as { notifications: BoardNotification[] }
      expect(editorANotifs.notifications).toHaveLength(0)

      // Verify board_events recorded entity_type: 'note'
      const historyRes = await app.request(`http://localhost/api/boards/${boardA}/history`, {
        headers: { Cookie: owner.cookie },
      })
      expect(historyRes.status).toBe(200)
      const { events } = (await historyRes.json()) as { events: BoardEvent[] }
      const noteEvent = events.find((e) => e.entity_type === 'note' && e.entity_id === note.id)
      expect(noteEvent).toBeDefined()
      expect(noteEvent!.action).toBe('created')

      // RBAC: Editor B (non-author, non-owner) CANNOT edit or delete Editor A's note (403)
      const editorBEdit = await app.request(
        `http://localhost/api/boards/${boardA}/notes/${note.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: editorB.cookie },
          body: JSON.stringify({ title: 'Hijacked' }),
        }
      )
      expect(editorBEdit.status).toBe(403)

      const editorBDelete = await app.request(
        `http://localhost/api/boards/${boardA}/notes/${note.id}`,
        {
          method: 'DELETE',
          headers: { Cookie: editorB.cookie },
        }
      )
      expect(editorBDelete.status).toBe(403)

      // Reject cross-board card_id on PATCH too
      const badPatch = await app.request(
        `http://localhost/api/boards/${boardA}/notes/${note.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: editorA.cookie },
          body: JSON.stringify({ card_id: cardBId }),
        }
      )
      expect(badPatch.status).toBe(400)

      // Author (Editor A) CAN edit own note (200)
      const authorEdit = await app.request(
        `http://localhost/api/boards/${boardA}/notes/${note.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: editorA.cookie },
          body: JSON.stringify({ title: 'API Contract Decision v2' }),
        }
      )
      expect(authorEdit.status).toBe(200)
      expect(((await authorEdit.json()) as { note: BoardNote }).note.title).toBe(
        'API Contract Decision v2'
      )

      // Board Owner CAN delete Editor A's note (200)
      const ownerDelete = await app.request(
        `http://localhost/api/boards/${boardA}/notes/${note.id}`,
        {
          method: 'DELETE',
          headers: { Cookie: owner.cookie },
        }
      )
      expect(ownerDelete.status).toBe(200)
    })
  })

  describe('e. Board Switcher & Unread Notifications Read Flow', () => {
    it('returns accurate unread_count per board for note tags + card assignments and clears unread_count to 0 on mark-read', async () => {
      const admin = await bootstrapAdmin(app)
      const employee = await onboardEmployeeViaOtp(app, admin.cookie, {
        name: 'Tarek Dev',
        email: 'tarek@team.test',
        phone: '+218917000007',
        password: 'TarekPassword123!',
      })

      // Unauthenticated switcher request -> 401
      expect((await app.request('http://localhost/api/boards/switcher')).status).toBe(401)

      // Create 3 boards: Board 1 (shared), Board 2 (shared), Board 3 (private admin-only)
      const board1 = (
        await rpc<string>(
          app,
          'board_create',
          { name_param: 'Engineering', extra_columns: ['To Do'], visibility_param: 'private' },
          admin.cookie
        )
      ).data
      const board2 = (
        await rpc<string>(
          app,
          'board_create',
          { name_param: 'Operations', extra_columns: ['To Do'], visibility_param: 'private' },
          admin.cookie
        )
      ).data
      const privateBoard = (
        await rpc<string>(
          app,
          'board_create',
          { name_param: 'Admin Secret', visibility_param: 'private' },
          admin.cookie
        )
      ).data

      for (const bId of [board1, board2]) {
        await app.request(`http://localhost/api/boards/${bId}/members`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
          body: JSON.stringify({ email: employee.user.email, role: 'editor' }),
        })
      }

      // Board 1: 1 card assignment + 1 note tag = 2 unread for employee
      const b1Read = await rpc<BoardRead>(
        app,
        'board_read',
        { board_id_param: board1 },
        admin.cookie
      )
      if (b1Read.data.status !== 'ok') throw new Error('expected ok')
      const b1Todo = b1Read.data.columns.find((c) => c.name === 'To Do')!
      const card1Id = crypto.randomUUID()
      await rpc(
        app,
        'board_save_cards',
        {
          board_id_param: board1,
          cards_param: [
            {
              id: card1Id,
              column_id: b1Todo.id,
              title: 'Build Switcher',
              position: 0,
              assignees: [{ user_id: employee.user.id, name: employee.user.name }],
            },
          ],
        },
        admin.cookie
      )
      await app.request(`http://localhost/api/boards/${board1}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
        body: JSON.stringify({
          title: 'Sprint Note',
          body: 'Please review',
          card_id: card1Id,
          tagged_user_ids: [employee.user.id],
        }),
      })

      // Board 2: 1 note tag = 1 unread for employee
      await app.request(`http://localhost/api/boards/${board2}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
        body: JSON.stringify({
          title: 'Ops Checklist',
          body: 'Check deploy logs',
          tagged_user_ids: [employee.user.id],
        }),
      })

      // Switcher for employee must NOT include admin-only privateBoard, and must report 2 + 1 = 3 total_unread
      const swBeforeRes = await app.request('http://localhost/api/boards/switcher', {
        headers: { Cookie: employee.cookie },
      })
      expect(swBeforeRes.status).toBe(200)
      const swBefore = (await swBeforeRes.json()) as {
        boards: BoardSwitcherItem[]
        total_unread: number
      }
      expect(swBefore.boards.map((b) => b.id)).not.toContain(privateBoard)
      expect(swBefore.boards.find((b) => b.id === board1)?.unread_count).toBe(2)
      expect(swBefore.boards.find((b) => b.id === board2)?.unread_count).toBe(1)
      expect(swBefore.total_unread).toBe(3)

      // Mark Board 1 notifications read -> clears Board 1 unread_count to 0 while preserving Board 2 (1)
      const markRes = await app.request(
        `http://localhost/api/boards/${board1}/notifications/read`,
        {
          method: 'POST',
          headers: { Cookie: employee.cookie },
        }
      )
      expect(markRes.status).toBe(200)
      expect(await markRes.json()).toEqual({ ok: true, marked: 2 })

      const swAfterRes = await app.request('http://localhost/api/boards/switcher', {
        headers: { Cookie: employee.cookie },
      })
      const swAfter = (await swAfterRes.json()) as {
        boards: BoardSwitcherItem[]
        total_unread: number
      }
      expect(swAfter.boards.find((b) => b.id === board1)?.unread_count).toBe(0)
      expect(swAfter.boards.find((b) => b.id === board2)?.unread_count).toBe(1)
      expect(swAfter.total_unread).toBe(1)
    })

    it('clears individual notifications via /:notifId/read and auto-clears card/addressed notifications when creating a note', async () => {
      const admin = await bootstrapAdmin(app)
      const employee = await onboardEmployeeViaOtp(app, admin.cookie, {
        name: 'Lina QA',
        email: 'lina@team.test',
        phone: '+218917000099',
        password: 'LinaPassword123!',
      })

      const boardId = (
        await rpc<string>(
          app,
          'board_create',
          { name_param: 'Targeted Clear Board', extra_columns: ['To Do'], visibility_param: 'private' },
          admin.cookie
        )
      ).data
      await app.request(`http://localhost/api/boards/${boardId}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
        body: JSON.stringify({ email: 'lina@team.test', role: 'editor' }),
      })

      const readRes = await rpc<BoardRead>(
        app,
        'board_read',
        { board_id_param: boardId },
        admin.cookie
      )
      if (readRes.data.status !== 'ok') throw new Error('expected ok')
      const colId = readRes.data.columns[0].id
      const cardA = crypto.randomUUID()
      const cardB = crypto.randomUUID()

      // Admin assigns employee to cardA and cardB (2 card notifications)
      await rpc(
        app,
        'board_save_cards',
        {
          board_id_param: boardId,
          cards_param: [
            {
              id: cardA,
              column_id: colId,
              title: 'Card A',
              position: 0,
              assignees: [{ user_id: employee.user.id, name: employee.user.name }],
            },
            {
              id: cardB,
              column_id: colId,
              title: 'Card B',
              position: 1,
              assignees: [{ user_id: employee.user.id, name: employee.user.name }],
            },
          ],
        },
        admin.cookie
      )

      // Admin also tags employee in a standalone note (no card_id)
      await app.request(`http://localhost/api/boards/${boardId}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie },
        body: JSON.stringify({
          title: 'Standalone Note',
          body: 'Please check',
          tagged_user_ids: [employee.user.id],
        }),
      })

      const list1Res = await app.request(`http://localhost/api/boards/${boardId}/notifications`, {
        headers: { Cookie: employee.cookie },
      })
      const list1Body = (await list1Res.json()) as {
        notifications: {
          id: string
          source_type: string
          source_id: string
          read_at: string | null
        }[]
      }
      const list1 = list1Body.notifications
      expect(list1.filter((n) => n.read_at === null)).toHaveLength(3)

      const cardBNotif = list1.find((n) => n.source_type === 'card' && n.source_id === cardB)!
      const noteNotif = list1.find((n) => n.source_type === 'note')!

      // 1. Clear only cardBNotif via 3-dots single-notification endpoint
      const singleRes = await app.request(
        `http://localhost/api/boards/${boardId}/notifications/${cardBNotif.id}/read`,
        { method: 'POST', headers: { Cookie: employee.cookie } }
      )
      expect(singleRes.status).toBe(200)
      expect(await singleRes.json()).toEqual({ ok: true, marked: 1 })

      // 2. Employee creates a note linked to cardA -> auto-clears cardA notification, leaves standalone note unread
      const replyCardARes = await app.request(`http://localhost/api/boards/${boardId}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: employee.cookie },
        body: JSON.stringify({
          title: 'Card A update',
          body: 'Handled card A',
          card_id: cardA,
        }),
      })
      expect(replyCardARes.status).toBe(201)

      const list2Res = await app.request(`http://localhost/api/boards/${boardId}/notifications`, {
        headers: { Cookie: employee.cookie },
      })
      const list2Body = (await list2Res.json()) as {
        notifications: { id: string; read_at: string | null }[]
      }
      const unreadAfterCardNote = list2Body.notifications.filter((n) => n.read_at === null)
      expect(unreadAfterCardNote.map((n) => n.id)).toEqual([noteNotif.id])

      // 3. Employee replies with addressed_notification_id -> clears the standalone note notification too
      const replyNotifRes = await app.request(`http://localhost/api/boards/${boardId}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: employee.cookie },
        body: JSON.stringify({
          title: 'Re: Standalone Note',
          body: 'Acknowledged',
          addressed_notification_id: noteNotif.id,
        }),
      })
      expect(replyNotifRes.status).toBe(201)

      const list3Res = await app.request(`http://localhost/api/boards/${boardId}/notifications`, {
        headers: { Cookie: employee.cookie },
      })
      const list3Body = (await list3Res.json()) as {
        notifications: { read_at: string | null }[]
      }
      expect(list3Body.notifications.filter((n) => n.read_at === null)).toHaveLength(0)
    })
  })
})
