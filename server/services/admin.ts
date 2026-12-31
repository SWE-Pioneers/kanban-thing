import type {
  AdminBoardItem,
  AdminUserItem,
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
  created_at: string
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
      `SELECT id, email, name, phone, phone_verified, role, created_at
       FROM users
       ORDER BY created_at DESC`
    )
    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name,
      phone: row.phone,
      phone_verified: Boolean(row.phone_verified),
      role: row.role,
      created_at: row.created_at,
    }))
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
      `SELECT id, email, name, phone, phone_verified, role, created_at
       FROM users
       WHERE id = ?`,
      [userId]
    )
    if (!updated) return null
    return {
      id: updated.id,
      email: updated.email,
      name: updated.name,
      phone: updated.phone,
      phone_verified: Boolean(updated.phone_verified),
      role: updated.role,
      created_at: updated.created_at,
    }
  }
}
