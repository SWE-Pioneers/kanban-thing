import { z } from 'zod'
import { BOARD_ACTIONS, type BoardAction } from './board-actions'
import { normalizeCardLinkUrl } from './links'

export { BOARD_ACTIONS, type BoardAction }

// ---------------------------------------------------------------------------
// Domain Types (Single Source of Truth across Client, Worker, and Node VPS)
// ---------------------------------------------------------------------------

export type BoardVisibility = 'private' | 'link' | 'public'
export type BoardRole = 'owner' | 'editor' | 'viewer'
export type UserRole = 'user' | 'admin'

export interface RoleActionPolicy {
  role: Exclude<BoardRole, 'owner'>
  action: BoardAction
  allowed: boolean
  own_only: boolean
  assigned_only: boolean
  allowed_columns: string[]
}

export interface UserActionPolicy {
  user_id: string
  action: BoardAction
  allowed: boolean
  own_only: boolean
  assigned_only: boolean
  allowed_columns: string[]
}

export type UserActionPolicyInput = Omit<UserActionPolicy, 'user_id'>

export type EffectiveBoardPermissions = Record<
  BoardAction,
  {
    allowed: boolean
    own_only: boolean
    assigned_only: boolean
    allowed_columns: string[]
  }
>

export type WriteResult = 'ok' | 'wrong_password' | 'not_found' | 'forbidden'

export type BoardEventEntityType = 'board' | 'column' | 'card' | 'member' | 'note'
export type BoardEventAction =
  | 'created'
  | 'updated'
  | 'moved'
  | 'deleted'
  | 'renamed'
  | 'password_changed'
  | 'duplicated'
  | 'brief_updated'
  | 'visibility_changed'
  | 'member_added'
  | 'member_removed'

export interface User {
  id: string
  email: string
  name: string
  phone: string | null
  phone_verified: boolean
  role: UserRole
  locked_at?: string | null
  created_at: string
}

export interface DirectoryUser {
  user_id: string
  name: string
  email: string
  phone: string | null
}

export interface BoardMember {
  user_id: string
  email: string
  name: string
  role: BoardRole
  created_at: string
}

export interface CardAssignee {
  user_id: string
  name: string
  email?: string
}

export interface CardLink {
  id: string
  label: string
  url: string
}

export interface CardImage {
  id: string
  name: string
  url: string
}

export interface BoardTag {
  id: string
  board_id: string
  name: string
  color: string | null
}

export interface Card {
  id: string
  task_number?: number | null
  title: string
  description: string | null
  color: string | null
  due_date: string | null
  position: number
  column_id: string
  created_at: string
  created_by_id?: string | null
  created_by_name?: string | null
  assignees?: CardAssignee[]
  links?: CardLink[]
  images?: CardImage[]
  tag_ids?: string[]
}

export interface Column {
  id: string
  board_id: string
  name: string
  position: number
  created_at: string
}

export interface Board {
  id: string
  name: string
  created_at: string
  expires_at: string | null
  visibility?: BoardVisibility
  owner_id?: string | null
}

export interface CardHistory {
  id: string
  card_id: string
  from_column: string
  to_column: string
  timestamp: string
}

export interface BoardEvent {
  id: string
  board_id: string
  actor_id: string | null
  actor_name: string
  entity_type: BoardEventEntityType
  entity_id: string | null
  action: BoardEventAction
  summary: string
  diff: Record<string, unknown> | null
  created_at: string
}

export interface BoardNote {
  id: string
  board_id: string
  card_id: string | null
  card_title: string | null
  author_id: string | null
  author_name: string
  title: string
  body: string
  tagged_user_ids: string[]
  tagged_users: DirectoryUser[]
  created_at: string
  updated_at: string
}

export interface BoardNotification {
  id: string
  board_id: string
  user_id: string
  actor_id: string | null
  actor_name: string
  source_type: 'note' | 'card'
  source_id: string
  message: string
  read_at: string | null
  created_at: string
}

export interface RelatedBoardRef {
  id: string
  name: string
  cover_image?: string | null
}

export interface BoardSwitcherItem {
  id: string
  name: string
  visibility: BoardVisibility
  role: BoardRole | null
  requires_password: boolean
  expires_at: string | null
  unread_count: number
  cover_image?: string | null
}

export interface AdminOtpItem {
  id: string
  phone: string
  email: string
  name: string
  code: string
  purpose: 'register' | 'login' | 'password_reset'
  expires_at: string
  consumed_at: string | null
  created_at: string
}

export interface AdminBoardItem {
  id: string
  name: string
  visibility: BoardVisibility
  requires_password: boolean
  view_token: string | null
  owner_id: string | null
  owner_name: string | null
  owner_email: string | null
  expires_at: string | null
  created_at: string
  updated_at: string
}

