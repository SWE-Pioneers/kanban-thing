import {
  BOARD_ACTIONS,
  type BoardAction,
  type BoardBriefResult,
  type BoardDuplicateResult,
  type BoardEvent,
  type BoardEventAction,
  type BoardEventEntityType,
  type BoardInfoResult,
  type BoardMember,
  type BoardNote,
  type BoardNotification,
  type BoardRead,
  type BoardRole,
  type BoardSharedRead,
  type BoardSummaryResult,
  type BoardSwitcherItem,
  type BoardTag,
  type BoardViewTokenResult,
  type BoardVisibility,
  type Card,
  type CardAssignee,
  type CardHistory,
  type CardImage,
  type CardLink,
  type CardRowInput,
  type Column,
  type ColumnRowInput,
  type DirectoryUser,
  type EffectiveBoardPermissions,
  type MyBoardSummary,
  type RelatedBoardRef,
  type RoleActionPolicy,
  type User,
  type UserActionPolicy,
  type UserActionPolicyInput,
  type WriteResult,
} from '../../shared/contracts'
import type { SqlDriver } from '../db/sql-driver'
import { hashPassword, verifyPassword } from '../security/crypto'
import {
  applyUserPolicyOverrides,
  buildEffectivePermissions,
  evaluateAbac,
  mergePolicies,
} from './rbac'
import { sendPushToUsers, type WebPushEnv } from './web-push'

interface BoardRow {
  id: string
  owner_id: string | null
  name: string
  visibility: BoardVisibility
  password_hash: string | null
  brief: string | null
  cover_image: string | null
  links_json: string | null
  related_board_ids_json: string | null
  view_token: string | null
  expires_at: string | null
  created_at: string
  updated_at: string
}

interface BoardEventRow {
  id: string
  board_id: string
  actor_id: string | null
  actor_name: string
  entity_type: BoardEventEntityType
  entity_id: string | null
  action: BoardEventAction
  summary: string
  diff_json: string | null
  created_at: string
}

type AccessLevel = 'read' | 'write' | 'delete' | 'admin' | 'password_change'

type AccessResult =
  | { ok: true; board: BoardRow; role: BoardRole | null }
  | { ok: false; status: Exclude<WriteResult, 'ok'> }

function isBoardExpired(expiresAt: string | null): boolean {
  if (!expiresAt) return false
  const parsed = Date.parse(expiresAt)
  return Number.isFinite(parsed) && parsed <= Date.now()
}

export interface AgentContext {
  agentName?: string | null
  ownerName?: string | null
}

interface CardDbRow {
  id: string
  column_id: string
  task_number: number | null
  title: string
  description: string | null
  color: string | null
  due_date: string | null
  position: number
  created_at: string
  created_by_id: string | null
  created_by_name: string | null
  assignees_json: string | null
  links_json: string | null
  images_json: string | null
}

interface BoardNoteDbRow {
  id: string
  board_id: string
  card_id: string | null
  card_title: string | null
  author_id: string | null
  author_name: string
  title: string
  body: string
  tagged_user_ids_json: string | null
  created_at: string
  updated_at: string
}

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function mapCardRow(row: CardDbRow): Card {
  return {
    id: row.id,
    column_id: row.column_id,
    task_number: row.task_number ?? null,
    title: row.title,
    description: row.description,
    color: row.color,
    due_date: row.due_date,
    position: row.position,
    created_at: row.created_at,
    created_by_id: row.created_by_id ?? null,
    created_by_name: row.created_by_name ?? null,
    assignees: parseJsonArray<CardAssignee>(row.assignees_json),
    links: parseJsonArray<CardLink>(row.links_json),
    images: parseJsonArray<CardImage>(row.images_json),
  }
}

function mapBoardEventRow(row: BoardEventRow): BoardEvent {
  return {
    id: row.id,
    board_id: row.board_id,
    actor_id: row.actor_id,
    actor_name: row.actor_name,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    action: row.action,
    summary: row.summary,
    diff: parseDiffJson(row.diff_json),
    created_at: row.created_at,
  }
}

function parseDiffJson(diffJson: string | null): Record<string, unknown> | null {
  if (!diffJson) return null
  try {
    const parsed: unknown = JSON.parse(diffJson)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return null
  } catch {
    return null
  }
}

export class KanbanService {
  constructor(
    private readonly db: SqlDriver,
    private readonly pushEnv?: WebPushEnv
  ) {}

  private async getBoardRow(boardId: string): Promise<BoardRow | null> {
    const row = await this.db.queryOne<BoardRow>(
      `SELECT id, owner_id, name, visibility, password_hash, brief,
              cover_image, links_json, related_board_ids_json,
              view_token, expires_at, created_at, updated_at
       FROM boards
       WHERE id = ?`,
      [boardId]
    )
    if (!row || isBoardExpired(row.expires_at)) {
      return null
    }
    return row
  }

  private async resolveRelatedBoards(ids: string[]): Promise<RelatedBoardRef[]> {
    const unique = [...new Set(ids)].filter(Boolean)
    if (unique.length === 0) return []
    const placeholders = unique.map(() => '?').join(', ')
    const rows = await this.db.query<{
      id: string
      name: string
      cover_image: string | null
      expires_at: string | null
    }>(
      `SELECT id, name, cover_image, expires_at
       FROM boards
       WHERE id IN (${placeholders})`,
      unique
    )
    const byId = new Map<string, RelatedBoardRef>(
      rows
        .filter((row) => !isBoardExpired(row.expires_at))
        .map((row) => [row.id, { id: row.id, name: row.name, cover_image: row.cover_image }])
    )
    return unique.map((id) => byId.get(id)).filter((item): item is RelatedBoardRef => item !== undefined)
  }

  private async getMemberRole(board: BoardRow, actor: User | null): Promise<BoardRole | null> {
    if (!actor) return null
    if (board.owner_id === actor.id) return 'owner'
    const row = await this.db.queryOne<{ role: BoardRole }>(
      'SELECT role FROM board_members WHERE board_id = ? AND user_id = ?',
      [board.id, actor.id]
    )
    return row?.role ?? null
  }

  private async resolveAccess(
    boardId: string,
    actor: User | null,
    passwordAttempt: string,
    level: AccessLevel,
    adminBypass: boolean = false
  ): Promise<AccessResult> {
    const board = await this.getBoardRow(boardId)
    if (!board) {
      return { ok: false, status: 'not_found' }
    }

    if (adminBypass) {
      return { ok: true, board, role: 'owner' }
    }

    const memberRole = await this.getMemberRole(board, actor)

    if (memberRole !== null) {
      if (memberRole === 'owner') {
        return { ok: true, board, role: 'owner' }
      }
      if (level === 'admin') {
        return { ok: false, status: 'forbidden' }
      }
      return { ok: true, board, role: memberRole }
    }

    // Non-member access
    if (level === 'admin') {
      return { ok: false, status: 'forbidden' }
    }

    if (board.visibility === 'private') {
      return { ok: false, status: 'forbidden' }
    }

    // visibility === 'link' or 'public'
    if (board.password_hash !== null) {
      const valid = await verifyPassword(passwordAttempt ?? '', board.password_hash)
      if (!valid) {
        return { ok: false, status: 'wrong_password' }
      }
    }

    // Owned boards can only be deleted (or have their password changed) by their owner
    if ((level === 'delete' || level === 'password_change') && board.owner_id !== null) {
      return { ok: false, status: 'forbidden' }
    }

    return { ok: true, board, role: null }
  }

  async loadBoardPolicies(boardId: string): Promise<RoleActionPolicy[]> {
    const rows = await this.db.query<{
      role: 'editor' | 'viewer'
      action: string
      allowed: number | boolean
      own_only: number | boolean
      assigned_only: number | boolean
      allowed_columns_json: string
    }>(
      `SELECT role, action, allowed, own_only, assigned_only, allowed_columns_json
       FROM board_role_policies
       WHERE board_id = ?`,
      [boardId]
    )

    const validActions = new Set<string>(BOARD_ACTIONS)
    const policies: RoleActionPolicy[] = []
    for (const row of rows) {
      if (!validActions.has(row.action)) continue
      policies.push({
        role: row.role,
        action: row.action as BoardAction,
        allowed: Boolean(row.allowed),
        own_only: Boolean(row.own_only),
        assigned_only: Boolean(row.assigned_only),
        allowed_columns: parseJsonArray<string>(row.allowed_columns_json),
      })
    }
    return policies
  }

  async loadBoardUserPolicies(boardId: string, userId: string): Promise<UserActionPolicy[]> {
    const rows = await this.db.query<{
      user_id: string
      action: string
      allowed: number | boolean
      own_only: number | boolean
      assigned_only: number | boolean
      allowed_columns_json: string
    }>(
      `SELECT user_id, action, allowed, own_only, assigned_only, allowed_columns_json
       FROM board_user_policies
       WHERE board_id = ? AND user_id = ?`,
      [boardId, userId]
    )

    const validActions = new Set<string>(BOARD_ACTIONS)
    const policies: UserActionPolicy[] = []
    for (const row of rows) {
      if (!validActions.has(row.action)) continue
      policies.push({
        user_id: row.user_id,
        action: row.action as BoardAction,
        allowed: Boolean(row.allowed),
        own_only: Boolean(row.own_only),
        assigned_only: Boolean(row.assigned_only),
        allowed_columns: parseJsonArray<string>(row.allowed_columns_json),
      })
    }
    return policies
  }

  private async getEffectivePermissions(
    board: BoardRow,
    role: BoardRole | null,
    actorId: string | null = null
  ): Promise<EffectiveBoardPermissions> {
    const isUnownedLinkOrPublic =
      board.owner_id === null && (board.visibility === 'link' || board.visibility === 'public')
    if (role === 'owner' || isUnownedLinkOrPublic) {
      return buildEffectivePermissions(role, [], isUnownedLinkOrPublic)
    }
    const stored = role !== null ? await this.loadBoardPolicies(board.id) : []
    const base = buildEffectivePermissions(role, stored, false)
    if (!actorId) return base
    const userOverrides = await this.loadBoardUserPolicies(board.id, actorId)
    return applyUserPolicyOverrides(base, userOverrides)
  }

  async canReadBoardForRealtime(
    boardId: string,
    actor: User | null,
    passwordAttempt: string = ''
  ): Promise<boolean> {
    const access = await this.resolveAccess(boardId, actor, passwordAttempt, 'read')
    return access.ok
  }

  private async resolveActorName(
    boardId: string,
    actor: User | null,
    agentContext?: AgentContext
  ): Promise<string> {
    const agentName = agentContext?.agentName?.trim()
    if (agentName) {
      let ownerName = agentContext?.ownerName?.trim() || actor?.name?.trim() || ''
      if (!ownerName) {
        const ownerRow = await this.db.queryOne<{ name: string | null }>(
          `SELECT u.name
           FROM boards b
           JOIN users u ON u.id = b.owner_id
           WHERE b.id = ?`,
          [boardId]
        )
        ownerName = ownerRow?.name?.trim() || 'Workspace'
      }
      const prefix = `${ownerName}-`
      return agentName.startsWith(prefix) ? agentName : `${prefix}${agentName}`
    }
    return actor?.name ?? 'Anonymous'
  }

