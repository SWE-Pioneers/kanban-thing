import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  cardAssigneeSchema,
  cardLinkSchema,
  type Card,
  type CardLink,
  type Column,
  type User,
  type WriteResult,
} from '../../shared/contracts'
import type { SqlDriver } from '../db/sql-driver'
import type { AdminService } from '../services/admin'
import type { AuthService } from '../services/auth'
import type { AgentContext, KanbanService } from '../services/kanban'
import { getUsageSnapshot } from '../services/usage'

export interface McpAdminOptions {
  isAdmin: boolean
  admin?: AdminService
  auth?: AuthService
  driver?: SqlDriver
  d1LimitBytes?: number
}

const DEFAULT_COLUMNS = ['To Do', 'In Progress', 'Done']

/** 32 characters exactly, so the byte-to-character mapping carries no modulo bias. */
const PASSWORD_ALPHABET = 'abcdefghjkmnopqrstuvwxyz23456789'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function generatedPassword(): string {
  return Array.from(
    crypto.getRandomValues(new Uint8Array(12)),
    (byte) => PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length]
  ).join('')
}

function dayToDueDate(day: string): string {
  return `${day}T00:00:00.000Z`
}

function isRealDay(day: string): boolean {
  const [year, month, date] = day.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, date))
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === date
  )
}

export function parseBoardId(value: string): string | null {
  const trimmed = value.trim()
  if (UUID_REGEX.test(trimmed)) return trimmed.toLowerCase()

  const fromUrl = trimmed.match(/[?&]id=([^&#\s]+)/)?.[1]
  return fromUrl && UUID_REGEX.test(fromUrl) ? fromUrl.toLowerCase() : null
}

function publicCard(card: Card) {
  return {
    id: card.id,
    task_number: card.task_number ?? null,
    column_id: card.column_id,
    title: card.title,
    description: card.description ?? null,
    color: card.color ?? null,
    due_date: card.due_date ?? null,
    position: card.position,
    created_at: card.created_at,
    assignees: card.assignees ?? [],
    links: card.links ?? [],
    tag_ids: card.tag_ids ?? [],
  }
}

function publicColumn(column: Column) {
  return {
    id: column.id,
    name: column.name,
    position: column.position,
  }
}

function publicBoard(
  board: {
    id: string
    name: string
    created_at: string
    expires_at: string | null
    requires_password: boolean
  },
  baseUrl: string
) {
  const normalizedBase = baseUrl.replace(/\/+$/, '')
  return {
    id: board.id,
    name: board.name,
    created_at: board.created_at,
    expires_at: board.expires_at,
    requires_password: board.requires_password,
    url: `${normalizedBase}/board?id=${board.id}`,
  }
}

function findColumn(columns: Column[], ref: string): Column | null {
  const wanted = ref.trim().toLowerCase()
  return (
    columns.find((column) => column.id.toLowerCase() === wanted) ??
    columns.find((column) => column.name.toLowerCase() === wanted) ??
    null
  )
}

function nextPosition(cards: Card[], columnId: string): number {
  return cards
    .filter((card) => card.column_id === columnId)
    .reduce((next, card) => Math.max(next, card.position + 1), 0)
}

const boardIdInput = z
  .string()
  .min(1)
  .max(300)
  .describe('The board UUID, or the board URL the user shared. Never invent one.')

const passwordInput = z
  .string()
  .max(100)
  .describe('The board password, if the board is protected.')

const columnRefInput = z.string().trim().min(1).max(100)
const cardIdInput = z.string().regex(UUID_REGEX, 'card_id must be a UUID')
const cardTitleInput = z.string().trim().min(1).max(200)
const cardDescriptionInput = z.string().max(4000)

const dueDateInput = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'due_date must be YYYY-MM-DD')
  .refine(isRealDay, 'due_date is not a real calendar day')

const colorInput = z.string().regex(/^#[0-9a-f]{6}$/i, 'color must be a #rrggbb hex colour')
const limitInput = z.number().int().min(1).max(200)
const mcpCardLinkInput = z.object({
  id: z.string().min(1).max(64).optional(),
  label: z.string().trim().min(1).max(160),
  url: cardLinkSchema.shape.url,
})
const assigneesInput = z
  .array(cardAssigneeSchema)
  .max(25)
  .describe('Assigned users on this card ({ user_id, name, email? }).')
const linksInput = z
  .array(mcpCardLinkInput)
  .max(25)
  .describe('Attached links ({ label, url, id? }). Supports http/https URLs, tel:, and mailto:.')
const tagIdsInput = z
  .array(z.string().regex(UUID_REGEX, 'Each tag_id must be a UUID'))
  .max(30)
  .describe('Board tag UUIDs (from list_board_tags / create_board_tag).')

function normalizeMcpLinks(
  links: Array<{ id?: string; label: string; url: string }>
): CardLink[] {
  return links.map((l) => ({
    id: l.id ?? crypto.randomUUID(),
    label: l.label,
    url: l.url,
  }))
}
const agentNameInput = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .describe('Optional agent identifier (e.g. Antigravity, Claude, CLI) for attribution.')

const boardArgs = { board_id: boardIdInput, password: passwordInput.optional() }

const result = (payload: Record<string, unknown>) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
  structuredContent: payload,
})

class McpUserError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'McpUserError'
  }
}