export interface AdminUserItem {
  id: string
  email: string
  name: string
  phone: string | null
  phone_verified: boolean
  role: UserRole
  locked_at: string | null
  locked_reason: string | null
  created_at: string
}

export interface UserApiToken {
  id: string
  user_id: string
  agent_name: string
  label: string
  token_prefix: string
  expires_at: string
  last_used_at: string | null
  revoked_at: string | null
  created_at: string
}

export interface AdminUserApiToken extends UserApiToken {
  user_name: string
  user_email: string
  user_locked_at: string | null
}

export interface AdminUserBoardPermission {
  board_id: string
  board_name: string
  visibility: BoardVisibility
  is_owner: boolean
  member_role: BoardRole | null
  effective_access: 'owner' | 'editor' | 'viewer' | 'link_only' | 'none'
}

export interface AdminUsageSnapshot {
  dialect: 'sqlite' | 'postgres'
  dbBytes: number
  dbLimitBytes: number
  dbUsagePct: number
  counts: {
    users: number
    boards: number
    cards: number
    board_events: number
    board_notes: number
  }
  warnings: string[]
  checkedAt: string
}

export interface MyBoardSummary {
  id: string
  name: string
  visibility: BoardVisibility
  role: BoardRole
  expires_at: string | null
  created_at: string
  updated_at: string
  requires_password: boolean
  column_count: number
  card_count: number
  unread_count?: number
  cover_image?: string | null
  preview: { cardCount: number }[]
}

export type BoardRead =
  | { status: 'wrong_password' | 'not_found' | 'forbidden' }
  | {
      status: 'ok'
      board: {
        id: string
        created_at: string
        name: string
        expires_at: string | null
        requires_password: boolean
        visibility: BoardVisibility
        owner_id: string | null
        role: BoardRole | null
        cover_image?: string | null
        links?: CardLink[]
        related_boards?: RelatedBoardRef[]
      }
      columns: Column[]
      cards: Card[]
      tags?: BoardTag[]
      card_history: CardHistory[]
      events?: BoardEvent[]
      permissions?: EffectiveBoardPermissions
    }

export type BoardSharedRead =
  | { status: 'not_found' }
  | {
      status: 'ok'
      read_only: true
      board: {
        name: string
        expires_at: string | null
      }
      columns: Omit<Column, 'board_id'>[]
      cards: Card[]
      tags?: BoardTag[]
    }

export type BoardSummaryResult =
  | { status: 'wrong_password' | 'not_found' | 'forbidden' }
  | {
      status: 'ok'
      requires_password: boolean
      name: string
      expires_at: string | null
      visibility: BoardVisibility
    }

export type BoardBriefResult =
  | { status: 'wrong_password' | 'not_found' | 'forbidden' }
  | {
      status: 'ok'
      brief: string | null
      cover_image?: string | null
      links?: CardLink[]
      related_boards?: RelatedBoardRef[]
    }

export type BoardInfoResult =
  | { status: 'wrong_password' | 'not_found' | 'forbidden' }
  | {
      status: 'ok'
      brief: string | null
      cover_image: string | null
      links: CardLink[]
      related_boards: RelatedBoardRef[]
    }

export type BoardViewTokenResult =
  | { status: 'wrong_password' | 'not_found' | 'forbidden' }
  | { status: 'ok'; view_token: string }

export type BoardDuplicateResult =
  | { status: 'wrong_password' | 'not_found' | 'forbidden' }
  | { status: 'ok'; board_id: string }

export type CardRowInput = Pick<
  Card,
  'id' | 'column_id' | 'title' | 'description' | 'color' | 'due_date' | 'position'
> & {
  assignees?: CardAssignee[]
  links?: CardLink[]
  images?: CardImage[]
  tag_ids?: string[]
}

export type ColumnRowInput = Pick<Column, 'id' | 'name' | 'position'>

// ---------------------------------------------------------------------------
// Zod Request Validation Schemas
// ---------------------------------------------------------------------------

const uuidSchema = z.string().uuid()
const passwordSchema = z.string().max(256)

const httpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((val) => {
    try {
      const parsed = new URL(val)
      return parsed.protocol === 'http:' || parsed.protocol === 'https:'
    } catch {
      return false
    }
  }, 'URL must start with http:// or https://')

const cardLinkUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .transform((val) => normalizeCardLinkUrl(val)?.url ?? val)
  .refine(
    (val) => normalizeCardLinkUrl(val) !== null,
    'Enter a valid URL (http/https), phone number, or email'
  )