  private async logEvent(params: {
    boardId: string
    actor: User | null
    agentContext?: AgentContext
    actorName?: string
    entityType: BoardEventEntityType
    entityId: string | null
    action: BoardEventAction
    summary: string
    diff?: Record<string, unknown> | null
    createdAt?: string
  }): Promise<void> {
    const now = params.createdAt ?? new Date().toISOString()
    const actorName =
      params.actorName ??
      (await this.resolveActorName(params.boardId, params.actor, params.agentContext))
    await this.db.execute(
      `INSERT INTO board_events
        (id, board_id, actor_id, actor_name, entity_type, entity_id, action, summary, diff_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        crypto.randomUUID(),
        params.boardId,
        params.actor?.id ?? null,
        actorName,
        params.entityType,
        params.entityId,
        params.action,
        params.summary,
        params.diff ? JSON.stringify(params.diff) : null,
        now,
      ]
    )
  }

  private async bumpGlobalStats(
    deltas: { boardsCreated?: number; cardsCreated?: number; cardsMoved?: number },
    nowIso: string
  ): Promise<void> {
    const b = deltas.boardsCreated ?? 0
    const c = deltas.cardsCreated ?? 0
    const m = deltas.cardsMoved ?? 0
    if (b === 0 && c === 0 && m === 0) return

    const updated = await this.db.execute(
      `UPDATE global_stats
       SET boards_created = boards_created + ?,
           cards_created = cards_created + ?,
           cards_moved = cards_moved + ?,
           last_updated = ?
       WHERE id = 1`,
      [b, c, m, nowIso]
    )

    if (updated.changes === 0) {
      await this.db.execute(
        `INSERT INTO global_stats (id, boards_created, cards_created, cards_moved, last_updated)
         VALUES (1, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           boards_created = global_stats.boards_created + excluded.boards_created,
           cards_created = global_stats.cards_created + excluded.cards_created,
           cards_moved = global_stats.cards_moved + excluded.cards_moved,
           last_updated = excluded.last_updated`,
        [b, c, m, nowIso]
      )
    }
  }

  // -------------------------------------------------------------------------
  // 18 Core RPCs
  // -------------------------------------------------------------------------

  async boardCreate(
    params: {
      name_param?: string
      password_param?: string | null
      extra_columns?: string[]
      days_param?: number | null
      visibility_param?: BoardVisibility
    },
    actor: User | null
  ): Promise<string> {
    const now = new Date().toISOString()
    const boardId = crypto.randomUUID()
    const boardName = params.name_param?.trim() || 'Untitled Board'
    const ownerId = actor?.id ?? null
    const visibility: BoardVisibility = actor ? (params.visibility_param ?? 'private') : 'link'
    const passwordHash =
      params.password_param && params.password_param.length > 0
        ? await hashPassword(params.password_param)
        : null
    const days = params.days_param ?? 0
    const expiresAt =
      days > 0 ? new Date(Date.now() + days * 86_400_000).toISOString() : null

    await this.db.execute(
      `INSERT INTO boards
        (id, owner_id, name, visibility, password_hash, brief, view_token, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`,
      [boardId, ownerId, boardName, visibility, passwordHash, expiresAt, now, now]
    )

    if (actor) {
      await this.db.execute(
        'INSERT INTO board_members (board_id, user_id, role, created_at) VALUES (?, ?, ?, ?)',
        [boardId, actor.id, 'owner', now]
      )
    }

    // Default Backlog column at position -1
    await this.db.execute(
      'INSERT INTO columns (id, board_id, name, position, created_at) VALUES (?, ?, ?, ?, ?)',
      [crypto.randomUUID(), boardId, 'Backlog', -1, now]
    )

    const extraColumns = params.extra_columns ?? []
    for (let i = 0; i < extraColumns.length; i++) {
      const colName = extraColumns[i].trim()
      if (!colName) continue
      await this.db.execute(
        'INSERT INTO columns (id, board_id, name, position, created_at) VALUES (?, ?, ?, ?, ?)',
        [crypto.randomUUID(), boardId, colName, i, now]
      )
    }

    await this.bumpGlobalStats({ boardsCreated: 1 }, now)
    await this.logEvent({
      boardId,
      actor,
      entityType: 'board',
      entityId: boardId,
      action: 'created',
      summary: `Created board "${boardName}"`,
      diff: { visibility, expires_at: expiresAt },
      createdAt: now,
    })

    return boardId
  }

  async boardRead(
    params: { board_id_param: string; password_attempt?: string; include_history?: boolean },
    actor: User | null,
    options?: { adminBypass?: boolean }
  ): Promise<BoardRead> {
    const access = await this.resolveAccess(
      params.board_id_param,
      actor,
      params.password_attempt ?? '',
      'read',
      options?.adminBypass ?? false
    )
    if (!access.ok) {
      return { status: access.status }
    }

    const { board, role } = access
    const permissions = await this.getEffectivePermissions(board, role, actor?.id ?? null)
    if (!evaluateAbac(permissions['board:read'], { actorId: actor?.id ?? null })) {
      return { status: 'forbidden' }
    }

    const columns = await this.db.query<Column>(
      `SELECT id, board_id, name, position, created_at
       FROM columns
       WHERE board_id = ?
       ORDER BY position ASC, created_at ASC`,
      [board.id]
    )

    const cardRows = await this.db.query<CardDbRow>(
      `SELECT cards.id, cards.column_id, cards.task_number, cards.title, cards.description, cards.color,
              cards.due_date, cards.position, cards.created_at,
              cards.created_by_id, cards.created_by_name,
              cards.assignees_json, cards.links_json, cards.images_json
       FROM cards
       JOIN columns ON columns.id = cards.column_id
       WHERE columns.board_id = ?
       ORDER BY cards.position ASC, cards.created_at ASC`,
      [board.id]
    )
    const tags = await this.db.query<BoardTag>(
      `SELECT id, board_id, name, color
       FROM tags
       WHERE board_id = ?
       ORDER BY LOWER(name) ASC, name ASC`,
      [board.id]
    )

    const cardTagRows = await this.db.query<{ card_id: string; tag_id: string }>(
      `SELECT card_tags.card_id, card_tags.tag_id
       FROM card_tags
       JOIN tags ON tags.id = card_tags.tag_id
       WHERE tags.board_id = ?`,
      [board.id]
    )
    const tagsByCard = new Map<string, string[]>()
    for (const row of cardTagRows) {
      const list = tagsByCard.get(row.card_id)
      if (list) list.push(row.tag_id)
      else tagsByCard.set(row.card_id, [row.tag_id])
    }

    const cards = cardRows.map((row) => ({
      ...mapCardRow(row),
      tag_ids: tagsByCard.get(row.id) ?? [],
    }))

    const cardHistory = params.include_history
      ? await this.db.query<CardHistory>(
          `SELECT card_history.id, card_history.card_id, card_history.from_column,
                  card_history.to_column, card_history.timestamp
           FROM card_history
           JOIN cards ON cards.id = card_history.card_id
           JOIN columns ON columns.id = cards.column_id
           WHERE columns.board_id = ?
           ORDER BY card_history.timestamp ASC`,
          [board.id]
        )
      : []

    const eventRows = params.include_history
      ? await this.db.query<BoardEventRow>(
          `SELECT id, board_id, actor_id, actor_name, entity_type, entity_id,
                  action, summary, diff_json, created_at
           FROM board_events
           WHERE board_id = ?
           ORDER BY created_at DESC, id DESC
           LIMIT 250`,
          [board.id]
        )
      : []
    const events = eventRows.map(mapBoardEventRow)

    const boardLinks = parseJsonArray<CardLink>(board.links_json)
    const relatedBoardIds = parseJsonArray<string>(board.related_board_ids_json)
    const relatedBoards = await this.resolveRelatedBoards(relatedBoardIds)

    return {
      status: 'ok',
      board: {
        id: board.id,
        created_at: board.created_at,
        name: board.name,
        expires_at: board.expires_at,
        requires_password: board.password_hash !== null,
        visibility: board.visibility,
        owner_id: board.owner_id,
        role,
        cover_image: board.cover_image ?? null,
        links: boardLinks,
        related_boards: relatedBoards,
      },
      columns,
      cards,
      tags,
      card_history: cardHistory,
      ...(params.include_history ? { events } : {}),
      permissions,
    }
  }

  async boardSaveCards(
    params: {
      board_id_param: string
      password_attempt?: string
      cards_param?: CardRowInput[]
      delete_ids?: string[]
    },
    actor: User | null,
    agentContext?: AgentContext,
    options?: { adminBypass?: boolean }
  ): Promise<WriteResult> {
    const access = await this.resolveAccess(
      params.board_id_param,
      actor,
      params.password_attempt ?? '',
      'write',
      options?.adminBypass ?? false
    )
    if (!access.ok) return access.status

    const boardId = access.board.id
    const now = new Date().toISOString()
    const actorId = actor?.id ?? null
    const permissions = await this.getEffectivePermissions(access.board, access.role, actor?.id ?? null)

    const boardColumns = await this.db.query<{ id: string; name: string }>(
      'SELECT id, name FROM columns WHERE board_id = ?',
      [boardId]
    )
    const columnNames = new Map(boardColumns.map((col) => [col.id, col.name]))

    const incomingCards = params.cards_param ?? []
    for (const card of incomingCards) {
      if (!columnNames.has(card.column_id)) {
        return 'forbidden'
      }
    }

    const existingCards = await this.db.query<CardDbRow>(
      `SELECT cards.id, cards.column_id, cards.task_number, cards.title, cards.description, cards.color,
              cards.due_date, cards.position, cards.created_at,
              cards.created_by_id, cards.created_by_name,
              cards.assignees_json, cards.links_json, cards.images_json
       FROM cards
       JOIN columns ON columns.id = cards.column_id
       WHERE columns.board_id = ?`,
      [boardId]
    )
    const existingMap = new Map(existingCards.map((c) => [c.id, c]))

    const boardTags = await this.db.query<{ id: string }>(
      'SELECT id FROM tags WHERE board_id = ?',
      [boardId]
    )
    const validTagIds = new Set(boardTags.map((t) => t.id))
    const existingTagRows = await this.db.query<{ card_id: string; tag_id: string }>(
      `SELECT card_tags.card_id, card_tags.tag_id
       FROM card_tags
       JOIN tags ON tags.id = card_tags.tag_id
       WHERE tags.board_id = ?`,
      [boardId]
    )
    const existingTagsByCard = new Map<string, string[]>()
    for (const row of existingTagRows) {
      const list = existingTagsByCard.get(row.card_id)
      if (list) list.push(row.tag_id)
      else existingTagsByCard.set(row.card_id, [row.tag_id])
    }

    // Verify no incoming card attempts to hijack a card ID belonging to another board
    for (const card of incomingCards) {
      if (!existingMap.has(card.id)) {
        const collision = await this.db.queryOne<{ id: string }>(
          'SELECT id FROM cards WHERE id = ?',
          [card.id]
        )
        if (collision) {
          return 'forbidden'
        }
      }
    }

    // ABAC pre-flight check for all deletions, inserts, and updates
    const deleteIds = params.delete_ids ?? []
    for (const deleteId of deleteIds) {
      const existing = existingMap.get(deleteId)
      if (!existing) continue
      const existingAssignees = parseJsonArray<CardAssignee>(existing.assignees_json).map(
        (a) => a.user_id
      )
      if (
        !evaluateAbac(permissions['card:delete'], {
          actorId,
          resourceOwnerId: existing.created_by_id,
          assigneeIds: existingAssignees,
          columnId: existing.column_id,
        })
      ) {
        return 'forbidden'
      }
    }

    for (const card of incomingCards) {
      const existing = existingMap.get(card.id)
      if (!existing) {
        if (
          !evaluateAbac(permissions['card:create'], {
            actorId,
            columnId: card.column_id,
          })
        ) {
          return 'forbidden'
        }
      } else {
        const existingAssignees = parseJsonArray<CardAssignee>(existing.assignees_json)
        const existingAssigneeIds = existingAssignees.map((a) => a.user_id)
        const movedColumn = existing.column_id !== card.column_id
        const positionChanged = existing.position !== card.position

        const prevLinks = parseJsonArray<CardLink>(existing.links_json)
        const prevImages = parseJsonArray<CardImage>(existing.images_json)
        const prevTagIds = [...(existingTagsByCard.get(card.id) ?? [])].sort()
        const nextNormalizedTagIds =
          card.tag_ids !== undefined
            ? [...new Set(card.tag_ids.filter((tid) => validTagIds.has(tid)))].sort()
            : prevTagIds
        const nonPositionChanged =
          existing.title !== card.title ||
          (existing.description ?? null) !== (card.description ?? null) ||
          (existing.color ?? null) !== (card.color ?? null) ||
          (existing.due_date ?? null) !== (card.due_date ?? null) ||
          (card.assignees !== undefined &&
            JSON.stringify(existingAssignees) !== JSON.stringify(card.assignees)) ||
          (card.links !== undefined &&
            JSON.stringify(prevLinks) !== JSON.stringify(card.links)) ||
          (card.images !== undefined &&
            JSON.stringify(prevImages) !== JSON.stringify(card.images)) ||
          (card.tag_ids !== undefined &&
            JSON.stringify(prevTagIds) !== JSON.stringify(nextNormalizedTagIds))

        if (movedColumn || positionChanged) {
          if (
            !evaluateAbac(permissions['card:move'], {
              actorId,
              resourceOwnerId: existing.created_by_id,
              assigneeIds: existingAssigneeIds,
              columnId: existing.column_id,
            })
          ) {
            return 'forbidden'
          }
        }

        if (nonPositionChanged) {
          if (
            !evaluateAbac(permissions['card:edit'], {
              actorId,
              resourceOwnerId: existing.created_by_id,
              assigneeIds: existingAssigneeIds,
              columnId: existing.column_id,
            })
          ) {
            return 'forbidden'
          }
        }
      }
    }

    const actorName = await this.resolveActorName(boardId, actor, agentContext)

    // Deletions scoped strictly to this board
    for (const deleteId of deleteIds) {
      const existing = existingMap.get(deleteId)
      if (!existing) continue
      await this.db.execute('DELETE FROM cards WHERE id = ?', [deleteId])
      existingMap.delete(deleteId)
      await this.logEvent({
        boardId,
        actor,
        actorName,
        entityType: 'card',
        entityId: deleteId,
        action: 'deleted',
        summary: `Deleted card "${existing.title}"`,
        diff: {
          title: existing.title,
          column: columnNames.get(existing.column_id) ?? null,
        },
        createdAt: now,
      })
    }

    let createdCount = 0
    let movedCount = 0
    const maxRow = await this.db.queryOne<{ max_num: number }>(
      `SELECT COALESCE(MAX(c.task_number), 0) AS max_num
       FROM cards c
       JOIN columns col ON col.id = c.column_id
       WHERE col.board_id = ?`,
      [boardId]
    )
    let nextTaskNumber = (maxRow?.max_num ?? 0) + 1

    for (const card of incomingCards) {
      const existing = existingMap.get(card.id)
      const destColName = columnNames.get(card.column_id) ?? 'Unknown'

      if (!existing) {
        const assignees = card.assignees ?? []
        const links = card.links ?? []
        const images = card.images ?? []
        const taskNumber = nextTaskNumber++

        await this.db.execute(
          `INSERT INTO cards (id, column_id, title, description, color, due_date, position, created_at, created_by_id, created_by_name, task_number, assignees_json, links_json, images_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            card.id,
            card.column_id,
            card.title,
            card.description ?? null,
            card.color ?? null,
            card.due_date ?? null,
            card.position,
            now,
            actor?.id ?? null,
            actorName,
            taskNumber,
            JSON.stringify(assignees),
            JSON.stringify(links),
            JSON.stringify(images),
          ]
        )
        createdCount++

        const initialTagIds = [...new Set((card.tag_ids ?? []).filter((tid) => validTagIds.has(tid)))]
        for (const tagId of initialTagIds) {
          await this.db.execute(
            'INSERT INTO card_tags (card_id, tag_id) VALUES (?, ?) ON CONFLICT (card_id, tag_id) DO NOTHING',
            [card.id, tagId]
          )
        }

        const newlyAssignedIds = [
          ...new Set(assignees.map((a) => a.user_id)),
        ].filter((uid) => uid !== actor?.id)
        if (newlyAssignedIds.length > 0) {
          await this.insertNotifications({
            boardId,
            recipientUserIds: newlyAssignedIds,
            actorId: actor?.id ?? null,
            actorName,
            sourceType: 'card',
            sourceId: card.id,
            message: `${actorName} assigned you to card "${card.title}"`,
            createdAt: now,
          })
        }

        await this.logEvent({
          boardId,
          actor,
          actorName,
          entityType: 'card',
          entityId: card.id,
          action: 'created',
          summary: `Created card "${card.title}" in ${destColName}`,
          diff: { title: card.title, column_id: card.column_id, column: destColName },
          createdAt: now,
        })
      } else {
        const fromColName = columnNames.get(existing.column_id) ?? 'Unknown'
        const moved = existing.column_id !== card.column_id

        if (moved) {
          await this.db.execute(
            `INSERT INTO card_history (id, card_id, from_column, to_column, timestamp)
             VALUES (?, ?, ?, ?, ?)`,
            [crypto.randomUUID(), card.id, fromColName, destColName, now]
          )
          movedCount++
          await this.logEvent({
            boardId,
            actor,
            actorName,
            entityType: 'card',
            entityId: card.id,
            action: 'moved',
            summary: `Moved card "${card.title}" from ${fromColName} to ${destColName}`,
            diff: { from_column: fromColName, to_column: destColName },
            createdAt: now,
          })
        }

        const prevAssignees = parseJsonArray<CardAssignee>(existing.assignees_json)
        const prevLinks = parseJsonArray<CardLink>(existing.links_json)
        const prevImages = parseJsonArray<CardImage>(existing.images_json)

        const nextAssignees = card.assignees !== undefined ? card.assignees : prevAssignees
        const nextLinks = card.links !== undefined ? card.links : prevLinks
        const nextImages = card.images !== undefined ? card.images : prevImages

        const nextAssigneesJson = JSON.stringify(nextAssignees)
        const nextLinksJson = JSON.stringify(nextLinks)
        const nextImagesJson = JSON.stringify(nextImages)

        const changes: Record<string, unknown> = {}
        const changedFields: string[] = []
        const fieldLabels: Record<string, string> = {
          title: 'title',
          description: 'description',
          color: 'color',
          due_date: 'due date',
          assignees: 'assignees',
          links: 'links',
          images: 'images',
          labels: 'labels',
        }
        if (existing.title !== card.title) {
          changes.title = { from: existing.title, to: card.title }
          changedFields.push('title')
        }
        if ((existing.description ?? null) !== (card.description ?? null)) {
          changes.description = { from: existing.description ?? null, to: card.description ?? null }
          changedFields.push('description')
        }
        if ((existing.color ?? null) !== (card.color ?? null)) {
          changes.color = { from: existing.color ?? null, to: card.color ?? null }
          changedFields.push('color')
        }
        if ((existing.due_date ?? null) !== (card.due_date ?? null)) {
          changes.due_date = { from: existing.due_date ?? null, to: card.due_date ?? null }
          changedFields.push('due_date')
        }
        if (card.assignees !== undefined && JSON.stringify(prevAssignees) !== nextAssigneesJson) {
          changes.assignees = {
            from: prevAssignees.map((a) => a.name),
            to: nextAssignees.map((a) => a.name),
          }
          changedFields.push('assignees')
        }
        if (card.links !== undefined && JSON.stringify(prevLinks) !== nextLinksJson) {
          changes.links_count = nextLinks.length
          changedFields.push('links')
        }
        if (card.images !== undefined && JSON.stringify(prevImages) !== nextImagesJson) {
          changes.images_count = nextImages.length
          changedFields.push('images')
        }
        const prevCardTagIds = [...(existingTagsByCard.get(card.id) ?? [])].sort()
        const nextCardTagIds =
          card.tag_ids !== undefined
            ? [...new Set(card.tag_ids.filter((tid) => validTagIds.has(tid)))].sort()
            : prevCardTagIds
        const tagsChanged =
          card.tag_ids !== undefined &&
          JSON.stringify(prevCardTagIds) !== JSON.stringify(nextCardTagIds)
        if (tagsChanged) {
          changes.labels_count = nextCardTagIds.length
          changedFields.push('labels')
        }

        await this.db.execute(
          `UPDATE cards
           SET column_id = ?, title = ?, description = ?, color = ?, due_date = ?, position = ?,
               assignees_json = ?, links_json = ?, images_json = ?
           WHERE id = ?`,
          [
            card.column_id,
            card.title,
            card.description ?? null,
            card.color ?? null,
            card.due_date ?? null,
            card.position,
            nextAssigneesJson,
            nextLinksJson,
            nextImagesJson,
            card.id,
          ]
        )

        if (tagsChanged) {
          await this.db.execute('DELETE FROM card_tags WHERE card_id = ?', [card.id])
          for (const tagId of nextCardTagIds) {
            await this.db.execute(
              'INSERT INTO card_tags (card_id, tag_id) VALUES (?, ?) ON CONFLICT (card_id, tag_id) DO NOTHING',
              [card.id, tagId]
            )
          }
        }

        if (card.assignees !== undefined) {
          const prevAssigneeIds = new Set(prevAssignees.map((a) => a.user_id))
          const newlyAssignedIds = [
            ...new Set(nextAssignees.map((a) => a.user_id)),
          ].filter((uid) => !prevAssigneeIds.has(uid) && uid !== actor?.id)

          if (newlyAssignedIds.length > 0) {
            await this.insertNotifications({
              boardId,
              recipientUserIds: newlyAssignedIds,
              actorId: actor?.id ?? null,
              actorName,
              sourceType: 'card',
              sourceId: card.id,
              message: `${actorName} assigned you to card "${card.title}"`,
              createdAt: now,
            })
          }
        }

        if (Object.keys(changes).length > 0) {
          changes.changedFields = changedFields
          const fieldSummary = changedFields.map((f) => fieldLabels[f] ?? f).join(', ')
          await this.logEvent({
            boardId,
            actor,
            actorName,
            entityType: 'card',
            entityId: card.id,
            action: 'updated',
            summary: fieldSummary
              ? `Updated card "${card.title}" (${fieldSummary})`
              : `Updated card "${card.title}"`,
            diff: changes,
            createdAt: now,
          })
        }
      }
    }

    await this.bumpGlobalStats({ cardsCreated: createdCount, cardsMoved: movedCount }, now)
    await this.db.execute('UPDATE boards SET updated_at = ? WHERE id = ?', [now, boardId])

    return 'ok'
  }