function safeTool<TArgs, TResult>(
  handler: (args: TArgs) => Promise<TResult>
): (args: TArgs) => Promise<TResult> {
  return async (args: TArgs) => {
    try {
      return await handler(args)
    } catch (err) {
      if (err instanceof McpUserError) {
        throw err
      }
      console.error(
        JSON.stringify({
          level: 'error',
          source: 'mcp',
          message: err instanceof Error ? err.message : 'Unknown error',
        })
      )
      throw new Error('Internal server error')
    }
  }
}

function accessError(status: Exclude<WriteResult, 'ok'>): Error {
  if (status === 'not_found') {
    return new McpUserError('No board with that id. It may have expired and been deleted.')
  }
  if (status === 'forbidden') {
    return new McpUserError('You do not have permission to access or modify this board.')
  }
  return new McpUserError(
    'This board is password protected. Supply the current board password as `password`.'
  )
}

function columnOrThrow(columns: Column[], ref: string): Column {
  const column = findColumn(columns, ref)
  if (column) return column
  throw new McpUserError(
    `No column "${ref}" on this board. Columns: ${columns.map((entry) => entry.name).join(', ')}`
  )
}

function cardOrThrow(cards: Card[], cardId: string): Card {
  const card = cards.find((entry) => entry.id === cardId)
  if (card) return card
  throw new McpUserError('No card with that id on this board. Call list_cards for the current ids.')
}

function writtenOrThrow(write: WriteResult): void {
  if (write !== 'ok') throw accessError(write)
}