export const phoneSchema = z
  .string()
  .trim()
  .min(7, 'Phone number is too short')
  .max(24, 'Phone number is too long')
  .regex(/^[+0-9()\-\s]{7,24}$/, 'Enter a valid phone number')
  .transform((v) => v.replace(/[\s()-]+/g, ''))
  .refine((v) => /^\+?\d{7,18}$/.test(v), 'Enter a valid phone number')

export const cardAssigneeSchema = z.object({
  user_id: uuidSchema,
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(255).optional(),
})

export const cardLinkSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().trim().min(1).max(160),
  url: cardLinkUrlSchema,
})

export const cardImageSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(200),
  url: httpUrlSchema,
})

export const registerSchema = z.object({
  email: z.string().trim().email().max(255).transform((v) => v.toLowerCase()),
  name: z.string().trim().min(1).max(120),
  phone: phoneSchema.optional(),
  password: z.string().min(8).max(256),
})

export const requestOtpSchema = z.object({
  email: z.string().trim().email().max(255).transform((v) => v.toLowerCase()),
  name: z.string().trim().min(1).max(120),
  phone: phoneSchema,
  password: z.string().min(8).max(256),
})

export const verifyOtpSchema = z.object({
  request_id: uuidSchema,
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code'),
})

export const loginSchema = z.object({
  email: z.string().trim().email().max(255).transform((v) => v.toLowerCase()).optional(),
  identifier: z.string().trim().min(3).max(255).optional(),
  password: z.string().min(1).max(256),
}).refine((val) => Boolean(val.email || val.identifier), {
  message: 'Email or phone number is required',
})

export const visibilityUpdateSchema = z.object({
  visibility: z.enum(['private', 'link', 'public']),
})

export const roleActionPolicySchema = z.object({
  role: z.enum(['editor', 'viewer']),
  action: z.enum(BOARD_ACTIONS),
  allowed: z.boolean(),
  own_only: z.boolean().default(false),
  assigned_only: z.boolean().default(false),
  allowed_columns: z.array(uuidSchema).max(100).default([]),
})

export const updateRolePoliciesSchema = z.object({
  policies: z.array(roleActionPolicySchema).max(100),
})

export const userActionPolicySchema = z.object({
  action: z.enum(BOARD_ACTIONS),
  allowed: z.boolean(),
  own_only: z.boolean().default(false),
  assigned_only: z.boolean().default(false),
  allowed_columns: z.array(uuidSchema).max(100).default([]),
})

export const updateUserPoliciesSchema = z.object({
  policies: z.array(userActionPolicySchema).max(100),
})

export const addMemberSchema = z.object({
  email: z.string().trim().email().max(255).transform((v) => v.toLowerCase()),
  role: z.enum(['editor', 'viewer']).default('editor'),
})

export const claimBoardSchema = z.object({
  password_attempt: passwordSchema.optional().default(''),
})

export const createNoteSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(20000),
  card_id: uuidSchema.nullable().optional().default(null),
  author_name: z.string().trim().min(1).max(120).optional(),
  tagged_user_ids: z.array(uuidSchema).max(50).optional().default([]),
  addressed_notification_id: uuidSchema.optional(),
})

export const updateNoteSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  body: z.string().trim().min(1).max(20000).optional(),
  card_id: uuidSchema.nullable().optional(),
  tagged_user_ids: z.array(uuidSchema).max(50).optional(),
})

export const coverImageSchema = z
  .string()
  .trim()
  .max(250_000, 'Image is too large (max ~180 KB compressed)')
  .refine((val) => {
    if (val === '') return true
    if (val.startsWith('/brand/') || val.startsWith('/icons/') || val.startsWith('/clients/')) {
      return !val.includes('..')
    }
    if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(val)) {
      return true
    }
    try {
      const parsed = new URL(val)
      return parsed.protocol === 'http:' || parsed.protocol === 'https:'
    } catch {
      return false
    }
  }, 'Enter a valid image upload, http(s) URL, or local brand path')

export const updateBoardInfoSchema = z.object({
  brief: z.string().max(4000).nullable().optional(),
  cover_image: coverImageSchema.nullable().optional(),
  links: z.array(cardLinkSchema).max(50).optional(),
  related_board_ids: z.array(uuidSchema).max(50).optional(),
})