  async boardSaveColumns(
    params: {
      board_id_param: string
      password_attempt?: string
      columns_param?: ColumnRowInput[]
      delete_ids?: string[]
    },
    actor: User | null,
    agentContext?: AgentContext
  ): Promise<WriteResult> {
    const access = await this.resolveAccess(
      params.board_id_param,
      actor,
      params.password_attempt ?? '',
      'write'
    )
    if (!access.ok) return access.status

    const boardId = access.board.id
    const now = new Date().toISOString()
    const actorId = actor?.id ?? null
    const permissions = await this.getEffectivePermissions(access.board, access.role, actor?.id ?? null)

    const existingCols = await this.db.query<Column>(
      'SELECT id, board_id, name, position, created_at FROM columns WHERE board_id = ?',
      [boardId]
    )
    const existingMap = new Map(existingCols.map((c) => [c.id, c]))

    const incomingCols = params.columns_param ?? []
    for (const col of incomingCols) {
      if (!existingMap.has(col.id)) {
        const collision = await this.db.queryOne<{ id: string }>(
          'SELECT id FROM columns WHERE id = ?',
          [col.id]
        )
        if (collision) {
          return 'forbidden'
        }
      }
    }

    // ABAC pre-flight check for all column deletions, inserts, and updates
    const deleteIds = params.delete_ids ?? []
    for (const deleteId of deleteIds) {
      const existing = existingMap.get(deleteId)
      if (!existing) continue
      if (
        !evaluateAbac(permissions['column:delete'], {
          actorId,
          columnId: deleteId,
        })
      ) {
        return 'forbidden'
      }
    }

    for (const col of incomingCols) {
      const existing = existingMap.get(col.id)
      if (!existing) {
        if (!evaluateAbac(permissions['column:create'], { actorId })) {
          return 'forbidden'
        }
      } else if (existing.name !== col.name || existing.position !== col.position) {
        if (
          !evaluateAbac(permissions['column:edit'], {
            actorId,
            columnId: col.id,
          })
        ) {
          return 'forbidden'
        }
      }
    }

    for (const deleteId of deleteIds) {
      const existing = existingMap.get(deleteId)
      if (!existing) continue
      await this.db.execute('DELETE FROM columns WHERE id = ? AND board_id = ?', [deleteId, boardId])
      existingMap.delete(deleteId)
      await this.logEvent({
        boardId,
        actor,
        agentContext,
        entityType: 'column',
        entityId: deleteId,
        action: 'deleted',
        summary: `Deleted column "${existing.name}"`,
        diff: { name: existing.name },
        createdAt: now,
      })
    }

    for (const col of incomingCols) {
      const existing = existingMap.get(col.id)
      if (!existing) {
        await this.db.execute(
          'INSERT INTO columns (id, board_id, name, position, created_at) VALUES (?, ?, ?, ?, ?)',
          [col.id, boardId, col.name, col.position, now]
        )
        await this.logEvent({
          boardId,
          actor,
          agentContext,
          entityType: 'column',
          entityId: col.id,
          action: 'created',
          summary: `Created column "${col.name}"`,
          diff: { name: col.name, position: col.position },
          createdAt: now,
        })
      } else {
        await this.db.execute(
          'UPDATE columns SET name = ?, position = ? WHERE id = ? AND board_id = ?',
          [col.name, col.position, col.id, boardId]
        )
        if (existing.name !== col.name) {
          await this.logEvent({
            boardId,
            actor,
            agentContext,
            entityType: 'column',
            entityId: col.id,
            action: 'updated',
            summary: `Renamed column "${existing.name}" to "${col.name}"`,
            diff: { from: existing.name, to: col.name },
            createdAt: now,
          })
        }
      }
    }

    await this.db.execute('UPDATE boards SET updated_at = ? WHERE id = ?', [now, boardId])
    return 'ok'
  }

