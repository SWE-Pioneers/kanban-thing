import type {
  AdminBoardItem,
  AdminUserApiToken,
  AdminUserBoardPermission,
  AdminUserItem,
  BoardRole,
  BoardVisibility,
  UserRole,
} from '../../shared/contracts'
import type { SqlDriver, SqlParam } from '../db/sql-driver'
import { hashPassword } from '../security/crypto'

interface AdminBoardRow {
  id: string
  name: string
  visibility: BoardVisibility
  password_hash: string | null
  view_token: string | null
  owner_id: string | null
  owner_name: string | null
  owner_email: string | null
  expires_at: string | null
  created_at: string
  updated_at: string
}

interface AdminUserRow {
  id: string
  email: string
  name: string
  phone: string | null
  phone_verified: number | boolean
  role: UserRole
  locked_at: string | null
  locked_reason: string | null
  created_at: string
}

function mapAdminUserRow(row: AdminUserRow): AdminUserItem {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    phone: row.phone,
    phone_verified: Boolean(row.phone_verified),
    role: row.role,
    locked_at: row.locked_at ?? null,
    locked_reason: row.locked_reason ?? null,
    created_at: row.created_at,
  }
}

function mapAdminBoardRow(row: AdminBoardRow): AdminBoardItem {
  return {
    id: row.id,
    name: row.name,
    visibility: row.visibility,
    requires_password: row.password_hash !== null,
    view_token: row.view_token,
    owner_id: row.owner_id,
    owner_name: row.owner_name,
    owner_email: row.owner_email,
    expires_at: row.expires_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export class AdminService {
  constructor(private readonly db: SqlDriver) {}

  async listBoards(): Promise<AdminBoardItem[]> {
    const rows = await this.db.query<AdminBoardRow>(
      `SELECT
        b.id,
        b.name,
        b.visibility,
        b.password_hash,
        b.view_token,
        b.owner_id,
        u.name AS owner_name,
        u.email AS owner_email,
        b.expires_at,
        b.created_at,
        b.updated_at
       FROM boards b
       LEFT JOIN users u ON u.id = b.owner_id
       ORDER BY b.updated_at DESC`
    )
    return rows.map(mapAdminBoardRow)
  }

  async updateBoard(
    boardId: string,
    patch: {
      visibility?: BoardVisibility
      new_password?: string | null
      view_token_action?: 'generate' | 'revoke'
    }
  ): Promise<AdminBoardItem | null> {
    const existing = await this.db.queryOne<{ id: string; view_token: string | null }>(
      'SELECT id, view_token FROM boards WHERE id = ?',
      [boardId]
    )
    if (!existing) return null

    const sets: string[] = []
    const params: SqlParam[] = []

    if (patch.visibility !== undefined) {
      sets.push('visibility = ?')
      params.push(patch.visibility)
    }

    if (patch.new_password !== undefined) {
      const nextHash =
        patch.new_password && patch.new_password.length > 0
          ? await hashPassword(patch.new_password)
          : null
      sets.push('password_hash = ?')
      params.push(nextHash)
    }

    if (patch.view_token_action === 'generate') {
      const token = existing.view_token || crypto.randomUUID()
      sets.push('view_token = ?')
      params.push(token)
    } else if (patch.view_token_action === 'revoke') {
      sets.push('view_token = ?')
      params.push(null)
    }

    if (sets.length > 0) {
      const now = new Date().toISOString()
      sets.push('updated_at = ?')
      params.push(now)
      params.push(boardId)
      await this.db.execute(`UPDATE boards SET ${sets.join(', ')} WHERE id = ?`, params)
    }

    const updated = await this.db.queryOne<AdminBoardRow>(
      `SELECT
        b.id,
        b.name,
        b.visibility,
        b.password_hash,
        b.view_token,
        b.owner_id,
        u.name AS owner_name,
        u.email AS owner_email,
        b.expires_at,
        b.created_at,
        b.updated_at
       FROM boards b
       LEFT JOIN users u ON u.id = b.owner_id
       WHERE b.id = ?`,
      [boardId]
    )
    return updated ? mapAdminBoardRow(updated) : null
  }

  async listUsers(): Promise<AdminUserItem[]> {
    const rows = await this.db.query<AdminUserRow>(
      `SELECT id, email, name, phone, phone_verified, role, locked_at, locked_reason, created_at
       FROM users
       ORDER BY created_at DESC`
    )
    return rows.map(mapAdminUserRow)
  }

  async updateUserRole(
    userId: string,
    role: UserRole
  ): Promise<AdminUserItem | null> {
    const existing = await this.db.queryOne<{ id: string }>(
      'SELECT id FROM users WHERE id = ?',
      [userId]
    )
    if (!existing) return null

    await this.db.execute('UPDATE users SET role = ? WHERE id = ?', [role, userId])

    const updated = await this.db.queryOne<AdminUserRow>(
      `SELECT id, email, name, phone, phone_verified, role, locked_at, locked_reason, created_at
       FROM users
       WHERE id = ?`,
      [userId]
    )
    return updated ? mapAdminUserRow(updated) : null
  }

  async setUserLocked(
    userId: string,
    locked: boolean,
    reason?: string | null
  ): Promise<AdminUserItem | null> {
    const existing = await this.db.queryOne<{ id: string }>(
      'SELECT id FROM users WHERE id = ?',
      [userId]
    )
    if (!existing) return null

    const lockedAt = locked ? new Date().toISOString() : null
    const lockedReason = locked ? (reason?.trim() || 'Locked by administrator') : null

    await this.db.execute(
      'UPDATE users SET locked_at = ?, locked_reason = ? WHERE id = ?',
      [lockedAt, lockedReason, userId]
    )

    if (locked) {
      await this.db.execute('DELETE FROM sessions WHERE user_id = ?', [userId])
    }

    const updated = await this.db.queryOne<AdminUserRow>(
      `SELECT id, email, name, phone, phone_verified, role, locked_at, locked_reason, created_at
       FROM users
       WHERE id = ?`,
      [userId]
    )
    return updated ? mapAdminUserRow(updated) : null
  }

  async deleteUser(userId: string): Promise<boolean> {
    const res = await this.db.execute('DELETE FROM users WHERE id = ?', [userId])
    return res.changes > 0
  }

  async listTokens(): Promise<AdminUserApiToken[]> {
    return this.db.query<AdminUserApiToken>(
      `SELECT
        t.id,
        t.user_id,
        u.name AS user_name,
        u.email AS user_email,
        u.locked_at AS user_locked_at,
        t.agent_name,
        t.label,
        t.token_prefix,
        t.expires_at,
        t.last_used_at,
        t.revoked_at,
        t.created_at
       FROM user_api_tokens t
       INNER JOIN users u ON u.id = t.user_id
       ORDER BY t.created_at DESC`
    )
  }

  async updateToken(
    tokenId: string,
    patch: { expires_in_days?: number; expires_at?: string; revoke?: boolean }
  ): Promise<AdminUserApiToken | null> {
    const existing = await this.db.queryOne<{ id: string }>(
      'SELECT id FROM user_api_tokens WHERE id = ?',
      [tokenId]
    )
    if (!existing) return null

    const sets: string[] = []
    const params: SqlParam[] = []

    if (patch.revoke === true) {
      sets.push('revoked_at = ?')
      params.push(new Date().toISOString())
    } else if (patch.revoke === false) {
      sets.push('revoked_at = ?')
      params.push(null)
    }

    if (patch.expires_at !== undefined) {
      sets.push('expires_at = ?')
      params.push(patch.expires_at)
    } else if (patch.expires_in_days !== undefined) {
      const days = Math.max(1, Math.min(3650, Math.floor(patch.expires_in_days)))
      sets.push('expires_at = ?')
      params.push(new Date(Date.now() + days * 86_400_000).toISOString())
    }

    if (sets.length > 0) {
      params.push(tokenId)
      await this.db.execute(`UPDATE user_api_tokens SET ${sets.join(', ')} WHERE id = ?`, params)
    }

    return this.db.queryOne<AdminUserApiToken>(
      `SELECT
        t.id,
        t.user_id,
        u.name AS user_name,
        u.email AS user_email,
        u.locked_at AS user_locked_at,
        t.agent_name,
        t.label,
        t.token_prefix,
        t.expires_at,
        t.last_used_at,
        t.revoked_at,
        t.created_at
       FROM user_api_tokens t
       INNER JOIN users u ON u.id = t.user_id
       WHERE t.id = ?`,
      [tokenId]
    )
  }

  async getUserBoardPermissions(userId: string): Promise<AdminUserBoardPermission[] | null> {
    const userExists = await this.db.queryOne<{ id: string }>(
      'SELECT id FROM users WHERE id = ?',
      [userId]
    )
    if (!userExists) return null

    const rows = await this.db.query<{
      board_id: string
      board_name: string
      visibility: BoardVisibility
      owner_id: string | null
      member_role: BoardRole | null
      expires_at: string | null
    }>(
      `SELECT
        b.id AS board_id,
        b.name AS board_name,
        b.visibility AS visibility,
        b.owner_id AS owner_id,
        bm.role AS member_role,
        b.expires_at AS expires_at
       FROM boards b
       LEFT JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = ?
       ORDER BY b.updated_at DESC`,
      [userId]
    )

    const nowMs = Date.now()
    return rows
      .filter((r) => !r.expires_at || Date.parse(r.expires_at) > nowMs)
      .map((r) => {
        const isOwner = r.owner_id === userId
        const effective_access: AdminUserBoardPermission['effective_access'] = isOwner
          ? 'owner'
          : r.member_role
            ? r.member_role
            : r.visibility === 'link' || r.visibility === 'public'
              ? 'link_only'
              : 'none'
        return {
          board_id: r.board_id,
          board_name: r.board_name,
          visibility: r.visibility,
          is_owner: isOwner,
          member_role: r.member_role,
          effective_access,
        }
      })
  }

  async setUserBoardRole(
    userId: string,
    boardId: string,
    role: BoardRole | null
  ): Promise<AdminUserBoardPermission | null> {
    const userExists = await this.db.queryOne<{ id: string }>('SELECT id FROM users WHERE id = ?', [userId])
    const board = await this.db.queryOne<{ id: string; owner_id: string | null }>(
      'SELECT id, owner_id FROM boards WHERE id = ?',
      [boardId]
    )
    if (!userExists || !board) return null

    if (role === null) {
      await this.db.execute('DELETE FROM board_members WHERE board_id = ? AND user_id = ?', [
        boardId,
        userId,
      ])
      if (board.owner_id === userId) {
        await this.db.execute('UPDATE boards SET owner_id = NULL WHERE id = ?', [boardId])
      }
    } else {
      const now = new Date().toISOString()
      await this.db.execute(
        `INSERT INTO board_members (board_id, user_id, role, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(board_id, user_id) DO UPDATE SET role = excluded.role`,
        [boardId, userId, role, now]
      )
    }

    const all = await this.getUserBoardPermissions(userId)
    return all?.find((b) => b.board_id === boardId) ?? null
  }
}