export function createMcpServer(
  kanban: KanbanService,
  actor: User | null = null,
  baseUrl: string = 'http://localhost:8787',
  agentContext?: AgentContext,
  adminOptions?: McpAdminOptions
): McpServer {
  const isAdmin = adminOptions?.isAdmin === true
  const resolveToolAgentContext = (agentName?: string): AgentContext | undefined => {
    const trimmed = agentName?.trim()
    if (trimmed) {
      return { agentName: trimmed, ownerName: agentContext?.ownerName ?? null }
    }
    return agentContext
  }
  const server = new McpServer(
    { name: 'kanbanthing', version: '1.0.0' },
    {
      instructions: isAdmin
        ? 'Drive KanbanThing boards with admin privileges. Use admin_list_boards to discover boards, or pass any board_id (UUID or URL). Admin access bypasses per-board passwords.'
        : 'Drive a KanbanThing board. Every tool needs a board_id the user supplied - either a board UUID or a board URL. Ask the user for the link rather than guessing. Boards with a password need it passed as `password` on every call.',
    }
  )

  const loadBoard = async ({ board_id, password }: { board_id: string; password?: string }) => {
    const boardId = parseBoardId(board_id)
    if (!boardId) throw new McpUserError('board_id must be a board UUID or a KanbanThing board URL.')

    const read = await kanban.boardRead(
      { board_id_param: boardId, password_attempt: password ?? '', include_history: false },
      actor,
      { adminBypass: isAdmin }
    )
    if (read.status !== 'ok') throw accessError(read.status)

    return { boardId, board: read.board, columns: read.columns, cards: read.cards }
  }

  server.registerTool(
    'create_board',
    {
      title: 'Create a Kanban board',
      description:
        'Create a new KanbanThing board and return its id, shareable URL and password. Every anonymous board is password protected: pass `password` to choose one, otherwise a random password is generated and returned. Pass lifespan_days=0 (default) for a permanent board.',
      inputSchema: {
        name: z.string().trim().min(1).max(100).describe('Board name shown to everyone.'),
        password: passwordInput
          .optional()
          .describe('Board password. A random one is generated and returned if omitted.'),
        columns: z
          .array(columnRefInput)
          .max(10)
          .optional()
          .describe(`Columns left to right after Backlog. Defaults to ${DEFAULT_COLUMNS.join(', ')}.`),
        lifespan_days: z
          .number()
          .int()
          .min(0)
          .max(3650)
          .optional()
          .describe('Days until the board expires, or 0 for permanent (default).'),
      },
      annotations: {
        title: 'Create a Kanban board',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    safeTool(async ({ name, password, columns, lifespan_days }) => {
      const boardPassword = password ?? generatedPassword()
      const boardId = await kanban.boardCreate(
        {
          name_param: name,
          password_param: boardPassword,
          extra_columns: columns ?? DEFAULT_COLUMNS,
          days_param: lifespan_days ?? 0,
        },
        actor
      )
      const board = await kanban.boardRead(
        { board_id_param: boardId, password_attempt: boardPassword, include_history: false },
        actor
      )
      if (board.status !== 'ok') {
        throw new McpUserError('The board was created but could not be read back.')
      }

      return result({
        board: publicBoard(board.board, baseUrl),
        password: boardPassword,
        columns: board.columns.map(publicColumn),
      })
    })
  )

  server.registerTool(
    'get_board',
    {
      title: 'Get a board',
      description:
        'Read a board by id: its name, expiry, columns and how many cards each column holds.',
      inputSchema: boardArgs,
      annotations: {
        title: 'Get a board',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async (args) => {
      const board = await loadBoard(args)
      return result({
        board: publicBoard(board.board, baseUrl),
        columns: board.columns.map((column) => ({
          ...publicColumn(column),
          card_count: board.cards.filter((card) => card.column_id === column.id).length,
        })),
      })
    })
  )

  server.registerTool(
    'list_columns',
    {
      title: 'List columns',
      description: 'List the columns on a board, left to right, with their ids.',
      inputSchema: boardArgs,
      annotations: {
        title: 'List columns',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async (args) => {
      const board = await loadBoard(args)
      return result({ columns: board.columns.map(publicColumn) })
    })
  )

  server.registerTool(
    'list_cards',
    {
      title: 'List cards',
      description: 'List the cards on a board, optionally only those in one column.',
      inputSchema: {
        ...boardArgs,
        column: columnRefInput.optional().describe('Column name or id. Omit for every column.'),
        limit: limitInput.optional().describe('Maximum cards to return. Defaults to 100.'),
      },
      annotations: {
        title: 'List cards',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async ({ column, limit, ...args }) => {
      const board = await loadBoard(args)
      const wanted = column ? columnOrThrow(board.columns, column) : null
      const cards = board.cards.filter((card) => !wanted || card.column_id === wanted.id)

      return result({
        total: cards.length,
        cards: cards.slice(0, limit ?? 100).map(publicCard),
      })
    })
  )

  server.registerTool(
    'create_card',
    {
      title: 'Create a card',
      description: 'Add a card to a column on a board. Lands in Backlog when no column is given.',
      inputSchema: {
        ...boardArgs,
        title: cardTitleInput.describe('Card title.'),
        column: columnRefInput.optional().describe('Column name or id. Defaults to Backlog.'),
        description: cardDescriptionInput.optional(),
        due_date: dueDateInput.optional().describe('Due day as YYYY-MM-DD.'),
        color: colorInput.optional().describe('Card colour as #rrggbb.'),
        assignees: assigneesInput.optional(),
        links: linksInput.optional(),
        tag_ids: tagIdsInput.optional(),
        agent_name: agentNameInput.optional(),
      },
      annotations: {
        title: 'Create a card',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    safeTool(
      async ({
        title,
        column,
        description,
        due_date,
        color,
        assignees,
        links,
        tag_ids,
        agent_name,
        ...args
      }) => {
        const board = await loadBoard(args)
        const target = columnOrThrow(board.columns, column ?? 'Backlog')

        const card = {
          id: crypto.randomUUID(),
          column_id: target.id,
          title,
          description: description ?? null,
          color: color ?? null,
          due_date: due_date ? dayToDueDate(due_date) : null,
          position: nextPosition(board.cards, target.id),
          ...(assignees !== undefined ? { assignees } : {}),
          ...(links !== undefined ? { links: normalizeMcpLinks(links) } : {}),
          ...(tag_ids !== undefined ? { tag_ids } : {}),
        }

        writtenOrThrow(
          await kanban.boardSaveCards(
            {
              board_id_param: board.boardId,
              password_attempt: args.password ?? '',
              cards_param: [card],
              delete_ids: [],
            },
            actor,
            resolveToolAgentContext(agent_name),
            { adminBypass: isAdmin }
          )
        )

        return result({ card, column: target.name })
      }
    )
  )

  server.registerTool(
    'move_card',
    {
      title: 'Move a card',
      description: 'Move a card to another column on the same board, at the end of that column.',
      inputSchema: {
        ...boardArgs,
        card_id: cardIdInput.describe('Card id from list_cards.'),
        column: columnRefInput.describe('Destination column name or id.'),
        agent_name: agentNameInput.optional(),
      },
      annotations: {
        title: 'Move a card',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async ({ card_id, column, agent_name, ...args }) => {
      const board = await loadBoard(args)
      const card = cardOrThrow(board.cards, card_id)
      const target = columnOrThrow(board.columns, column)

      if (card.column_id === target.id) {
        return result({ card: publicCard(card), column: target.name, moved: false })
      }

      const moved = {
        ...publicCard(card),
        column_id: target.id,
        position: nextPosition(board.cards, target.id),
      }
      writtenOrThrow(
        await kanban.boardSaveCards(
          {
            board_id_param: board.boardId,
            password_attempt: args.password ?? '',
            cards_param: [moved],
            delete_ids: [],
          },
          actor,
          resolveToolAgentContext(agent_name),
          { adminBypass: isAdmin }
        )
      )

      return result({ card: moved, column: target.name, moved: true })
    })
  )

  server.registerTool(
    'update_card',
    {
      title: 'Update a card',
      description:
        'Change a card title, description, due date, colour, assignees, links, or tag_ids. Pass null to clear a field. Use move_card to change column.',
      inputSchema: {
        ...boardArgs,
        card_id: cardIdInput.describe('Card id from list_cards.'),
        title: cardTitleInput.optional(),
        description: cardDescriptionInput.nullable().optional(),
        due_date: dueDateInput.nullable().optional().describe('Due day as YYYY-MM-DD, or null.'),
        color: colorInput.nullable().optional().describe('Card colour as #rrggbb, or null.'),
        assignees: assigneesInput.nullable().optional(),
        links: linksInput.nullable().optional(),
        tag_ids: tagIdsInput.nullable().optional(),
        agent_name: agentNameInput.optional(),
      },
      annotations: {
        title: 'Update a card',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(
      async ({
        card_id,
        title,
        description,
        due_date,
        color,
        assignees,
        links,
        tag_ids,
        agent_name,
        ...args
      }) => {
        const edits = { title, description, due_date, color, assignees, links, tag_ids }
        if (Object.values(edits).every((value) => value === undefined)) {
          throw new McpUserError(
            'Pass at least one of title, description, due_date, color, assignees, links, or tag_ids.'
          )
        }

        const board = await loadBoard(args)
        const card = cardOrThrow(board.cards, card_id)

        const updated = {
          ...publicCard(card),
          title: title ?? card.title,
          description: description === undefined ? card.description : description,
          color: color === undefined ? card.color : color,
          due_date: due_date === undefined ? card.due_date : due_date && dayToDueDate(due_date),
          assignees: assignees === undefined ? (card.assignees ?? []) : (assignees ?? []),
          links: links === undefined ? (card.links ?? []) : (links ? normalizeMcpLinks(links) : []),
          tag_ids: tag_ids === undefined ? (card.tag_ids ?? []) : (tag_ids ?? []),
        }
        writtenOrThrow(
          await kanban.boardSaveCards(
            {
              board_id_param: board.boardId,
              password_attempt: args.password ?? '',
              cards_param: [updated],
              delete_ids: [],
            },
            actor,
            resolveToolAgentContext(agent_name),
            { adminBypass: isAdmin }
          )
        )

        return result({ card: updated })
      }
    )
  )

  server.registerTool(
    'delete_card',
    {
      title: 'Delete a card',
      description: 'Permanently delete a card from a board. This cannot be undone.',
      inputSchema: {
        ...boardArgs,
        card_id: cardIdInput.describe('Card id from list_cards.'),
        agent_name: agentNameInput.optional(),
      },
      annotations: {
        title: 'Delete a card',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async ({ card_id, agent_name, ...args }) => {
      const board = await loadBoard(args)
      const card = cardOrThrow(board.cards, card_id)

      writtenOrThrow(
        await kanban.boardSaveCards(
          {
            board_id_param: board.boardId,
            password_attempt: args.password ?? '',
            cards_param: [],
            delete_ids: [card.id],
          },
          actor,
          resolveToolAgentContext(agent_name),
          { adminBypass: isAdmin }
        )
      )

      return result({ deleted: { id: card.id, title: card.title } })
    })
  )

  server.registerTool(
    'get_card',
    {
      title: 'Get a card',
      description: 'Read full details of a single card on a board, including description, tags, links, and creator.',
      inputSchema: {
        ...boardArgs,
        card_id: cardIdInput.describe('Card id from list_cards.'),
      },
      annotations: {
        title: 'Get a card',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async ({ card_id, ...args }) => {
      const board = await loadBoard(args)
      const card = cardOrThrow(board.cards, card_id)
      const col = board.columns.find((c) => c.id === card.column_id)
      return result({
        card: {
          ...publicCard(card),
          column_name: col?.name ?? null,
          created_by_name: card.created_by_name ?? null,
          links: card.links ?? [],
          tag_ids: card.tag_ids ?? [],
        },
      })
    })
  )

  server.registerTool(
    'bulk_create_cards',
    {
      title: 'Bulk create cards',
      description: 'Create up to 50 cards on a board in a single operation.',
      inputSchema: {
        ...boardArgs,
        cards: z
          .array(
            z.object({
              title: cardTitleInput,
              column: columnRefInput.optional().describe('Column name or id. Defaults to Backlog.'),
              description: cardDescriptionInput.optional(),
              due_date: dueDateInput.optional(),
              color: colorInput.optional(),
              assignees: assigneesInput.optional(),
              links: linksInput.optional(),
              tag_ids: tagIdsInput.optional(),
            })
          )
          .min(1)
          .max(50),
        agent_name: agentNameInput.optional(),
      },
      annotations: {
        title: 'Bulk create cards',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    safeTool(async ({ cards: items, agent_name, ...args }) => {
      const board = await loadBoard(args)
      const workingCards = [...board.cards]
      const createdCards: Array<{
        id: string
        column_id: string
        title: string
        description: string | null
        color: string | null
        due_date: string | null
        position: number
        assignees?: Array<{ user_id: string; name: string; email?: string }>
        links?: CardLink[]
        tag_ids?: string[]
      }> = []

      for (const item of items) {
        const target = columnOrThrow(board.columns, item.column ?? 'Backlog')
        const pos = nextPosition(workingCards, target.id)
        const card = {
          id: crypto.randomUUID(),
          column_id: target.id,
          title: item.title,
          description: item.description ?? null,
          color: item.color ?? null,
          due_date: item.due_date ? dayToDueDate(item.due_date) : null,
          position: pos,
          ...(item.assignees ? { assignees: item.assignees } : {}),
          ...(item.links ? { links: normalizeMcpLinks(item.links) } : {}),
          ...(item.tag_ids ? { tag_ids: item.tag_ids } : {}),
        }
        workingCards.push({ ...card, created_at: new Date().toISOString() })
        createdCards.push(card)
      }

      writtenOrThrow(
        await kanban.boardSaveCards(
          {
            board_id_param: board.boardId,
            password_attempt: args.password ?? '',
            cards_param: createdCards,
            delete_ids: [],
          },
          actor,
          resolveToolAgentContext(agent_name),
          { adminBypass: isAdmin }
        )
      )

      return result({ created_count: createdCards.length, cards: createdCards })
    })
  )

  server.registerTool(
    'bulk_update_or_move_cards',
    {
      title: 'Bulk update or move cards',
      description: 'Update fields or move up to 50 existing cards on a board in one call.',
      inputSchema: {
        ...boardArgs,
        updates: z
          .array(
            z.object({
              card_id: cardIdInput,
              column: columnRefInput.optional().describe('Destination column name or id.'),
              title: cardTitleInput.optional(),
              description: cardDescriptionInput.nullable().optional(),
              due_date: dueDateInput.nullable().optional(),
              color: colorInput.nullable().optional(),
              tag_ids: z.array(z.string().regex(UUID_REGEX)).max(20).optional(),
            })
          )
          .min(1)
          .max(50),
        agent_name: agentNameInput.optional(),
      },
      annotations: {
        title: 'Bulk update or move cards',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async ({ updates, agent_name, ...args }) => {
      const board = await loadBoard(args)
      const workingCards = [...board.cards]
      const patchedCards = updates.map((u) => {
        const card = cardOrThrow(workingCards, u.card_id)
        const targetColumn = u.column ? columnOrThrow(board.columns, u.column) : null
        const nextColumnId = targetColumn ? targetColumn.id : card.column_id
        const nextPos =
          targetColumn && targetColumn.id !== card.column_id
            ? nextPosition(workingCards, targetColumn.id)
            : card.position

        const updated = {
          ...publicCard(card),
          column_id: nextColumnId,
          position: nextPos,
          title: u.title ?? card.title,
          description: u.description === undefined ? card.description : u.description,
          color: u.color === undefined ? card.color : u.color,
          due_date: u.due_date === undefined ? card.due_date : u.due_date && dayToDueDate(u.due_date),
          ...(u.tag_ids !== undefined ? { tag_ids: u.tag_ids } : {}),
        }
        const idx = workingCards.findIndex((c) => c.id === card.id)
        if (idx !== -1) {
          workingCards[idx] = { ...workingCards[idx], ...updated }
        }
        return updated
      })

      writtenOrThrow(
        await kanban.boardSaveCards(
          {
            board_id_param: board.boardId,
            password_attempt: args.password ?? '',
            cards_param: patchedCards,
            delete_ids: [],
          },
          actor,
          resolveToolAgentContext(agent_name),
          { adminBypass: isAdmin }
        )
      )

      return result({ updated_count: patchedCards.length, cards: patchedCards })
    })
  )

  server.registerTool(
    'get_board_summary',
    {
      title: 'Get board summary',
      description: 'Get a quick summary of card counts per column and overdue/upcoming tasks.',
      inputSchema: boardArgs,
      annotations: {
        title: 'Get board summary',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async ({ board_id, password }) => {
      const boardId = parseBoardId(board_id)
      if (!boardId) throw new McpUserError('board_id must be a board UUID or a KanbanThing board URL.')
      const summary = await kanban.boardSummary(
        { board_id_param: boardId, password_attempt: password ?? '' },
        actor
      )
      if (summary.status !== 'ok') throw accessError(summary.status)
      return result({ summary })
    })
  )

  server.registerTool(
    'list_board_members',
    {
      title: 'List board members',
      description:
        'List members with explicit roles on a board (requires board owner or admin access). Returns user_id, name, email, and role.',
      inputSchema: boardArgs,
      annotations: {
        title: 'List board members',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async ({ board_id }) => {
      const boardId = parseBoardId(board_id)
      if (!boardId) throw new McpUserError('board_id must be a board UUID or a KanbanThing board URL.')
      const effectiveActor = actor ?? (isAdmin ? ({ id: 'admin', role: 'admin' } as User) : null)
      if (!effectiveActor) throw new McpUserError('Authentication is required to list board members.')
      const res = await kanban.listBoardMembers(boardId, effectiveActor)
      if (res.status !== 'ok') throw accessError(res.status)
      return result({ members: res.members, visibility: res.visibility })
    })
  )

  server.registerTool(
    'list_users',
    {
      title: 'List organization users',
      description:
        'List organization users (user_id, name, email, phone) visible to a board reader, optionally filtered by name or email. Useful for looking up user_id UUIDs for card assignees.',
      inputSchema: {
        ...boardArgs,
        query: z.string().trim().max(120).optional().describe('Optional filter by name or email.'),
      },
      annotations: {
        title: 'List organization users',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async ({ board_id, password, query }) => {
      const boardId = parseBoardId(board_id)
      if (!boardId) throw new McpUserError('board_id must be a board UUID or a KanbanThing board URL.')
      const res = await kanban.listDirectory(boardId, actor, password ?? '', {
        adminBypass: isAdmin,
      })
      if (res.status !== 'ok') throw accessError(res.status)
      const q = query?.trim().toLowerCase() ?? ''
      const users = q
        ? res.users.filter(
            (u) =>
              u.name.toLowerCase().includes(q) ||
              u.email.toLowerCase().includes(q) ||
              (u.phone ?? '').toLowerCase().includes(q)
          )
        : res.users
      return result({ total: users.length, users })
    })
  )

  server.registerTool(
    'list_board_tags',
    {
      title: 'List board tags',
      description: 'List all tags defined on a board.',
      inputSchema: boardArgs,
      annotations: {
        title: 'List board tags',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async ({ board_id, password }) => {
      const boardId = parseBoardId(board_id)
      if (!boardId) throw new McpUserError('board_id must be a board UUID or a KanbanThing board URL.')
      const res = await kanban.listBoardTags(boardId, actor, password ?? '')
      if (res.status !== 'ok') throw accessError(res.status)
      return result({ tags: res.tags })
    })
  )

  server.registerTool(
    'create_board_tag',
    {
      title: 'Create board tag',
      description: 'Create a new tag on a board (or return existing tag with same name).',
      inputSchema: {
        ...boardArgs,
        name: z.string().trim().min(1).max(40),
        color: colorInput.optional(),
      },
      annotations: {
        title: 'Create board tag',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async ({ board_id, password, name, color }) => {
      const boardId = parseBoardId(board_id)
      if (!boardId) throw new McpUserError('board_id must be a board UUID or a KanbanThing board URL.')
      const res = await kanban.createBoardTag(boardId, actor, password ?? '', { name, color: color ?? null })
      if (res.status !== 'ok') throw accessError(res.status)
      return result({ tag: res.tag, created: res.created })
    })
  )

  server.registerTool(
    'delete_board_tag',
    {
      title: 'Delete board tag',
      description: 'Delete a tag from a board.',
      inputSchema: {
        ...boardArgs,
        tag_id: z.string().regex(UUID_REGEX, 'tag_id must be a UUID'),
      },
      annotations: {
        title: 'Delete board tag',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async ({ board_id, password, tag_id }) => {
      const boardId = parseBoardId(board_id)
      if (!boardId) throw new McpUserError('board_id must be a board UUID or a KanbanThing board URL.')
      writtenOrThrow(await kanban.deleteBoardTag(boardId, tag_id, actor, password ?? ''))
      return result({ deleted: tag_id })
    })
  )

  server.registerTool(
    'list_board_notes',
    {
      title: 'List board notes',
      description: 'List handoff/feedback notes on a board.',
      inputSchema: boardArgs,
      annotations: {
        title: 'List board notes',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async ({ board_id, password }) => {
      const boardId = parseBoardId(board_id)
      if (!boardId) throw new McpUserError('board_id must be a board UUID or a KanbanThing board URL.')
      const res = await kanban.listBoardNotes(boardId, actor, password ?? '')
      if (res.status !== 'ok') throw accessError(res.status)
      return result({ notes: res.notes })
    })
  )

  server.registerTool(
    'create_board_note',
    {
      title: 'Create board note',
      description: 'Add a handoff or feedback note to a board (optionally linked to a card).',
      inputSchema: {
        ...boardArgs,
        title: z.string().trim().min(1).max(160),
        body: z.string().trim().min(1).max(8000),
        card_id: cardIdInput.nullable().optional(),
      },
      annotations: {
        title: 'Create board note',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    safeTool(async ({ board_id, password, title, body, card_id }) => {
      const boardId = parseBoardId(board_id)
      if (!boardId) throw new McpUserError('board_id must be a board UUID or a KanbanThing board URL.')
      const authorName = actor?.name
        ? `${agentContext?.agentName ?? 'MCP'} (${actor.name})`
        : agentContext?.agentName ?? 'MCP'
      const res = await kanban.createBoardNote(boardId, actor, password ?? '', {
        title,
        body,
        card_id: card_id ?? null,
        author_name: authorName,
      })
      if (res.status === 'invalid_card') {
        throw new McpUserError('Card not found on this board.')
      }
      if (res.status !== 'ok') throw accessError(res.status)
      return result({ note: res.note })
    })
  )

  server.registerTool(
    'update_board_note',
    {
      title: 'Update board note',
      description: 'Update a board note title, body, or linked card.',
      inputSchema: {
        ...boardArgs,
        note_id: z.string().regex(UUID_REGEX, 'note_id must be a UUID'),
        title: z.string().trim().min(1).max(160).optional(),
        body: z.string().trim().min(1).max(8000).optional(),
        card_id: cardIdInput.nullable().optional(),
      },
      annotations: {
        title: 'Update board note',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async ({ board_id, password, note_id, title, body, card_id }) => {
      const boardId = parseBoardId(board_id)
      if (!boardId) throw new McpUserError('board_id must be a board UUID or a KanbanThing board URL.')
      const res = await kanban.updateBoardNote(boardId, note_id, actor, password ?? '', {
        title,
        body,
        card_id,
      })
      if (res.status === 'invalid_card') {
        throw new McpUserError('Card not found on this board.')
      }
      if (res.status === 'note_not_found') {
        throw new McpUserError('Note not found.')
      }
      if (res.status !== 'ok') throw accessError(res.status)
      return result({ note: res.note })
    })
  )

  if (actor) {
    server.registerTool(
      'list_my_boards',
      {
        title: 'List my boards',
        description: 'List boards accessible to the authenticated team member.',
        inputSchema: {},
        annotations: {
          title: 'List my boards',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      safeTool(async () => {
        const boards = await kanban.listMyBoards(actor)
        const normalizedBase = baseUrl.replace(/\/+$/, '')
        return result({
          total: boards.length,
          boards: boards.map((b) => ({
            ...b,
            url: `${normalizedBase}/board?id=${b.id}`,
          })),
        })
      })
    )
  }

  server.registerTool(
    'get_board_history',
    {
      title: 'Get board history',
      description: 'Read the audit event history of a board (creations, moves, updates, deletions).',
      inputSchema: {
        ...boardArgs,
        limit: limitInput.optional().describe('Maximum events to return (1-200). Defaults to 50.'),
        before: z
          .string()
          .optional()
          .describe('ISO-8601 timestamp cursor to paginate older events.'),
      },
      annotations: {
        title: 'Get board history',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    safeTool(async ({ board_id, password, limit, before }) => {
      const boardId = parseBoardId(board_id)
      if (!boardId) {
        throw new McpUserError('board_id must be a board UUID or a KanbanThing board URL.')
      }

      const history = await kanban.getBoardHistory(
        boardId,
        actor,
        password ?? '',
        limit ?? 50,
        before,
        { adminBypass: isAdmin }
      )
      if (history.status !== 'ok') throw accessError(history.status)

      return result({
        events: history.events,
        hasMore: history.hasMore,
      })
    })
  )

  if (isAdmin && adminOptions?.admin) {
    const adminService = adminOptions.admin
    const requireAdmin = () => {
      if (!isAdmin) throw new McpUserError('Admin access required.')
    }

    server.registerTool(
      'admin_list_boards',
      {
        title: 'Admin: List all boards',
        description:
          'List all boards on the instance with visibility, owner, password status, and timestamps.',
        inputSchema: {},
        annotations: {
          title: 'Admin: List all boards',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      safeTool(async () => {
        requireAdmin()
        const boards = await adminService.listBoards()
        const normalizedBase = baseUrl.replace(/\/+$/, '')
        return result({
          total: boards.length,
          boards: boards.map((b) => ({
            ...b,
            url: `${normalizedBase}/board?id=${b.id}`,
          })),
        })
      })
    )

    server.registerTool(
      'admin_update_board',
      {
        title: 'Admin: Update board settings',
        description:
          'Update a board visibility (private, link, public), set or clear its password (pass null to clear), or generate/revoke its read-only view token.',
        inputSchema: {
          board_id: boardIdInput,
          visibility: z.enum(['private', 'link', 'public']).optional(),
          new_password: z.string().max(128).nullable().optional(),
          view_token_action: z.enum(['generate', 'revoke']).optional(),
        },
        annotations: {
          title: 'Admin: Update board settings',
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      safeTool(async ({ board_id, visibility, new_password, view_token_action }) => {
        requireAdmin()
        const boardId = parseBoardId(board_id)
        if (!boardId) {
          throw new McpUserError('board_id must be a board UUID or a KanbanThing board URL.')
        }
        const board = await adminService.updateBoard(boardId, {
          visibility,
          new_password,
          view_token_action,
        })
        if (!board) {
          throw new McpUserError('Board not found.')
        }
        return result({ board })
      })
    )

    server.registerTool(
      'admin_list_users',
      {
        title: 'Admin: List all users',
        description: 'List all registered user accounts and their roles.',
        inputSchema: {},
        annotations: {
          title: 'Admin: List all users',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      safeTool(async () => {
        requireAdmin()
        const users = await adminService.listUsers()
        return result({ total: users.length, users })
      })
    )

    server.registerTool(
      'admin_update_user_role',
      {
        title: 'Admin: Update user role',
        description: 'Promote a user to admin or demote an admin to user.',
        inputSchema: {
          user_id: z.string().regex(UUID_REGEX, 'user_id must be a UUID'),
          role: z.enum(['user', 'admin']),
        },
        annotations: {
          title: 'Admin: Update user role',
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      safeTool(async ({ user_id, role }) => {
        requireAdmin()
        if (actor && user_id === actor.id && role !== 'admin') {
          throw new McpUserError('You cannot remove your own admin role.')
        }
        const user = await adminService.updateUserRole(user_id, role)
        if (!user) {
          throw new McpUserError('User not found.')
        }
        return result({ user })
      })
    )

    if (adminOptions.driver) {
      const driver = adminOptions.driver
      server.registerTool(
        'admin_get_usage',
        {
          title: 'Admin: Get database usage',
          description: 'Get database storage usage, row counts, and capacity warnings.',
          inputSchema: {},
          annotations: {
            title: 'Admin: Get database usage',
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        },
        safeTool(async () => {
          requireAdmin()
          const usage = await getUsageSnapshot(driver, adminOptions.d1LimitBytes)
          return result({ usage })
        })
      )
    }

    if (adminOptions.auth) {
      const authService = adminOptions.auth
      server.registerTool(
        'admin_list_otps',
        {
          title: 'Admin: List recent OTPs',
          description: 'List recent admin OTP verification requests.',
          inputSchema: {},
          annotations: {
            title: 'Admin: List recent OTPs',
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        },
        safeTool(async () => {
          requireAdmin()
          const adminActor: User = actor ?? {
            id: '00000000-0000-0000-0000-000000000000',
            email: 'mcp-admin@local',
            name: 'MCP Admin',
            phone: null,
            phone_verified: true,
            role: 'admin',
            created_at: new Date().toISOString(),
          }
          const otps = await authService.listAdminOtps(adminActor)
          return result({ total: otps.length, otps })
        })
      )
    }

    server.registerTool(
      'admin_list_tokens',
      {
        title: 'Admin: List all API tokens',
        description: 'List all per-user MCP API tokens with expiration, agent name, and lock status.',
        inputSchema: {},
        annotations: {
          title: 'Admin: List all API tokens',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      safeTool(async () => {
        requireAdmin()
        const tokens = await adminService.listTokens()
        return result({ total: tokens.length, tokens })
      })
    )

    server.registerTool(
      'admin_update_token',
      {
        title: 'Admin: Extend or revoke an API token',
        description: 'Extend an API token expiration beyond 30 days (up to 3650 days) or revoke/unrevoke it.',
        inputSchema: {
          token_id: z.string().regex(UUID_REGEX, 'token_id must be a UUID'),
          expires_in_days: z.number().int().min(1).max(3650).optional(),
          expires_at: z.string().datetime().optional(),
          revoke: z.boolean().optional(),
        },
        annotations: {
          title: 'Admin: Extend or revoke an API token',
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      safeTool(async ({ token_id, expires_in_days, expires_at, revoke }) => {
        requireAdmin()
        const token = await adminService.updateToken(token_id, {
          expires_in_days,
          expires_at,
          revoke,
        })
        if (!token) throw new McpUserError('Token not found.')
        return result({ token })
      })
    )

    server.registerTool(
      'admin_lock_user',
      {
        title: 'Admin: Lock or unlock a user',
        description: 'Lock a user account (immediately invalidating sessions and API tokens) or unlock it.',
        inputSchema: {
          user_id: z.string().regex(UUID_REGEX, 'user_id must be a UUID'),
          locked: z.boolean(),
          reason: z.string().max(240).optional(),
        },
        annotations: {
          title: 'Admin: Lock or unlock a user',
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      safeTool(async ({ user_id, locked, reason }) => {
        requireAdmin()
        if (actor && user_id === actor.id && locked) {
          throw new McpUserError('You cannot lock your own account.')
        }
        const user = await adminService.setUserLocked(user_id, locked, reason)
        if (!user) throw new McpUserError('User not found.')
        return result({ user })
      })
    )

    server.registerTool(
      'admin_delete_user',
      {
        title: 'Admin: Delete a user',
        description: 'Permanently delete a user account and cascade-delete all their sessions and API tokens.',
        inputSchema: {
          user_id: z.string().regex(UUID_REGEX, 'user_id must be a UUID'),
        },
        annotations: {
          title: 'Admin: Delete a user',
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      safeTool(async ({ user_id }) => {
        requireAdmin()
        if (actor && user_id === actor.id) {
          throw new McpUserError('You cannot delete your own account.')
        }
        const deleted = await adminService.deleteUser(user_id)
        if (!deleted) throw new McpUserError('User not found.')
        return result({ deleted: user_id })
      })
    )

    server.registerTool(
      'admin_get_user_permissions',
      {
        title: 'Admin: Get user board permissions & tokens',
        description: 'Inspect which boards a specific user has permissions on and their MCP API tokens.',
        inputSchema: {
          user_id: z.string().regex(UUID_REGEX, 'user_id must be a UUID'),
        },
        annotations: {
          title: 'Admin: Get user board permissions & tokens',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      safeTool(async ({ user_id }) => {
        requireAdmin()
        const [users, boards, allTokens] = await Promise.all([
          adminService.listUsers(),
          adminService.getUserBoardPermissions(user_id),
          adminService.listTokens(),
        ])
        const targetUser = users.find((u) => u.id === user_id) ?? null
        if (!targetUser || !boards) throw new McpUserError('User not found.')
        return result({
          user: targetUser,
          boards,
          tokens: allTokens.filter((t) => t.user_id === user_id),
        })
      })
    )

    server.registerTool(
      'admin_set_user_board_role',
      {
        title: 'Admin: Set user role on a board',
        description: 'Grant, update, or revoke a specific user role (owner, editor, viewer, or null) on a board.',
        inputSchema: {
          user_id: z.string().regex(UUID_REGEX, 'user_id must be a UUID'),
          board_id: boardIdInput,
          role: z.enum(['owner', 'editor', 'viewer']).nullable(),
        },
        annotations: {
          title: 'Admin: Set user role on a board',
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      safeTool(async ({ user_id, board_id, role }) => {
        requireAdmin()
        const boardId = parseBoardId(board_id)
        if (!boardId) throw new McpUserError('board_id must be a board UUID or a KanbanThing board URL.')
        const permission = await adminService.setUserBoardRole(user_id, boardId, role)
        if (!permission) throw new McpUserError('User or board not found.')
        return result({ permission })
      })
    )
  }

  return server
}