  async boardRename(
    params: { board_id_param: string; password_attempt?: string; new_name: string },
    actor: User | null,
    agentContext?: AgentContext
  ): Promise<WriteResult> {
    const access = await this.resolveAccess(
      params.board_id_param,
      actor,
      params.password_attempt ?? '',
      'write'
    )
    if (!access.ok) return access.status

    const permissions = await this.getEffectivePermissions(access.board, access.role, actor?.id ?? null)
    if (!evaluateAbac(permissions['board:manage'], { actorId: actor?.id ?? null })) {
      return 'forbidden'
    }

    const now = new Date().toISOString()
    const trimmed = params.new_name.trim() || 'Untitled Board'

    await this.db.execute('UPDATE boards SET name = ?, updated_at = ? WHERE id = ?', [
      trimmed,
      now,
      access.board.id,
    ])

    await this.logEvent({
      boardId: access.board.id,
      actor,
      agentContext,
      entityType: 'board',
      entityId: access.board.id,
      action: 'renamed',
      summary: `Renamed board to "${trimmed}"`,
      diff: { from: access.board.name, to: trimmed },
      createdAt: now,
    })

    return 'ok'
  }

  async boardDelete(
    params: { board_id_param: string; password_attempt?: string },
    actor: User | null,
    _agentContext?: AgentContext
  ): Promise<WriteResult> {
    const access = await this.resolveAccess(
      params.board_id_param,
      actor,
      params.password_attempt ?? '',
      'delete'
    )
    if (!access.ok) return access.status

    const permissions = await this.getEffectivePermissions(access.board, access.role, actor?.id ?? null)
    if (!evaluateAbac(permissions['board:manage'], { actorId: actor?.id ?? null })) {
      return 'forbidden'
    }

    await this.db.execute('DELETE FROM boards WHERE id = ?', [access.board.id])
    return 'ok'
  }

  async boardSetPassword(
    params: { board_id_param: string; current_password?: string; new_password?: string },
    actor: User | null
  ): Promise<WriteResult> {
    const access = await this.resolveAccess(
      params.board_id_param,
      actor,
      params.current_password ?? '',
      'password_change'
    )
    if (!access.ok) return access.status

    const permissions = await this.getEffectivePermissions(access.board, access.role, actor?.id ?? null)
    if (!evaluateAbac(permissions['board:manage'], { actorId: actor?.id ?? null })) {
      return 'forbidden'
    }

    const now = new Date().toISOString()
    const newHash =
      params.new_password && params.new_password.length > 0
        ? await hashPassword(params.new_password)
        : null

    await this.db.execute('UPDATE boards SET password_hash = ?, updated_at = ? WHERE id = ?', [
      newHash,
      now,
      access.board.id,
    ])

    await this.logEvent({
      boardId: access.board.id,
      actor,
      entityType: 'board',
      entityId: access.board.id,
      action: 'password_changed',
      summary: newHash ? 'Board password updated' : 'Board password removed',
      createdAt: now,
    })

    return 'ok'
  }

  async boardRequiresPassword(
    params: { board_id_param: string },
    actor: User | null
  ): Promise<boolean> {
    const board = await this.getBoardRow(params.board_id_param)
    if (!board) return false

    const memberRole = await this.getMemberRole(board, actor)
    if (memberRole !== null) return false

    // Do not leak whether a private board has a password
    if (board.visibility === 'private') return false

    return board.password_hash !== null
  }

  async boardCheckPassword(
    params: { board_id_param: string; password_attempt?: string },
    actor: User | null
  ): Promise<WriteResult> {
    const access = await this.resolveAccess(
      params.board_id_param,
      actor,
      params.password_attempt ?? '',
      'read'
    )
    return access.ok ? 'ok' : access.status
  }

