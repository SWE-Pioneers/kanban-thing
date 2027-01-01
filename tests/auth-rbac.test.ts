import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Hono } from 'hono'
import type { BoardRead, BoardSharedRead, User } from '@shared/contracts'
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

async function registerUser(
  app: Hono,
  input: { email: string; name: string; password: string }
): Promise<{ user: User; cookie: string; setCookie: string }> {
  const res = await app.request('http://localhost/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  expect(res.status).toBe(201)
  const setCookie = res.headers.get('set-cookie') ?? ''
  const payload = (await res.json()) as { user: User }
  return { user: payload.user, cookie: extractCookiePair(res), setCookie }
}

describe('Authentication, Sessions & RBAC Matrix', () => {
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

  describe('Authentication & session cookie security', () => {
    it('registers a valid user, sets HttpOnly SameSite=Lax cookie, and resolves /api/auth/me', async () => {
      const { user, cookie, setCookie } = await registerUser(app, {
        email: 'Alice@Example.com',
        name: 'Alice',
        password: 'StrongPassword123!',
      })

      expect(user.email).toBe('alice@example.com')
      expect(user.name).toBe('Alice')
      expect(user.role).toBe('admin')
      expect('password_hash' in user).toBe(false)

      // Subsequent users register with standard 'user' role
      const second = await registerUser(app, {
        email: 'bob@example.com',
        name: 'Bob',
        password: 'StrongPassword123!',
      })
      expect(second.user.role).toBe('user')

      expect(setCookie).toContain('kt_session=')
      expect(setCookie).toContain('HttpOnly')
      expect(setCookie).toContain('SameSite=Lax')
      expect(setCookie).toContain('Path=/')

      const meRes = await app.request('http://localhost/api/auth/me', {
        headers: { Cookie: cookie },
      })
      expect(meRes.status).toBe(200)
      expect(meRes.headers.get('x-content-type-options')).toBe('nosniff')
      expect(meRes.headers.get('x-frame-options')).toBe('DENY')
      const meBody = (await meRes.json()) as { user: User | null }
      expect(meBody.user?.id).toBe(user.id)
    })

    it('adds Secure cookie flag over HTTPS and X-Forwarded-Proto: https', async () => {
      const httpsRes = await app.request('https://kanban.example.com/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'tls@example.com',
          name: 'TLS User',
          password: 'StrongPassword123!',
        }),
      })
      expect(httpsRes.status).toBe(201)
      expect(httpsRes.headers.get('set-cookie')).toContain('Secure')

      const proxyRes = await app.request('http://127.0.0.1:8787/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https',
        },
        body: JSON.stringify({
          email: 'tls@example.com',
          password: 'StrongPassword123!',
        }),
      })
      expect(proxyRes.status).toBe(200)
      expect(proxyRes.headers.get('set-cookie')).toContain('Secure')
    })

    it('rejects duplicate email (409), short password (400), and invalid email (400)', async () => {
      await registerUser(app, {
        email: 'dup@example.com',
        name: 'First',
        password: 'ValidPassword123',
      })

      const dupRes = await app.request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'DUP@example.com',
          name: 'Second',
          password: 'AnotherValidPassword',
        }),
      })
      expect(dupRes.status).toBe(409)

      // Boundary: 7-char password (< 8)
      const shortRes = await app.request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'short@example.com',
          name: 'Short',
          password: '1234567',
        }),
      })
      expect(shortRes.status).toBe(400)

      const invalidEmailRes = await app.request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'not-an-email',
          name: 'Bad Email',
          password: 'ValidPassword123',
        }),
      })
      expect(invalidEmailRes.status).toBe(400)
    })

    it('validates login credentials (200 valid, 401 wrong password, 401 unknown email) and revokes session on logout', async () => {
      await registerUser(app, {
        email: 'bob@example.com',
        name: 'Bob',
        password: 'BobPassword99!',
      })

      const wrongPass = await app.request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'bob@example.com', password: 'WrongPassword!' }),
      })
      expect(wrongPass.status).toBe(401)

      const unknownEmail = await app.request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nobody@example.com', password: 'SomePassword!' }),
      })
      expect(unknownEmail.status).toBe(401)

      const loginRes = await app.request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'bob@example.com', password: 'BobPassword99!' }),
      })
      expect(loginRes.status).toBe(200)
      const setCookie = loginRes.headers.get('set-cookie') ?? ''
      expect(setCookie).toContain('HttpOnly')
      expect(setCookie).toContain('SameSite=Lax')
      const cookie = extractCookiePair(loginRes)

      const logoutRes = await app.request('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: { Cookie: cookie },
      })
      expect(logoutRes.status).toBe(200)
      expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0')

      // Old cookie must no longer authenticate
      const meAfterLogout = await app.request('http://localhost/api/auth/me', {
        headers: { Cookie: cookie },
      })
      const meBody = (await meAfterLogout.json()) as { user: User | null }
      expect(meBody.user).toBeNull()
    })
  })

  describe('RBAC matrix for private and owned boards', () => {
    it('enforces strict owner / editor / viewer / outsider permissions and member removal', async () => {
      const owner = await registerUser(app, {
        email: 'owner@example.com',
        name: 'Owner',
        password: 'Password123!',
      })
      const editor = await registerUser(app, {
        email: 'editor@example.com',
        name: 'Editor',
        password: 'Password123!',
      })
      const viewer = await registerUser(app, {
        email: 'viewer@example.com',
        name: 'Viewer',
        password: 'Password123!',
      })
      const outsider = await registerUser(app, {
        email: 'outsider@example.com',
        name: 'Outsider',
        password: 'Password123!',
      })

      // Owner creates a private board (with a password too, to verify non-leakage)
      const createRes = await rpc<string>(
        app,
        'board_create',
        {
          name_param: 'Secret Roadmap',
          password_param: 'secret-pass',
          extra_columns: ['To Do', 'Done'],
          visibility_param: 'private',
        },
        owner.cookie
      )
      const boardId = createRes.data

      // Owner can read
      const ownerRead = await rpc<BoardRead>(app, 'board_read', { board_id_param: boardId }, owner.cookie)
      expect(ownerRead.data.status).toBe('ok')
      if (ownerRead.data.status !== 'ok') throw new Error('expected ok')
      expect(ownerRead.data.board.role).toBe('owner')
      const todoCol = ownerRead.data.columns.find((c) => c.name === 'To Do')!

      // Anonymous and outsider cannot access private board
      const anonRead = await rpc<BoardRead>(app, 'board_read', { board_id_param: boardId })
      expect(anonRead.data.status).toBe('forbidden')

      const outsiderRead = await rpc<BoardRead>(
        app,
        'board_read',
        { board_id_param: boardId },
        outsider.cookie
      )
      expect(outsiderRead.data.status).toBe('forbidden')

      // board_requires_password must NOT leak password presence on private board
      const anonReqPass = await rpc<boolean>(app, 'board_requires_password', {
        board_id_param: boardId,
      })
      expect(anonReqPass.data).toBe(false)
      const outsiderReqPass = await rpc<boolean>(
        app,
        'board_requires_password',
        { board_id_param: boardId },
        outsider.cookie
      )
      expect(outsiderReqPass.data).toBe(false)

      // Owner adds viewer & editor
      const addViewer = await app.request(`http://localhost/api/boards/${boardId}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
        body: JSON.stringify({ email: viewer.user.email, role: 'viewer' }),
      })
      expect(addViewer.status).toBe(201)

      const addEditor = await app.request(`http://localhost/api/boards/${boardId}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
        body: JSON.stringify({ email: editor.user.email, role: 'editor' }),
      })
      expect(addEditor.status).toBe(201)

      // --- VIEWER CHECKS ---
      const viewerRead = await rpc<BoardRead>(
        app,
        'board_read',
        { board_id_param: boardId },
        viewer.cookie
      )
      expect(viewerRead.data.status).toBe('ok')

      const viewerHistory = await app.request(`http://localhost/api/boards/${boardId}/history`, {
        headers: { Cookie: viewer.cookie },
      })
      expect(viewerHistory.status).toBe(200)

      // Viewer mutations must all be forbidden
      expect(
        (
          await rpc(
            app,
            'board_save_cards',
            {
              board_id_param: boardId,
              cards_param: [
                { id: crypto.randomUUID(), column_id: todoCol.id, title: 'Nope', position: 0 },
              ],
            },
            viewer.cookie
          )
        ).data
      ).toBe('forbidden')

      expect(
        (
          await rpc(
            app,
            'board_save_columns',
            {
              board_id_param: boardId,
              columns_param: [{ id: crypto.randomUUID(), name: 'Illegal', position: 5 }],
            },
            viewer.cookie
          )
        ).data
      ).toBe('forbidden')

      expect(
        (
          await rpc(
            app,
            'board_rename',
            { board_id_param: boardId, new_name: 'Hacked' },
            viewer.cookie
          )
        ).data
      ).toBe('forbidden')

      expect(
        (await rpc(app, 'board_delete', { board_id_param: boardId }, viewer.cookie)).data
      ).toBe('forbidden')

      expect(
        (
          await rpc(
            app,
            'board_set_brief',
            { board_id_param: boardId, brief_param: 'Viewer brief' },
            viewer.cookie
          )
        ).data
      ).toBe('forbidden')

      // Viewer cannot list members either (FAG-01 regression test)
      const viewerListMembers = await app.request(
        `http://localhost/api/boards/${boardId}/members`,
        { headers: { Cookie: viewer.cookie } }
      )
      expect(viewerListMembers.status).toBe(403)

      // --- EDITOR CHECKS ---
      const editorRead = await rpc<BoardRead>(
        app,
        'board_read',
        { board_id_param: boardId },
        editor.cookie
      )
      expect(editorRead.data.status).toBe('ok')

      expect(
        (
          await rpc(
            app,
            'board_save_cards',
            {
              board_id_param: boardId,
              cards_param: [
                { id: crypto.randomUUID(), column_id: todoCol.id, title: 'Editor Task', position: 0 },
              ],
            },
            editor.cookie
          )
        ).data
      ).toBe('ok')

      expect(
        (
          await rpc(
            app,
            'board_save_columns',
            {
              board_id_param: boardId,
              columns_param: [{ id: crypto.randomUUID(), name: 'Review', position: 2 }],
            },
            editor.cookie
          )
        ).data
      ).toBe('ok')

      expect(
        (
          await rpc(
            app,
            'board_set_brief',
            { board_id_param: boardId, brief_param: 'Editor brief ok' },
            editor.cookie
          )
        ).data
      ).toBe('ok')

      // Editor forbidden actions: delete, visibility, members (list/add/remove), password
      expect(
        (await rpc(app, 'board_delete', { board_id_param: boardId }, editor.cookie)).data
      ).toBe('forbidden')

      expect(
        (
          await rpc(
            app,
            'board_set_password',
            { board_id_param: boardId, new_password: 'hijacked' },
            editor.cookie
          )
        ).data
      ).toBe('forbidden')

      const editorVis = await app.request(`http://localhost/api/boards/${boardId}/visibility`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: editor.cookie },
        body: JSON.stringify({ visibility: 'public' }),
      })
      expect(editorVis.status).toBe(403)

      const editorListMembers = await app.request(
        `http://localhost/api/boards/${boardId}/members`,
        { headers: { Cookie: editor.cookie } }
      )
      expect(editorListMembers.status).toBe(403)

      const editorAddMember = await app.request(`http://localhost/api/boards/${boardId}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: editor.cookie },
        body: JSON.stringify({ email: outsider.user.email, role: 'editor' }),
      })
      expect(editorAddMember.status).toBe(403)

      const editorRemoveMember = await app.request(
        `http://localhost/api/boards/${boardId}/members/${viewer.user.id}`,
        { method: 'DELETE', headers: { Cookie: editor.cookie } }
      )
      expect(editorRemoveMember.status).toBe(403)

      // --- OWNER REVOKES VIEWER ACCESS ---
      const ownerListMembers = await app.request(
        `http://localhost/api/boards/${boardId}/members`,
        { headers: { Cookie: owner.cookie } }
      )
      expect(ownerListMembers.status).toBe(200)

      const removeViewer = await app.request(
        `http://localhost/api/boards/${boardId}/members/${viewer.user.id}`,
        { method: 'DELETE', headers: { Cookie: owner.cookie } }
      )
      expect(removeViewer.status).toBe(200)

      const viewerReadAfterRemove = await rpc<BoardRead>(
        app,
        'board_read',
        { board_id_param: boardId },
        viewer.cookie
      )
      expect(viewerReadAfterRemove.data.status).toBe('forbidden')

      const viewerHistoryAfterRemove = await app.request(
        `http://localhost/api/boards/${boardId}/history`,
        { headers: { Cookie: viewer.cookie } }
      )
      expect(viewerHistoryAfterRemove.status).toBe(403)
    })
  })

  describe('Anonymous link boards, password protection, and board claiming', () => {
    it('supports open link access, password protection, claiming, and blocks re-claiming', async () => {
      const boardId = (
        await rpc<string>(app, 'board_create', {
          name_param: 'Anon Board',
          extra_columns: ['To Do'],
        })
      ).data

      // Open access initially
      expect(
        (await rpc<boolean>(app, 'board_requires_password', { board_id_param: boardId })).data
      ).toBe(false)
      expect(
        (await rpc<BoardRead>(app, 'board_read', { board_id_param: boardId })).data.status
      ).toBe('ok')

      // Set password
      expect(
        (
          await rpc(app, 'board_set_password', {
            board_id_param: boardId,
            current_password: '',
            new_password: 'board-secret',
          })
        ).data
      ).toBe('ok')

      expect(
        (await rpc<boolean>(app, 'board_requires_password', { board_id_param: boardId })).data
      ).toBe(true)
      expect(
        (
          await rpc(app, 'board_check_password', {
            board_id_param: boardId,
            password_attempt: 'wrong-secret',
          })
        ).data
      ).toBe('wrong_password')
      expect(
        (
          await rpc(app, 'board_check_password', {
            board_id_param: boardId,
            password_attempt: 'board-secret',
          })
        ).data
      ).toBe('ok')

      // Claiming requires valid password for password-protected anonymous board
      const claimer1 = await registerUser(app, {
        email: 'claimer1@example.com',
        name: 'Claimer One',
        password: 'Password123!',
      })
      const claimer2 = await registerUser(app, {
        email: 'claimer2@example.com',
        name: 'Claimer Two',
        password: 'Password123!',
      })

      const badClaim = await app.request(`http://localhost/api/boards/${boardId}/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: claimer1.cookie },
        body: JSON.stringify({ password_attempt: 'wrong-secret' }),
      })
      expect(badClaim.status).toBe(401)

      const goodClaim = await app.request(`http://localhost/api/boards/${boardId}/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: claimer1.cookie },
        body: JSON.stringify({ password_attempt: 'board-secret' }),
      })
      expect(goodClaim.status).toBe(200)

      // Another user cannot re-claim an already-owned board
      const hijackClaim = await app.request(`http://localhost/api/boards/${boardId}/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: claimer2.cookie },
        body: JSON.stringify({ password_attempt: 'board-secret' }),
      })
      expect(hijackClaim.status).toBe(403)

      // Claimed board appears in claimer1's /api/boards/mine
      const mineRes = await app.request('http://localhost/api/boards/mine', {
        headers: { Cookie: claimer1.cookie },
      })
      expect(mineRes.status).toBe(200)
      const mineBody = (await mineRes.json()) as { boards: { id: string; role: string }[] }
      expect(mineBody.boards).toHaveLength(1)
      expect(mineBody.boards[0]).toMatchObject({ id: boardId, role: 'owner' })
    })
  })

  describe('Read-only share links (view_token)', () => {
    it('omits board.id and column.board_id and invalidates token on revoke', async () => {
      const boardId = (
        await rpc<string>(app, 'board_create', {
          name_param: 'Shared Board',
          extra_columns: ['To Do', 'Done'],
        })
      ).data

      const mint = await rpc<{ status: 'ok'; view_token: string }>(app, 'board_view_token', {
        board_id_param: boardId,
      })
      expect(mint.data.status).toBe('ok')
      const viewToken = mint.data.view_token

      const shared = await rpc<BoardSharedRead>(app, 'board_read_shared', {
        view_token_param: viewToken,
      })
      expect(shared.data.status).toBe('ok')
      if (shared.data.status !== 'ok') throw new Error('expected ok')

      expect(shared.data.read_only).toBe(true)
      expect(shared.data.board.name).toBe('Shared Board')
      // STRICT security invariant: never leak write capability (board.id or column.board_id)
      expect('id' in shared.data.board).toBe(false)
      expect('owner_id' in shared.data.board).toBe(false)
      expect('password_hash' in shared.data.board).toBe(false)
      expect(shared.data.columns.length).toBeGreaterThanOrEqual(3)
      for (const col of shared.data.columns) {
        expect('board_id' in col).toBe(false)
      }
      expect(JSON.stringify(shared.data)).not.toContain(boardId)

      // Revoke token -> subsequent read returns not_found
      const revoked = await rpc(app, 'board_revoke_view_token', { board_id_param: boardId })
      expect(revoked.data).toBe('ok')

      const afterRevoke = await rpc<BoardSharedRead>(app, 'board_read_shared', {
        view_token_param: viewToken,
      })
      expect(afterRevoke.data).toEqual({ status: 'not_found' })
    })

    it('supports rate-limited forgot-password and OTP password reset', async () => {
      const db = createNodeSqliteDriver(':memory:')
      await runSqliteMigration(db)
      const app = createApp({ getDriver: () => db })

      const admin = await registerUser(app, {
        email: 'admin@example.com',
        name: 'Admin',
        password: 'AdminPass123!',
      })
      const user = await registerUser(app, {
        email: 'resetme@example.com',
        name: 'Reset User',
        password: 'OldPassword123!',
      })

      const forgot1 = await app.request('http://localhost/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: user.user.email }),
      })
      expect(forgot1.status).toBe(200)
      const forgotBody = (await forgot1.json()) as { status: string; request_id: string }
      expect(forgotBody.status).toBe('otp_sent')
      expect(forgotBody.request_id).toBeTruthy()

      // Rate-limited immediate retry
      const forgot2 = await app.request('http://localhost/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: user.user.email }),
      })
      expect(forgot2.status).toBe(429)
      expect(forgot2.headers.get('Retry-After')).toBeTruthy()

      // Admin reads OTP from /api/admin/otps
      const otpsRes = await app.request('http://localhost/api/admin/otps', {
        headers: { Cookie: admin.cookie },
      })
      expect(otpsRes.status).toBe(200)
      const { otps } = (await otpsRes.json()) as {
        otps: Array<{ id: string; code: string; purpose: string }>
      }
      const resetOtp = otps.find((o) => o.id === forgotBody.request_id)
      expect(resetOtp?.purpose).toBe('password_reset')
      expect(resetOtp?.code).toMatch(/^\d{6}$/)

      const resetRes = await app.request('http://localhost/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request_id: forgotBody.request_id,
          code: resetOtp!.code,
          new_password: 'NewPassword456!',
        }),
      })
      expect(resetRes.status).toBe(200)

      // Old password fails; new password succeeds
      const oldLogin = await app.request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: user.user.email, password: 'OldPassword123!' }),
      })
      expect(oldLogin.status).toBe(401)

      const newLogin = await app.request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: user.user.email, password: 'NewPassword456!' }),
      })
      expect(newLogin.status).toBe(200)
    })
  })
})