export const createTagSchema = z.object({
  name: z.string().trim().min(1, 'Label name is required').max(40, 'Label name is too long'),
  color: z
    .string()
    .trim()
    .regex(/^#(?:[A-Fa-f0-9]{3}|[A-Fa-f0-9]{6})$/, 'Color must be a valid hex code')
    .nullable()
    .optional()
    .default(null),
})

export const cardRowSchema = z.object({
  id: uuidSchema,
  column_id: uuidSchema,
  title: z.string().max(500),
  description: z.string().max(20000).nullable().optional().default(null),
  color: z.string().max(64).nullable().optional().default(null),
  due_date: z.string().max(64).nullable().optional().default(null),
  position: z.number().int(),
  assignees: z.array(cardAssigneeSchema).max(25).optional(),
  links: z.array(cardLinkSchema).max(25).optional(),
  images: z.array(cardImageSchema).max(20).optional(),
  tag_ids: z.array(uuidSchema).max(30).optional(),
})

export const columnRowSchema = z.object({
  id: uuidSchema,
  name: z.string().min(1).max(200),
  position: z.number().int(),
})

export const rpcSchemas = {
  board_create: z.object({
    name_param: z.string().max(200).optional().default('Untitled Board'),
    password_param: passwordSchema.nullable().optional().default(null),
    extra_columns: z.array(z.string().max(200)).max(50).optional().default([]),
    days_param: z.number().int().min(0).max(3650).nullable().optional().default(0),
    visibility_param: z.enum(['private', 'link', 'public']).optional(),
  }),
  board_read: z.object({
    board_id_param: uuidSchema,
    password_attempt: passwordSchema.optional().default(''),
    include_history: z.boolean().optional().default(false),
  }),
  board_save_cards: z.object({
    board_id_param: uuidSchema,
    password_attempt: passwordSchema.optional().default(''),
    cards_param: z.array(cardRowSchema).max(1000).optional().default([]),
    delete_ids: z.array(uuidSchema).max(1000).optional().default([]),
  }),
  board_save_columns: z.object({
    board_id_param: uuidSchema,
    password_attempt: passwordSchema.optional().default(''),
    columns_param: z.array(columnRowSchema).max(200).optional().default([]),
    delete_ids: z.array(uuidSchema).max(200).optional().default([]),
  }),
  board_rename: z.object({
    board_id_param: uuidSchema,
    password_attempt: passwordSchema.optional().default(''),
    new_name: z.string().max(200),
  }),
  board_delete: z.object({
    board_id_param: uuidSchema,
    password_attempt: passwordSchema.optional().default(''),
  }),
  board_set_password: z.object({
    board_id_param: uuidSchema,
    current_password: passwordSchema.optional().default(''),
    new_password: passwordSchema.optional().default(''),
  }),
  board_requires_password: z.object({
    board_id_param: uuidSchema,
  }),
  board_check_password: z.object({
    board_id_param: uuidSchema,
    password_attempt: passwordSchema.optional().default(''),
  }),
  board_duplicate: z.object({
    board_id_param: uuidSchema,
    password_attempt: passwordSchema.optional().default(''),
    new_name: z.string().max(200).optional().default(''),
    include_cards: z.boolean().optional().default(true),
    days_param: z.number().int().min(0).max(3650).nullable().optional().default(0),
  }),
  board_brief: z.object({
    board_id_param: uuidSchema,
    password_attempt: passwordSchema.optional().default(''),
  }),
  board_set_brief: z.object({
    board_id_param: uuidSchema,
    password_attempt: passwordSchema.optional().default(''),
    brief_param: z.string().max(4000).optional().default(''),
  }),
  board_summary: z.object({
    board_id_param: uuidSchema,
    password_attempt: passwordSchema.optional().default(''),
  }),
  board_read_shared: z.object({
    view_token_param: uuidSchema,
    board_id_param: uuidSchema.optional(),
  }),
  board_view_token: z.object({
    board_id_param: uuidSchema,
    password_attempt: passwordSchema.optional().default(''),
  }),
  board_revoke_view_token: z.object({
    board_id_param: uuidSchema,
    password_attempt: passwordSchema.optional().default(''),
  }),
  cli_usage_totals: z.object({}).optional().default({}),
  bump_cli_check: z.object({
    version_param: z.string().min(1).max(64),
  }),
} as const

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().trim().url().max(2048),
  keys: z.object({
    p256dh: z.string().trim().min(10).max(512),
    auth: z.string().trim().min(10).max(256),
  }),
})

export const pushUnsubscribeSchema = z.object({
  endpoint: z.string().trim().url().max(2048),
})

export const forgotPasswordSchema = z.object({
  identifier: z.string().trim().min(3, 'Enter your email or phone').max(255),
})

export const resetPasswordSchema = z
  .object({
    request_id: uuidSchema.optional(),
    code: z.string().trim().regex(/^\d{6}$/, 'Verification code must be 6 digits').optional(),
    token: z.string().trim().min(16).max(256).optional(),
    new_password: passwordSchema,
  })
  .refine((v) => Boolean(v.token || (v.request_id && v.code)), {
    message: 'Provide either a reset token or request_id and 6-digit code.',
  })

export type RpcName = keyof typeof rpcSchemas