  async boardDuplicate(
    params: {
      board_id_param: string
      password_attempt?: string
      new_name?: string
      include_cards?: boolean
      days_param?: number | null
    },
    actor: User | null,
    agentContext?: AgentContext
  ): Promise<BoardDuplicateResult> {
    const access = await this.resolveAccess(
      params.board_id_param,
      actor,
      params.password_attempt ?? '',
      'read'
    )
    if (!access.ok) {
      return { status: access.status }
    }

    const source = access.board
    const now = new Date().toISOString()
    const newBoardId = crypto.randomUUID()
    const copyName = params.new_name?.trim() || `${source.name} (copy)`
    const ownerId = actor?.id ?? null
    const visibility: BoardVisibility = actor ? 'private' : 'link'
    const passwordHash = actor ? null : source.password_hash
    const days = params.days_param ?? 0
    const expiresAt =
      days > 0 ? new Date(Date.now() + days * 86_400_000).toISOString() : null

    await this.db.execute(
      `INSERT INTO boards
        (id, owner_id, name, visibility, password_hash, brief, view_token, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
      [newBoardId, ownerId, copyName, visibility, passwordHash, source.brief, expiresAt, now, now]
    )

    if (actor) {
      await this.db.execute(
        'INSERT INTO board_members (board_id, user_id, role, created_at) VALUES (?, ?, ?, ?)',
        [newBoardId, actor.id, 'owner', now]
      )
    }

    const sourceColumns = await this.db.query<Column>(
      'SELECT id, board_id, name, position, created_at FROM columns WHERE board_id = ? ORDER BY position ASC',
      [source.id]
    )

    const colIdMap = new Map<string, string>()
    for (const col of sourceColumns) {
      const newColId = crypto.randomUUID()
      colIdMap.set(col.id, newColId)
      await this.db.execute(
        'INSERT INTO columns (id, board_id, name, position, created_at) VALUES (?, ?, ?, ?, ?)',
        [newColId, newBoardId, col.name, col.position, now]
      )
    }

    const sourceTags = await this.db.query<BoardTag>(
      'SELECT id, board_id, name, color FROM tags WHERE board_id = ?',
      [source.id]
    )
    const tagIdMap = new Map<string, string>()
    for (const tag of sourceTags) {
      const newTagId = crypto.randomUUID()
      tagIdMap.set(tag.id, newTagId)
      await this.db.execute(
        'INSERT INTO tags (id, board_id, name, color) VALUES (?, ?, ?, ?)',
        [newTagId, newBoardId, tag.name, tag.color ?? null]
      )
    }

    let copiedCardsCount = 0
    if (params.include_cards !== false) {
      const sourceCards = await this.db.query<CardDbRow>(
        `SELECT cards.id, cards.column_id, cards.task_number, cards.title, cards.description, cards.color,
                cards.due_date, cards.position, cards.created_at,
                cards.created_by_id, cards.created_by_name,
                cards.assignees_json, cards.links_json, cards.images_json
         FROM cards
         JOIN columns ON columns.id = cards.column_id
         WHERE columns.board_id = ?
         ORDER BY cards.position ASC`,
        [source.id]
      )

      const sourceCardTags = await this.db.query<{ card_id: string; tag_id: string }>(
        `SELECT card_tags.card_id, card_tags.tag_id
         FROM card_tags
         JOIN tags ON tags.id = card_tags.tag_id
         WHERE tags.board_id = ?`,
        [source.id]
      )
      const sourceTagsByCard = new Map<string, string[]>()
      for (const row of sourceCardTags) {
        const list = sourceTagsByCard.get(row.card_id)
        if (list) list.push(row.tag_id)
        else sourceTagsByCard.set(row.card_id, [row.tag_id])
      }

      for (const card of sourceCards) {
        const mappedColId = colIdMap.get(card.column_id)
        if (!mappedColId) continue
        const newCardId = crypto.randomUUID()
        await this.db.execute(
          `INSERT INTO cards (id, column_id, task_number, title, description, color, due_date, position, created_at, assignees_json, links_json, images_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newCardId,
            mappedColId,
            card.task_number ?? null,
            card.title,
            card.description ?? null,
            card.color ?? null,
            card.due_date ?? null,
            card.position,
            now,
            card.assignees_json ?? '[]',
            card.links_json ?? '[]',
            card.images_json ?? '[]',
          ]
        )
        for (const oldTagId of sourceTagsByCard.get(card.id) ?? []) {
          const mappedTagId = tagIdMap.get(oldTagId)
          if (mappedTagId) {
            await this.db.execute(
              'INSERT INTO card_tags (card_id, tag_id) VALUES (?, ?) ON CONFLICT (card_id, tag_id) DO NOTHING',
              [newCardId, mappedTagId]
            )
          }
        }
        copiedCardsCount++
      }
    }

    await this.bumpGlobalStats({ boardsCreated: 1, cardsCreated: copiedCardsCount }, now)
    await this.logEvent({
      boardId: newBoardId,
      actor,
      agentContext,
      entityType: 'board',
      entityId: newBoardId,
      action: 'duplicated',
      summary: `Duplicated from "${source.name}"`,
      diff: { source_board_id: source.id, include_cards: params.include_cards !== false },
      createdAt: now,
    })

    return { status: 'ok', board_id: newBoardId }
  }

  async boardBrief(
    params: { board_id_param: string; password_attempt?: string },
    actor: User | null
  ): Promise<BoardBriefResult> {
    const access = await this.resolveAccess(
      params.board_id_param,
      actor,
      params.password_attempt ?? '',
      'read'
    )
    if (!access.ok) return { status: access.status }
    return { status: 'ok', brief: access.board.brief }
  }

  async getBoardInfo(
    boardId: string,
    actor: User | null,
    passwordAttempt = ''
  ): Promise<BoardInfoResult> {
    const access = await this.resolveAccess(boardId, actor, passwordAttempt, 'read')
    if (!access.ok) return { status: access.status }
    const links = parseJsonArray<CardLink>(access.board.links_json)
    const relatedIds = parseJsonArray<string>(access.board.related_board_ids_json)
    const related_boards = await this.resolveRelatedBoards(relatedIds)
    return {
      status: 'ok',
      brief: access.board.brief ?? null,
      cover_image: access.board.cover_image ?? null,
      links,
      related_boards,
    }
  }

  async updateBoardInfo(
    boardId: string,
    actor: User | null,
    passwordAttempt: string,
    input: {
      brief?: string | null
      cover_image?: string | null
      links?: CardLink[]
      related_board_ids?: string[]
    }
  ): Promise<BoardInfoResult> {
    const access = await this.resolveAccess(boardId, actor, passwordAttempt, 'write')
    if (!access.ok) return { status: access.status }

    const permissions = await this.getEffectivePermissions(access.board, access.role, actor?.id ?? null)
    const canEditBrief = evaluateAbac(permissions['board:brief_edit'], {
      actorId: actor?.id ?? null,
    })
    const canManageBoard = evaluateAbac(permissions['board:manage'], {
      actorId: actor?.id ?? null,
    })
    if (!canEditBrief && !canManageBoard) {
      return { status: 'forbidden' }
    }

    const now = new Date().toISOString()
    const nextBrief =
      input.brief !== undefined
        ? (input.brief ?? '').slice(0, 4000).trim() || null
        : access.board.brief
    const nextCover =
      input.cover_image !== undefined
        ? input.cover_image?.trim() || null
        : (access.board.cover_image ?? null)
    const nextLinks =
      input.links !== undefined
        ? input.links
        : parseJsonArray<CardLink>(access.board.links_json)

    let nextRelatedIds = parseJsonArray<string>(access.board.related_board_ids_json)
    if (input.related_board_ids !== undefined) {
      const candidateIds = [...new Set(input.related_board_ids)].filter(
        (id) => id !== access.board.id
      )
      const resolved = await this.resolveRelatedBoards(candidateIds)
      nextRelatedIds = resolved.map((b) => b.id)
    }

    await this.db.execute(
      `UPDATE boards
       SET brief = ?, cover_image = ?, links_json = ?, related_board_ids_json = ?, updated_at = ?
       WHERE id = ?`,
      [
        nextBrief,
        nextCover,
        JSON.stringify(nextLinks),
        JSON.stringify(nextRelatedIds),
        now,
        access.board.id,
      ]
    )

    await this.logEvent({
      boardId: access.board.id,
      actor,
      entityType: 'board',
      entityId: access.board.id,
      action: 'brief_updated',
      summary: 'Updated board info and links',
      diff: {
        has_brief: Boolean(nextBrief),
        has_cover: Boolean(nextCover),
        links_count: nextLinks.length,
        related_boards_count: nextRelatedIds.length,
      },
      createdAt: now,
    })

    const related_boards = await this.resolveRelatedBoards(nextRelatedIds)
    return {
      status: 'ok',
      brief: nextBrief,
      cover_image: nextCover,
      links: nextLinks,
      related_boards,
    }
  }

  async boardSetBrief(
    params: { board_id_param: string; password_attempt?: string; brief_param?: string },
    actor: User | null,
    agentContext?: AgentContext
  ): Promise<WriteResult> {
    const access = await this.resolveAccess(
      params.board_id_param,
      actor,
      params.password_attempt ?? '',
      'write'
    )
    if (!access.ok) return access.status

    const permissions = await this.getEffectivePermissions(access.board, access.role, actor?.id ?? null)
    if (!evaluateAbac(permissions['board:brief_edit'], { actorId: actor?.id ?? null })) {
      return 'forbidden'
    }

    const now = new Date().toISOString()
    const cleaned = (params.brief_param ?? '').slice(0, 4000).trim() || null

    await this.db.execute('UPDATE boards SET brief = ?, updated_at = ? WHERE id = ?', [
      cleaned,
      now,
      access.board.id,
    ])

    await this.logEvent({
      boardId: access.board.id,
      actor,
      agentContext,
      entityType: 'board',
      entityId: access.board.id,
      action: 'brief_updated',
      summary: cleaned ? 'Updated board brief' : 'Cleared board brief',
      createdAt: now,
    })

    return 'ok'
  }

  async boardSummary(
    params: { board_id_param: string; password_attempt?: string },
    actor: User | null
  ): Promise<BoardSummaryResult> {
    const access = await this.resolveAccess(
      params.board_id_param,
      actor,
      params.password_attempt ?? '',
      'read'
    )
    if (!access.ok) return { status: access.status }

    return {
      status: 'ok',
      requires_password: access.board.password_hash !== null,
      name: access.board.name,
      expires_at: access.board.expires_at,
      visibility: access.board.visibility,
    }
  }

  async boardReadShared(params: {
    view_token_param: string
    board_id_param?: string
  }): Promise<BoardSharedRead> {
    const board = params.board_id_param
      ? await this.db.queryOne<BoardRow>(
          `SELECT id, owner_id, name, visibility, password_hash, brief,
                  cover_image, links_json, related_board_ids_json,
                  view_token, expires_at, created_at, updated_at
           FROM boards
           WHERE id = ? AND view_token = ?`,
          [params.board_id_param, params.view_token_param]
        )
      : await this.db.queryOne<BoardRow>(
          `SELECT id, owner_id, name, visibility, password_hash, brief,
                  cover_image, links_json, related_board_ids_json,
                  view_token, expires_at, created_at, updated_at
           FROM boards
           WHERE view_token = ?`,
          [params.view_token_param]
        )

    if (!board || isBoardExpired(board.expires_at)) {
      return { status: 'not_found' }
    }

    // Strip board_id from columns and board.id from board so viewers never learn the write capability
    const columns = await this.db.query<Omit<Column, 'board_id'>>(
      `SELECT id, name, position, created_at
       FROM columns
       WHERE board_id = ?
       ORDER BY position ASC, created_at ASC`,
      [board.id]
    )

    const cardRows = await this.db.query<CardDbRow>(
      `SELECT cards.id, cards.column_id, cards.task_number, cards.title, cards.description, cards.color,
              cards.due_date, cards.position, cards.created_at,
              cards.created_by_id, cards.created_by_name,
              cards.assignees_json, cards.links_json, cards.images_json
       FROM cards
       JOIN columns ON columns.id = cards.column_id
       WHERE columns.board_id = ?
       ORDER BY cards.position ASC, cards.created_at ASC`,
      [board.id]
    )
    const tags = await this.db.query<BoardTag>(
      `SELECT id, board_id, name, color
       FROM tags
       WHERE board_id = ?
       ORDER BY LOWER(name) ASC, name ASC`,
      [board.id]
    )
    const sharedCardTagRows = await this.db.query<{ card_id: string; tag_id: string }>(
      `SELECT card_tags.card_id, card_tags.tag_id
       FROM card_tags
       JOIN tags ON tags.id = card_tags.tag_id
       WHERE tags.board_id = ?`,
      [board.id]
    )
    const sharedTagsByCard = new Map<string, string[]>()
    for (const row of sharedCardTagRows) {
      const list = sharedTagsByCard.get(row.card_id)
      if (list) list.push(row.tag_id)
      else sharedTagsByCard.set(row.card_id, [row.tag_id])
    }

    const cards = cardRows.map((row) => ({
      ...mapCardRow(row),
      tag_ids: sharedTagsByCard.get(row.id) ?? [],
    }))

    return {
      status: 'ok',
      read_only: true,
      board: {
        name: board.name,
        expires_at: board.expires_at,
      },
      columns,
      cards,
      tags,
    }
  }

  async boardViewToken(
    params: { board_id_param: string; password_attempt?: string },
    actor: User | null
  ): Promise<BoardViewTokenResult> {
    const access = await this.resolveAccess(
      params.board_id_param,
      actor,
      params.password_attempt ?? '',
      'write'
    )
    if (!access.ok) return { status: access.status }

    const permissions = await this.getEffectivePermissions(access.board, access.role, actor?.id ?? null)
    if (!evaluateAbac(permissions['share:manage'], { actorId: actor?.id ?? null })) {
      return { status: 'forbidden' }
    }

    if (access.board.view_token) {
      return { status: 'ok', view_token: access.board.view_token }
    }

    const token = crypto.randomUUID()
    const now = new Date().toISOString()
    await this.db.execute('UPDATE boards SET view_token = ?, updated_at = ? WHERE id = ?', [
      token,
      now,
      access.board.id,
    ])

    return { status: 'ok', view_token: token }
  }

  async boardRevokeViewToken(
    params: { board_id_param: string; password_attempt?: string },
    actor: User | null
  ): Promise<WriteResult> {
    const access = await this.resolveAccess(
      params.board_id_param,
      actor,
      params.password_attempt ?? '',
      'write'
    )
    if (!access.ok) return access.status

    const permissions = await this.getEffectivePermissions(access.board, access.role, actor?.id ?? null)
    if (!evaluateAbac(permissions['share:manage'], { actorId: actor?.id ?? null })) {
      return 'forbidden'
    }

    const now = new Date().toISOString()
    await this.db.execute('UPDATE boards SET view_token = NULL, updated_at = ? WHERE id = ?', [
      now,
      access.board.id,
    ])
    return 'ok'
  }

  async cliUsageTotals(): Promise<{ total_checks: number; checks_30d: number }> {
    const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)
    const totalRow = await this.db.queryOne<{ total_checks: number | string | null }>(
      'SELECT COALESCE(SUM(checks), 0) AS total_checks FROM cli_usage'
    )
    const recentRow = await this.db.queryOne<{ checks_30d: number | string | null }>(
      'SELECT COALESCE(SUM(checks), 0) AS checks_30d FROM cli_usage WHERE day >= ?',
      [cutoff]
    )

    return {
      total_checks: Number(totalRow?.total_checks ?? 0),
      checks_30d: Number(recentRow?.checks_30d ?? 0),
    }
  }

  async bumpCliCheck(_params: { version_param: string }): Promise<{ ok: true }> {
    const today = new Date().toISOString().slice(0, 10)
    await this.db.execute(
      `INSERT INTO cli_usage (day, checks)
       VALUES (?, 1)
       ON CONFLICT (day) DO UPDATE SET checks = cli_usage.checks + 1`,
      [today]
    )
    return { ok: true }
  }

  // -------------------------------------------------------------------------
  // Account, RBAC, History & Stats Methods
  // -------------------------------------------------------------------------

  async listMyBoards(user: User): Promise<MyBoardSummary[]> {
    const rows = await this.db.query<BoardRow & { member_role: BoardRole | null }>(
      `SELECT
        b.id, b.owner_id, b.name, b.visibility, b.password_hash, b.brief,
        b.cover_image, b.links_json, b.related_board_ids_json,
        b.view_token, b.expires_at, b.created_at, b.updated_at,
        bm.role AS member_role
       FROM boards b
       LEFT JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = ?
       WHERE b.owner_id = ? OR bm.user_id = ? OR b.visibility IN ('link', 'public')
       ORDER BY b.updated_at DESC`,
      [user.id, user.id, user.id]
    )

    const unreadMap = await this.getUnreadCountsByBoard(user.id)
    const summaries: MyBoardSummary[] = []

    for (const board of rows) {
      if (isBoardExpired(board.expires_at)) continue

      const colCounts = await this.db.query<{
        id: string
        position: number
        card_count: number | string
      }>(
        `SELECT c.id, c.position, COUNT(cards.id) AS card_count
         FROM columns c
         LEFT JOIN cards ON cards.column_id = c.id
         WHERE c.board_id = ?
         GROUP BY c.id, c.position
         ORDER BY c.position ASC`,
        [board.id]
      )

      let totalCards = 0
      const preview: { cardCount: number }[] = []
      for (const col of colCounts) {
        const count = Number(col.card_count ?? 0)
        totalCards += count
        preview.push({ cardCount: count })
      }

      const role: BoardRole =
        board.owner_id === user.id ? 'owner' : (board.member_role ?? 'viewer')

      summaries.push({
        id: board.id,
        name: board.name,
        visibility: board.visibility,
        role,
        expires_at: board.expires_at,
        created_at: board.created_at,
        updated_at: board.updated_at,
        requires_password: board.password_hash !== null,
        column_count: colCounts.length,
        card_count: totalCards,
        unread_count: unreadMap.get(board.id) ?? 0,
        cover_image: board.cover_image ?? null,
        preview,
      })
    }

    return summaries
  }

  // -------------------------------------------------------------------------
  // Team Directory, Board Switcher, Notifications & Board Notes
  // -------------------------------------------------------------------------

  private async getUnreadCountsByBoard(userId: string): Promise<Map<string, number>> {
    const rows = await this.db.query<{ board_id: string; unread_count: number | string }>(
      `SELECT board_id, COUNT(*) AS unread_count
       FROM board_notifications
       WHERE user_id = ? AND read_at IS NULL
       GROUP BY board_id`,
      [userId]
    )
    return new Map(rows.map((r) => [r.board_id, Number(r.unread_count ?? 0)]))
  }

  private async getDirectoryUsersByIds(userIds: string[]): Promise<Map<string, DirectoryUser>> {
    const unique = [...new Set(userIds)]
    if (unique.length === 0) return new Map()
    const placeholders = unique.map(() => '?').join(', ')
    const rows = await this.db.query<{
      user_id: string
      name: string
      email: string
      phone: string | null
    }>(
      `SELECT id AS user_id, name, email, phone
       FROM users
       WHERE id IN (${placeholders})
       ORDER BY name ASC`,
      unique
    )
    return new Map(
      rows.map((row) => [
        row.user_id,
        {
          user_id: row.user_id,
          name: row.name,
          email: row.email,
          phone: row.phone ?? null,
        },
      ])
    )
  }

  private async insertNotifications(params: {
    boardId: string
    recipientUserIds: string[]
    actorId: string | null
    actorName: string
    sourceType: 'note' | 'card'
    sourceId: string
    message: string
    createdAt: string
  }): Promise<void> {
    const uniqueRecipients = [...new Set(params.recipientUserIds)].filter(
      (uid) => uid !== params.actorId
    )
    if (uniqueRecipients.length === 0) return

    // Verify recipients exist in users so foreign keys never fail on stale/unknown IDs
    const existingUsers = await this.getDirectoryUsersByIds(uniqueRecipients)
    const validRecipients: string[] = []

    for (const userId of uniqueRecipients) {
      if (!existingUsers.has(userId)) continue
      validRecipients.push(userId)
      await this.db.execute(
        `INSERT INTO board_notifications
          (id, board_id, user_id, actor_id, actor_name, source_type, source_id, message, read_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
        [
          crypto.randomUUID(),
          params.boardId,
          userId,
          params.actorId,
          params.actorName,
          params.sourceType,
          params.sourceId,
          params.message,
          params.createdAt,
        ]
      )
    }

    if (validRecipients.length > 0) {
      await sendPushToUsers(this.db, this.pushEnv, validRecipients, {
        title:
          params.sourceType === 'note'
            ? 'WingKanban · Note mention'
            : 'WingKanban · Task assigned',
        body: params.message,
        url: `/board?id=${encodeURIComponent(params.boardId)}`,
        tag: `kanban-${params.sourceType}-${params.sourceId}`,
      }).catch(() => {
        /* non-fatal push error */
      })
    }
  }

  async listDirectory(
    boardId: string,
    actor: User | null,
    passwordAttempt: string = '',
    options?: { adminBypass?: boolean }
  ): Promise<
    { status: 'ok'; users: DirectoryUser[] } | { status: Exclude<WriteResult, 'ok'> }
  > {
    if (!actor && !options?.adminBypass) return { status: 'forbidden' }

    const access = await this.resolveAccess(
      boardId,
      actor,
      passwordAttempt,
      'read',
      options?.adminBypass ?? false
    )
    if (!access.ok) return { status: access.status }

    const rows = await this.db.query<{
      user_id: string
      name: string
      email: string
      phone: string | null
    }>(
      `SELECT id AS user_id, name, email, phone
       FROM users
       ORDER BY name ASC, email ASC`
    )

    return {
      status: 'ok',
      users: rows.map((row) => ({
        user_id: row.user_id,
        name: row.name,
        email: row.email,
        phone: row.phone ?? null,
      })),
    }
  }

  async listSwitcherBoards(
    user: User
  ): Promise<{ boards: BoardSwitcherItem[]; total_unread: number }> {
    const rows = await this.db.query<BoardRow & { member_role: BoardRole | null }>(
      `SELECT
        b.id, b.owner_id, b.name, b.visibility, b.password_hash, b.brief,
        b.cover_image, b.links_json, b.related_board_ids_json,
        b.view_token, b.expires_at, b.created_at, b.updated_at,
        bm.role AS member_role
       FROM boards b
       LEFT JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = ?
       WHERE b.owner_id = ? OR bm.user_id = ? OR b.visibility IN ('link', 'public')
       ORDER BY b.updated_at DESC`,
      [user.id, user.id, user.id]
    )

    const unreadMap = await this.getUnreadCountsByBoard(user.id)
    const boards: BoardSwitcherItem[] = []
    let totalUnread = 0

    for (const board of rows) {
      if (isBoardExpired(board.expires_at)) continue
      const role: BoardRole | null =
        board.owner_id === user.id ? 'owner' : (board.member_role ?? null)
      const unreadCount = unreadMap.get(board.id) ?? 0
      totalUnread += unreadCount

      boards.push({
        id: board.id,
        name: board.name,
        visibility: board.visibility,
        role,
        requires_password: board.password_hash !== null,
        expires_at: board.expires_at,
        unread_count: unreadCount,
        cover_image: board.cover_image ?? null,
      })
    }

    return { boards, total_unread: totalUnread }
  }

  async listBoardNotifications(boardId: string, user: User): Promise<BoardNotification[]> {
    const rows = await this.db.query<BoardNotification>(
      `SELECT id, board_id, user_id, actor_id, actor_name, source_type, source_id, message, read_at, created_at
       FROM board_notifications
       WHERE board_id = ? AND user_id = ?
       ORDER BY created_at DESC
       LIMIT 50`,
      [boardId, user.id]
    )
    return rows
  }

  async markBoardNotificationsRead(
    boardId: string,
    user: User
  ): Promise<{ ok: true; marked: number }> {
    const now = new Date().toISOString()
    const result = await this.db.execute(
      `UPDATE board_notifications
       SET read_at = ?
       WHERE board_id = ? AND user_id = ? AND read_at IS NULL`,
      [now, boardId, user.id]
    )
    return { ok: true, marked: result.changes }
  }

  async markNotificationRead(
    boardId: string,
    notificationId: string,
    user: User
  ): Promise<{ ok: true; marked: number }> {
    const now = new Date().toISOString()
    const result = await this.db.execute(
      `UPDATE board_notifications
       SET read_at = ?
       WHERE id = ? AND board_id = ? AND user_id = ? AND read_at IS NULL`,
      [now, notificationId, boardId, user.id]
    )
    return { ok: true, marked: result.changes }
  }

  private async markCardNoteNotificationsRead(
    boardId: string,
    userId: string,
    cardId: string,
    now: string,
    noteId?: string
  ): Promise<void> {
    if (noteId) {
      await this.db.execute(
        `UPDATE board_notifications
         SET read_at = ?
         WHERE board_id = ?
           AND user_id = ?
           AND read_at IS NULL
           AND (
             (source_type = 'card' AND source_id = ?)
             OR (source_type = 'note' AND (
               source_id = ?
               OR source_id IN (SELECT id FROM board_notes WHERE board_id = ? AND card_id = ?)
             ))
           )`,
        [now, boardId, userId, cardId, noteId, boardId, cardId]
      )
      return
    }

    await this.db.execute(
      `UPDATE board_notifications
       SET read_at = ?
       WHERE board_id = ?
         AND user_id = ?
         AND read_at IS NULL
         AND (
           (source_type = 'card' AND source_id = ?)
           OR (source_type = 'note' AND source_id IN (
             SELECT id FROM board_notes WHERE board_id = ? AND card_id = ?
           ))
         )`,
      [now, boardId, userId, cardId, boardId, cardId]
    )
  }

  async listBoardNotes(
    boardId: string,
    actor: User | null,
    passwordAttempt: string = ''
  ): Promise<{ status: 'ok'; notes: BoardNote[] } | { status: Exclude<WriteResult, 'ok'> }> {
    const access = await this.resolveAccess(boardId, actor, passwordAttempt, 'read')
    if (!access.ok) return { status: access.status }

    const rows = await this.db.query<BoardNoteDbRow>(
      `SELECT
        n.id, n.board_id, n.card_id, c.title AS card_title,
        n.author_id, n.author_name, n.title, n.body,
        n.tagged_user_ids_json, n.created_at, n.updated_at
       FROM board_notes n
       LEFT JOIN cards c ON c.id = n.card_id
       WHERE n.board_id = ?
       ORDER BY n.created_at DESC`,
      [access.board.id]
    )

    const allTaggedIds: string[] = []
    const parsedTagIds = rows.map((row) => {
      const ids = parseJsonArray<string>(row.tagged_user_ids_json)
      allTaggedIds.push(...ids)
      return ids
    })

    const usersMap = await this.getDirectoryUsersByIds(allTaggedIds)

    const notes: BoardNote[] = rows.map((row, idx) => {
      const taggedIds = parsedTagIds[idx]
      const taggedUsers: DirectoryUser[] = []
      for (const uid of taggedIds) {
        const u = usersMap.get(uid)
        if (u) taggedUsers.push(u)
      }
      return {
        id: row.id,
        board_id: row.board_id,
        card_id: row.card_id ?? null,
        card_title: row.card_title ?? null,
        author_id: row.author_id ?? null,
        author_name: row.author_name,
        title: row.title,
        body: row.body,
        tagged_user_ids: taggedIds,
        tagged_users: taggedUsers,
        created_at: row.created_at,
        updated_at: row.updated_at,
      }
    })

    return { status: 'ok', notes }
  }

  async createBoardNote(
    boardId: string,
    actor: User | null,
    passwordAttempt: string,
    input: {
      title: string
      body: string
      card_id?: string | null
      author_name?: string
      tagged_user_ids?: string[]
      addressed_notification_id?: string
    },
    agentContext?: AgentContext
  ): Promise<
    | { status: 'ok'; note: BoardNote }
    | { status: Exclude<WriteResult, 'ok'> | 'invalid_card' }
  > {
    const access = await this.resolveAccess(boardId, actor, passwordAttempt, 'write')
    if (!access.ok) return { status: access.status }

    const permissions = await this.getEffectivePermissions(access.board, access.role, actor?.id ?? null)
    if (!evaluateAbac(permissions['note:create'], { actorId: actor?.id ?? null })) {
      return { status: 'forbidden' }
    }

    let cardId: string | null = null
    let cardTitle: string | null = null

    if (input.card_id) {
      const cardRow = await this.db.queryOne<{ id: string; title: string }>(
        `SELECT cards.id, cards.title
         FROM cards
         JOIN columns ON columns.id = cards.column_id
         WHERE cards.id = ? AND columns.board_id = ?`,
        [input.card_id, access.board.id]
      )
      if (!cardRow) {
        return { status: 'invalid_card' }
      }
      cardId = cardRow.id
      cardTitle = cardRow.title
    }

    const now = new Date().toISOString()
    const noteId = crypto.randomUUID()
    const title = input.title.trim()
    const body = input.body.trim()
    const authorName = agentContext?.agentName?.trim()
      ? await this.resolveActorName(access.board.id, actor, agentContext)
      : (actor?.name ?? input.author_name?.trim() ?? 'Anonymous')
    const taggedIds = [...new Set(input.tagged_user_ids ?? [])]

    await this.db.execute(
      `INSERT INTO board_notes
        (id, board_id, card_id, author_id, author_name, title, body, tagged_user_ids_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        noteId,
        access.board.id,
        cardId,
        actor?.id ?? null,
        authorName,
        title,
        body,
        JSON.stringify(taggedIds),
        now,
        now,
      ]
    )

    if (taggedIds.length > 0) {
      await this.insertNotifications({
        boardId: access.board.id,
        recipientUserIds: taggedIds,
        actorId: actor?.id ?? null,
        actorName: authorName,
        sourceType: 'note',
        sourceId: noteId,
        message: `${authorName} tagged you in note "${title}"`,
        createdAt: now,
      })
    }

    if (actor?.id) {
      if (cardId) {
        await this.markCardNoteNotificationsRead(access.board.id, actor.id, cardId, now)
      }
      if (input.addressed_notification_id) {
        await this.db.execute(
          `UPDATE board_notifications
           SET read_at = ?
           WHERE id = ? AND board_id = ? AND user_id = ? AND read_at IS NULL`,
          [now, input.addressed_notification_id, access.board.id, actor.id]
        )
      }
    }

    await this.logEvent({
      boardId: access.board.id,
      actor,
      actorName: authorName,
      entityType: 'note',
      entityId: noteId,
      action: 'created',
      summary: `Created note "${title}"`,
      diff: { title, card_id: cardId, tagged_count: taggedIds.length },
      createdAt: now,
    })

    await this.db.execute('UPDATE boards SET updated_at = ? WHERE id = ?', [now, access.board.id])

    const usersMap = await this.getDirectoryUsersByIds(taggedIds)
    const taggedUsers = taggedIds
      .map((uid) => usersMap.get(uid))
      .filter((u): u is DirectoryUser => u !== undefined)

    return {
      status: 'ok',
      note: {
        id: noteId,
        board_id: access.board.id,
        card_id: cardId,
        card_title: cardTitle,
        author_id: actor?.id ?? null,
        author_name: authorName,
        title,
        body,
        tagged_user_ids: taggedIds,
        tagged_users: taggedUsers,
        created_at: now,
        updated_at: now,
      },
    }
  }

  async updateBoardNote(
    boardId: string,
    noteId: string,
    actor: User | null,
    passwordAttempt: string,
    input: {
      title?: string
      body?: string
      card_id?: string | null
      tagged_user_ids?: string[]
    },
    agentContext?: AgentContext
  ): Promise<
    | { status: 'ok'; note: BoardNote }
    | { status: Exclude<WriteResult, 'ok'> | 'invalid_card' | 'note_not_found' }
  > {
    const access = await this.resolveAccess(boardId, actor, passwordAttempt, 'write')
    if (!access.ok) return { status: access.status }

    const existing = await this.db.queryOne<BoardNoteDbRow>(
      `SELECT
        n.id, n.board_id, n.card_id, c.title AS card_title,
        n.author_id, n.author_name, n.title, n.body,
        n.tagged_user_ids_json, n.created_at, n.updated_at
       FROM board_notes n
       LEFT JOIN cards c ON c.id = n.card_id
       WHERE n.id = ? AND n.board_id = ?`,
      [noteId, access.board.id]
    )

    if (!existing) {
      return { status: 'note_not_found' }
    }

    const permissions = await this.getEffectivePermissions(access.board, access.role, actor?.id ?? null)
    if (
      !evaluateAbac(permissions['note:edit'], {
        actorId: actor?.id ?? null,
        resourceOwnerId: existing.author_id,
      })
    ) {
      return { status: 'forbidden' }
    }

    let nextCardId = existing.card_id ?? null
    let nextCardTitle = existing.card_title ?? null

    if (input.card_id !== undefined) {
      if (input.card_id === null) {
        nextCardId = null
        nextCardTitle = null
      } else {
        const cardRow = await this.db.queryOne<{ id: string; title: string }>(
          `SELECT cards.id, cards.title
           FROM cards
           JOIN columns ON columns.id = cards.column_id
           WHERE cards.id = ? AND columns.board_id = ?`,
          [input.card_id, access.board.id]
        )
        if (!cardRow) {
          return { status: 'invalid_card' }
        }
        nextCardId = cardRow.id
        nextCardTitle = cardRow.title
      }
    }

    const now = new Date().toISOString()
    const nextTitle = input.title !== undefined ? input.title.trim() : existing.title
    const nextBody = input.body !== undefined ? input.body.trim() : existing.body
    const prevTaggedIds = parseJsonArray<string>(existing.tagged_user_ids_json)
    const nextTaggedIds =
      input.tagged_user_ids !== undefined ? [...new Set(input.tagged_user_ids)] : prevTaggedIds

    await this.db.execute(
      `UPDATE board_notes
       SET title = ?, body = ?, card_id = ?, tagged_user_ids_json = ?, updated_at = ?
       WHERE id = ? AND board_id = ?`,
      [
        nextTitle,
        nextBody,
        nextCardId,
        JSON.stringify(nextTaggedIds),
        now,
        noteId,
        access.board.id,
      ]
    )

    const prevTaggedSet = new Set(prevTaggedIds)
    const newlyTaggedIds = nextTaggedIds.filter(
      (uid) => !prevTaggedSet.has(uid) && uid !== actor?.id
    )
    if (newlyTaggedIds.length > 0) {
      const actorName = actor?.name ?? existing.author_name
      await this.insertNotifications({
        boardId: access.board.id,
        recipientUserIds: newlyTaggedIds,
        actorId: actor?.id ?? null,
        actorName,
        sourceType: 'note',
        sourceId: noteId,
        message: `${actorName} tagged you in note "${nextTitle}"`,
        createdAt: now,
      })
    }

    if (actor?.id && nextCardId) {
      await this.markCardNoteNotificationsRead(
        access.board.id,
        actor.id,
        nextCardId,
        now,
        noteId
      )
    }

    await this.logEvent({
      boardId: access.board.id,
      actor,
      agentContext,
      entityType: 'note',
      entityId: noteId,
      action: 'updated',
      summary: `Updated note "${nextTitle}"`,
      diff: { title: nextTitle, card_id: nextCardId },
      createdAt: now,
    })

    await this.db.execute('UPDATE boards SET updated_at = ? WHERE id = ?', [now, access.board.id])

    const usersMap = await this.getDirectoryUsersByIds(nextTaggedIds)
    const taggedUsers = nextTaggedIds
      .map((uid) => usersMap.get(uid))
      .filter((u): u is DirectoryUser => u !== undefined)

    return {
      status: 'ok',
      note: {
        id: existing.id,
        board_id: existing.board_id,
        card_id: nextCardId,
        card_title: nextCardTitle,
        author_id: existing.author_id ?? null,
        author_name: existing.author_name,
        title: nextTitle,
        body: nextBody,
        tagged_user_ids: nextTaggedIds,
        tagged_users: taggedUsers,
        created_at: existing.created_at,
        updated_at: now,
      },
    }
  }

  async deleteBoardNote(
    boardId: string,
    noteId: string,
    actor: User | null,
    passwordAttempt: string = '',
    agentContext?: AgentContext
  ): Promise<WriteResult> {
    const access = await this.resolveAccess(boardId, actor, passwordAttempt, 'write')
    if (!access.ok) return access.status

    const existing = await this.db.queryOne<{
      id: string
      title: string
      author_id: string | null
    }>('SELECT id, title, author_id FROM board_notes WHERE id = ? AND board_id = ?', [
      noteId,
      access.board.id,
    ])

    if (!existing) {
      return 'not_found'
    }

    const permissions = await this.getEffectivePermissions(access.board, access.role, actor?.id ?? null)
    if (
      !evaluateAbac(permissions['note:delete'], {
        actorId: actor?.id ?? null,
        resourceOwnerId: existing.author_id,
      })
    ) {
      return 'forbidden'
    }

    const now = new Date().toISOString()
    await this.db.execute('DELETE FROM board_notes WHERE id = ? AND board_id = ?', [
      noteId,
      access.board.id,
    ])

    await this.logEvent({
      boardId: access.board.id,
      actor,
      agentContext,
      entityType: 'note',
      entityId: noteId,
      action: 'deleted',
      summary: `Deleted note "${existing.title}"`,
      diff: { title: existing.title },
      createdAt: now,
    })

    await this.db.execute('UPDATE boards SET updated_at = ? WHERE id = ?', [now, access.board.id])
    return 'ok'
  }

  async claimBoard(
    boardId: string,
    user: User,
    passwordAttempt: string = ''
  ): Promise<WriteResult> {
    const board = await this.getBoardRow(boardId)
    if (!board) return 'not_found'

    if (board.owner_id !== null) {
      return board.owner_id === user.id ? 'ok' : 'forbidden'
    }

    if (board.password_hash !== null) {
      const valid = await verifyPassword(passwordAttempt, board.password_hash)
      if (!valid) return 'wrong_password'
    }

    const now = new Date().toISOString()
    const updated = await this.db.execute(
      'UPDATE boards SET owner_id = ?, updated_at = ? WHERE id = ? AND owner_id IS NULL',
      [user.id, now, board.id]
    )
    if (updated.changes === 0) {
      return 'forbidden'
    }
    await this.db.execute(
      `INSERT INTO board_members (board_id, user_id, role, created_at)
       VALUES (?, ?, 'owner', ?)
       ON CONFLICT (board_id, user_id) DO UPDATE SET role = 'owner'`,
      [board.id, user.id, now]
    )

    await this.logEvent({
      boardId: board.id,
      actor: user,
      entityType: 'board',
      entityId: board.id,
      action: 'updated',
      summary: `${user.name} claimed ownership of this board`,
      createdAt: now,
    })

    return 'ok'
  }

  async updateBoardVisibility(
    boardId: string,
    user: User,
    visibility: BoardVisibility
  ): Promise<WriteResult> {
    const access = await this.resolveAccess(boardId, user, '', 'admin')
    if (!access.ok) return access.status

    const now = new Date().toISOString()
    await this.db.execute('UPDATE boards SET visibility = ?, updated_at = ? WHERE id = ?', [
      visibility,
      now,
      access.board.id,
    ])

    await this.logEvent({
      boardId: access.board.id,
      actor: user,
      entityType: 'board',
      entityId: access.board.id,
      action: 'visibility_changed',
      summary: `Changed board visibility to ${visibility}`,
      diff: { from: access.board.visibility, to: visibility },
      createdAt: now,
    })

    return 'ok'
  }

  async listBoardMembers(
    boardId: string,
    user: User
  ): Promise<
    | { status: 'ok'; members: BoardMember[]; visibility: BoardVisibility }
    | { status: 'not_found' | 'forbidden' }
  > {
    const access = await this.resolveAccess(boardId, user, '', 'admin', user.role === 'admin')
    if (!access.ok) {
      return { status: access.status === 'not_found' ? 'not_found' : 'forbidden' }
    }

    const members = await this.db.query<BoardMember>(
      `SELECT bm.user_id, u.email, u.name, bm.role, bm.created_at
       FROM board_members bm
       JOIN users u ON u.id = bm.user_id
       WHERE bm.board_id = ?
       ORDER BY bm.created_at ASC`,
      [access.board.id]
    )

    return {
      status: 'ok',
      members,
      visibility: access.board.visibility,
    }
  }

  async addBoardMember(
    boardId: string,
    user: User,
    email: string,
    role: 'editor' | 'viewer'
  ): Promise<
    | { status: 'ok'; member: BoardMember }
    | { status: 'not_found' | 'forbidden' | 'user_not_found' }
  > {
    const access = await this.resolveAccess(boardId, user, '', 'admin', user.role === 'admin')
    if (!access.ok) {
      return { status: access.status === 'not_found' ? 'not_found' : 'forbidden' }
    }

    const normalizedEmail = email.trim().toLowerCase()
    const target = await this.db.queryOne<{ id: string; email: string; name: string }>(
      'SELECT id, email, name FROM users WHERE email = ?',
      [normalizedEmail]
    )
    if (!target) return { status: 'user_not_found' }

    if (target.id === access.board.owner_id) {
      return { status: 'forbidden' }
    }

    const now = new Date().toISOString()
    await this.db.execute(
      `INSERT INTO board_members (board_id, user_id, role, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (board_id, user_id) DO UPDATE SET role = excluded.role`,
      [access.board.id, target.id, role, now]
    )

    await this.logEvent({
      boardId: access.board.id,
      actor: user,
      entityType: 'member',
      entityId: target.id,
      action: 'member_added',
      summary: `Added ${target.name} (${target.email}) as ${role}`,
      diff: { email: target.email, role },
      createdAt: now,
    })

    return {
      status: 'ok',
      member: {
        user_id: target.id,
        email: target.email,
        name: target.name,
        role,
        created_at: now,
      },
    }
  }

  async removeBoardMember(
    boardId: string,
    user: User,
    targetUserId: string
  ): Promise<WriteResult> {
    const access = await this.resolveAccess(boardId, user, '', 'admin', user.role === 'admin')
    if (!access.ok) return access.status

    if (targetUserId === access.board.owner_id) {
      return 'forbidden'
    }

    const target = await this.db.queryOne<{ email: string; name: string }>(
      'SELECT email, name FROM users WHERE id = ?',
      [targetUserId]
    )

    await this.db.execute(
      'DELETE FROM board_members WHERE board_id = ? AND user_id = ?',
      [access.board.id, targetUserId]
    )

    await this.logEvent({
      boardId: access.board.id,
      actor: user,
      entityType: 'member',
      entityId: targetUserId,
      action: 'member_removed',
      summary: target
        ? `Removed ${target.name} (${target.email}) from board`
        : 'Removed member from board',
      diff: target ? { email: target.email } : null,
    })

    return 'ok'
  }

  async getBoardHistory(
    boardId: string,
    actor: User | null,
    passwordAttempt: string = '',
    limit: number = 50,
    before?: string,
    options?: { adminBypass?: boolean }
  ): Promise<
    | { status: 'ok'; events: BoardEvent[]; hasMore: boolean }
    | { status: Exclude<WriteResult, 'ok'> }
  > {
    const access = await this.resolveAccess(
      boardId,
      actor,
      passwordAttempt,
      'read',
      options?.adminBypass ?? false
    )
    if (!access.ok) return { status: access.status }

    const clampedLimit = Math.max(1, Math.min(200, Math.floor(limit) || 50))
    const fetchLimit = clampedLimit + 1

    const rows = before
      ? await this.db.query<BoardEventRow>(
          `SELECT id, board_id, actor_id, actor_name, entity_type, entity_id,
                  action, summary, diff_json, created_at
           FROM board_events
           WHERE board_id = ? AND created_at < ?
           ORDER BY created_at DESC, id DESC
           LIMIT ?`,
          [access.board.id, before, fetchLimit]
        )
      : await this.db.query<BoardEventRow>(
          `SELECT id, board_id, actor_id, actor_name, entity_type, entity_id,
                  action, summary, diff_json, created_at
           FROM board_events
           WHERE board_id = ?
           ORDER BY created_at DESC, id DESC
           LIMIT ?`,
          [access.board.id, fetchLimit]
        )

    const hasMore = rows.length > clampedLimit
    const slice = rows.slice(0, clampedLimit)
    const events: BoardEvent[] = slice.map(mapBoardEventRow)

    return { status: 'ok', events, hasMore }
  }

  async getBoardPolicies(
    boardId: string,
    user: User
  ): Promise<
    | { status: 'ok'; policies: RoleActionPolicy[]; columns: Column[] }
    | { status: 'not_found' | 'forbidden' }
  > {
    const access = await this.resolveAccess(boardId, user, '', 'admin', user.role === 'admin')
    if (!access.ok) {
      return { status: access.status === 'not_found' ? 'not_found' : 'forbidden' }
    }

    const stored = await this.loadBoardPolicies(access.board.id)
    const policies = mergePolicies(stored)
    const columns = await this.db.query<Column>(
      `SELECT id, board_id, name, position, created_at
       FROM columns
       WHERE board_id = ?
       ORDER BY position ASC, created_at ASC`,
      [access.board.id]
    )

    return { status: 'ok', policies, columns }
  }

  async updateBoardPolicies(
    boardId: string,
    user: User,
    policies: RoleActionPolicy[]
  ): Promise<WriteResult> {
    const access = await this.resolveAccess(boardId, user, '', 'admin', user.role === 'admin')
    if (!access.ok) return access.status

    const now = new Date().toISOString()
    for (const policy of policies) {
      await this.db.execute(
        `INSERT INTO board_role_policies
          (board_id, role, action, allowed, own_only, assigned_only, allowed_columns_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (board_id, role, action) DO UPDATE SET
           allowed = excluded.allowed,
           own_only = excluded.own_only,
           assigned_only = excluded.assigned_only,
           allowed_columns_json = excluded.allowed_columns_json,
           updated_at = excluded.updated_at`,
        [
          access.board.id,
          policy.role,
          policy.action,
          policy.allowed ? 1 : 0,
          policy.own_only ? 1 : 0,
          policy.assigned_only ? 1 : 0,
          JSON.stringify(policy.allowed_columns ?? []),
          now,
        ]
      )
    }

    await this.logEvent({
      boardId: access.board.id,
      actor: user,
      entityType: 'board',
      entityId: access.board.id,
      action: 'updated',
      summary: 'Updated role permissions matrix',
      diff: { policies_updated: policies.length },
      createdAt: now,
    })

    await this.db.execute('UPDATE boards SET updated_at = ? WHERE id = ?', [now, access.board.id])
    return 'ok'
  }

  async getBoardUserPolicies(
    boardId: string,
    user: User,
    targetUserId: string
  ): Promise<
    | {
        status: 'ok'
        policies: UserActionPolicy[]
        role: BoardRole | null
        columns: Column[]
      }
    | { status: 'not_found' | 'forbidden' }
  > {
    const access = await this.resolveAccess(boardId, user, '', 'admin', user.role === 'admin')
    if (!access.ok) {
      return { status: access.status === 'not_found' ? 'not_found' : 'forbidden' }
    }

    const [policies, columns, targetRole] = await Promise.all([
      this.loadBoardUserPolicies(access.board.id, targetUserId),
      this.db.query<Column>(
        `SELECT id, board_id, name, position, created_at
         FROM columns
         WHERE board_id = ?
         ORDER BY position ASC, created_at ASC`,
        [access.board.id]
      ),
      this.getMemberRole(access.board, { id: targetUserId } as User),
    ])

    return { status: 'ok', policies, role: targetRole, columns }
  }

  async updateBoardUserPolicies(
    boardId: string,
    user: User,
    targetUserId: string,
    policies: UserActionPolicyInput[]
  ): Promise<WriteResult> {
    const access = await this.resolveAccess(boardId, user, '', 'admin', user.role === 'admin')
    if (!access.ok) return access.status

    const target = await this.db.queryOne<{ id: string; name: string; email: string }>(
      'SELECT id, name, email FROM users WHERE id = ?',
      [targetUserId]
    )
    if (!target) return 'not_found'

    const now = new Date().toISOString()
    await this.db.execute(
      'DELETE FROM board_user_policies WHERE board_id = ? AND user_id = ?',
      [access.board.id, targetUserId]
    )

    for (const policy of policies) {
      await this.db.execute(
        `INSERT INTO board_user_policies
          (board_id, user_id, action, allowed, own_only, assigned_only, allowed_columns_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          access.board.id,
          targetUserId,
          policy.action,
          policy.allowed ? 1 : 0,
          policy.own_only ? 1 : 0,
          policy.assigned_only ? 1 : 0,
          JSON.stringify(policy.allowed_columns ?? []),
          now,
        ]
      )
    }

    await this.logEvent({
      boardId: access.board.id,
      actor: user,
      entityType: 'member',
      entityId: targetUserId,
      action: 'updated',
      summary: `Updated custom permissions for ${target.name} (${target.email})`,
      diff: { user_id: targetUserId, overrides_count: policies.length },
      createdAt: now,
    })

    await this.db.execute('UPDATE boards SET updated_at = ? WHERE id = ?', [now, access.board.id])
    return 'ok'
  }

  async listBoardTags(
    boardId: string,
    actor: User | null,
    passwordAttempt = ''
  ): Promise<{ status: 'ok'; tags: BoardTag[] } | { status: Exclude<WriteResult, 'ok'> }> {
    const access = await this.resolveAccess(boardId, actor, passwordAttempt, 'read')
    if (!access.ok) return { status: access.status }

    const tags = await this.db.query<BoardTag>(
      `SELECT id, board_id, name, color
       FROM tags
       WHERE board_id = ?
       ORDER BY LOWER(name) ASC, name ASC`,
      [access.board.id]
    )
    return { status: 'ok', tags }
  }

  async createBoardTag(
    boardId: string,
    actor: User | null,
    passwordAttempt: string,
    input: { name: string; color?: string | null }
  ): Promise<{ status: 'ok'; tag: BoardTag; created: boolean } | { status: Exclude<WriteResult, 'ok'> }> {
    const access = await this.resolveAccess(boardId, actor, passwordAttempt, 'write')
    if (!access.ok) return { status: access.status }

    const permissions = await this.getEffectivePermissions(access.board, access.role, actor?.id ?? null)
    const canWriteLabel =
      permissions['board:manage'].allowed ||
      permissions['card:create'].allowed ||
      permissions['card:edit'].allowed
    if (!canWriteLabel) return { status: 'forbidden' }

    const cleanedName = input.name.trim().slice(0, 40)
    const cleanedColor = input.color?.trim() || null

    const existing = await this.db.queryOne<BoardTag>(
      `SELECT id, board_id, name, color
       FROM tags
       WHERE board_id = ? AND LOWER(name) = LOWER(?)`,
      [access.board.id, cleanedName]
    )
    if (existing) {
      return { status: 'ok', tag: existing, created: false }
    }

    const now = new Date().toISOString()
    const tag: BoardTag = {
      id: crypto.randomUUID(),
      board_id: access.board.id,
      name: cleanedName,
      color: cleanedColor,
    }

    await this.db.execute(
      'INSERT INTO tags (id, board_id, name, color) VALUES (?, ?, ?, ?)',
      [tag.id, tag.board_id, tag.name, tag.color]
    )
    await this.db.execute('UPDATE boards SET updated_at = ? WHERE id = ?', [now, access.board.id])
    await this.logEvent({
      boardId: access.board.id,
      actor,
      entityType: 'board',
      entityId: tag.id,
      action: 'updated',
      summary: `Created board label "${tag.name}"`,
      diff: { label_name: tag.name, color: tag.color },
      createdAt: now,
    })

    return { status: 'ok', tag, created: true }
  }

  async deleteBoardTag(
    boardId: string,
    tagId: string,
    actor: User | null,
    passwordAttempt = ''
  ): Promise<WriteResult> {
    const access = await this.resolveAccess(boardId, actor, passwordAttempt, 'write')
    if (!access.ok) return access.status

    const permissions = await this.getEffectivePermissions(access.board, access.role, actor?.id ?? null)
    const canDeleteLabel = permissions['board:manage'].allowed || permissions['card:edit'].allowed
    if (!canDeleteLabel) return 'forbidden'

    const existing = await this.db.queryOne<BoardTag>(
      'SELECT id, board_id, name, color FROM tags WHERE id = ? AND board_id = ?',
      [tagId, access.board.id]
    )
    if (!existing) return 'not_found'

    const now = new Date().toISOString()
    await this.db.execute('DELETE FROM card_tags WHERE tag_id = ?', [existing.id])
    await this.db.execute('DELETE FROM tags WHERE id = ? AND board_id = ?', [
      existing.id,
      access.board.id,
    ])
    await this.db.execute('UPDATE boards SET updated_at = ? WHERE id = ?', [now, access.board.id])
    await this.logEvent({
      boardId: access.board.id,
      actor,
      entityType: 'board',
      entityId: existing.id,
      action: 'updated',
      summary: `Deleted board label "${existing.name}"`,
      diff: { deleted_label: existing.name },
      createdAt: now,
    })

    return 'ok'
  }

  async getGlobalStats(): Promise<{
    boardsCreated: number
    cardsCreated: number
    cardsMoved: number
  }> {
    const row = await this.db.queryOne<{
      boards_created: number | string
      cards_created: number | string
      cards_moved: number | string
    }>('SELECT boards_created, cards_created, cards_moved FROM global_stats WHERE id = 1')

    return {
      boardsCreated: Number(row?.boards_created ?? 0),
      cardsCreated: Number(row?.cards_created ?? 0),
      cardsMoved: Number(row?.cards_moved ?? 0),
    }
  }
}
