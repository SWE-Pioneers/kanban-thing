import type {
  AdminBoardItem,
  AdminOtpItem,
  AdminUsageSnapshot,
  AdminUserApiToken,
  AdminUserBoardPermission,
  AdminUserItem,
  BoardEvent,
  BoardInfoResult,
  BoardMember,
  BoardNote,
  BoardNotification,
  BoardRole,
  BoardSwitcherItem,
  BoardTag,
  BoardVisibility,
  CardLink,
  DirectoryUser,
  MyBoardSummary,
  RoleActionPolicy,
  User,
  UserActionPolicy,
  UserActionPolicyInput,
  UserApiToken,
} from '@shared/contracts'

export interface RpcResponse<T = unknown> {
  data: T | null
  error: Error | null
}

export interface ApiClient {
  rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<RpcResponse<T>>
}

export class ApiError extends Error {
  status: number
  code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

async function parseJsonSafe(res: Response): Promise<unknown> {
  const text = await res.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function errorMessageFrom(payload: unknown, fallback: string): string {
  if (typeof payload === 'object' && payload !== null) {
    const record = payload as Record<string, unknown>
    if (typeof record.error === 'string' && record.error) return record.error
    if (typeof record.message === 'string' && record.message) return record.message
  }
  return fallback
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  })

  const payload = await parseJsonSafe(res)
  if (!res.ok) {
    const code =
      typeof payload === 'object' && payload !== null && typeof (payload as Record<string, unknown>).code === 'string'
        ? ((payload as Record<string, unknown>).code as string)
        : undefined
    throw new ApiError(errorMessageFrom(payload, `Request failed (${res.status})`), res.status, code)
  }

  return payload as T
}

export function createClient(): ApiClient {
  return {
    async rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<RpcResponse<T>> {
      try {
        const res = await fetch(`/api/rpc/${encodeURIComponent(fn)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(args ?? {}),
        })

        const payload = await parseJsonSafe(res)
        if (!res.ok) {
          return {
            data: null,
            error: new ApiError(errorMessageFrom(payload, `RPC ${fn} failed (${res.status})`), res.status),
          }
        }

        if (typeof payload === 'object' && payload !== null && 'data' in payload && Object.keys(payload).every((k) => k === 'data' || k === 'error')) {
          const wrapped = payload as { data?: T; error?: string | null }
          if (wrapped.error) {
            return { data: null, error: new Error(String(wrapped.error)) }
          }
          return { data: (wrapped.data ?? null) as T | null, error: null }
        }

        return { data: payload as T, error: null }
      } catch (err) {
        return {
          data: null,
          error: err instanceof Error ? err : new Error(String(err)),
        }
      }
    },
  }
}

export type RequestOtpResponse =
  | { status: 'bootstrapped'; user: User }
  | { status: 'otp_sent'; request_id: string; expires_at: string; message: string }

export async function authMe(): Promise<{
  user: User | null
  bootstrap_required: boolean
  public_base_url: string | null
}> {
  try {
    const data = await requestJson<{
      user?: User | null
      bootstrap_required?: boolean
      public_base_url?: string | null
    }>('/api/auth/me')
    return {
      user: data?.user ?? null,
      bootstrap_required: Boolean(data?.bootstrap_required),
      public_base_url: data?.public_base_url ?? null,
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return { user: null, bootstrap_required: false, public_base_url: null }
    }
    throw err
  }
}

export async function authRegister(input: {
  email: string
  name: string
  phone?: string
  password: string
}): Promise<{ user: User }> {
  return requestJson<{ user: User }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function authRequestOtp(input: {
  name: string
  email: string
  phone: string
  password: string
}): Promise<RequestOtpResponse> {
  return requestJson<RequestOtpResponse>('/api/auth/request-otp', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function authVerifyOtp(input: {
  request_id: string
  code: string
}): Promise<{ user: User }> {
  return requestJson<{ user: User }>('/api/auth/verify-otp', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export interface ForgotPasswordResponse {
  status: 'otp_sent' | 'email_sent'
  request_id?: string
  expires_at: string
  message: string
}

export async function authForgotPassword(input: {
  identifier: string
}): Promise<ForgotPasswordResponse> {
  return requestJson<ForgotPasswordResponse>('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function authResetPassword(input: {
  request_id?: string
  code?: string
  token?: string
  new_password: string
}): Promise<{ user: User }> {
  return requestJson<{ user: User }>('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function authLogin(input: {
  identifier?: string
  email?: string
  password: string
}): Promise<{ user: User }> {
  return requestJson<{ user: User }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function authLogout(): Promise<void> {
  await requestJson<unknown>('/api/auth/logout', {
    method: 'POST',
  })
}

export async function updateProfile(input: {
  name?: string
  email?: string
  phone?: string | null
  current_password?: string
  new_password?: string
}): Promise<{ user: User }> {
  return requestJson<{ user: User }>('/api/auth/me', {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

export async function listUserApiTokens(): Promise<{ tokens: UserApiToken[] }> {
  const data = await requestJson<{ tokens?: UserApiToken[] }>('/api/auth/tokens')
  return { tokens: data?.tokens ?? [] }
}

export async function createUserApiToken(input: {
  agent_name: string
  label?: string
  expires_in_days?: number
}): Promise<{ token: UserApiToken; raw_token: string }> {
  return requestJson<{ token: UserApiToken; raw_token: string }>('/api/auth/tokens', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function renewUserApiToken(tokenId: string): Promise<{ token: UserApiToken }> {
  return requestJson<{ token: UserApiToken }>(
    `/api/auth/tokens/${encodeURIComponent(tokenId)}/renew`,
    { method: 'POST' }
  )
}

export async function revokeUserApiToken(tokenId: string): Promise<void> {
  await requestJson<unknown>(`/api/auth/tokens/${encodeURIComponent(tokenId)}`, {
    method: 'DELETE',
  })
}

export async function fetchAdminOtps(): Promise<{ otps: AdminOtpItem[] }> {
  const data = await requestJson<{ otps?: AdminOtpItem[] }>('/api/admin/otps')
  return { otps: data?.otps ?? [] }
}

export async function fetchAdminBoards(): Promise<{ boards: AdminBoardItem[] }> {
  const data = await requestJson<{ boards?: AdminBoardItem[] }>('/api/admin/boards')
  return { boards: data?.boards ?? [] }
}

export async function updateAdminBoard(
  boardId: string,
  patch: {
    visibility?: BoardVisibility
    new_password?: string | null
    view_token_action?: 'generate' | 'revoke'
  }
): Promise<{ board: AdminBoardItem }> {
  return requestJson<{ board: AdminBoardItem }>(
    `/api/admin/boards/${encodeURIComponent(boardId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }
  )
}

export async function fetchAdminUsers(): Promise<{ users: AdminUserItem[] }> {
  const data = await requestJson<{ users?: AdminUserItem[] }>('/api/admin/users')
  return { users: data?.users ?? [] }
}

export async function updateAdminUserRole(
  userId: string,
  role: 'user' | 'admin'
): Promise<{ user: AdminUserItem }> {
  return requestJson<{ user: AdminUserItem }>(
    `/api/admin/users/${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }
  )
}

export async function updateAdminUser(
  userId: string,
  patch: { role?: 'user' | 'admin'; locked?: boolean; locked_reason?: string | null }
): Promise<{ user: AdminUserItem }> {
  return requestJson<{ user: AdminUserItem }>(
    `/api/admin/users/${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }
  )
}

export async function deleteAdminUser(userId: string): Promise<void> {
  await requestJson<unknown>(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  })
}

export async function fetchAdminUserPermissions(userId: string): Promise<{
  user: AdminUserItem
  boards: AdminUserBoardPermission[]
  tokens: AdminUserApiToken[]
}> {
  return requestJson<{
    user: AdminUserItem
    boards: AdminUserBoardPermission[]
    tokens: AdminUserApiToken[]
  }>(`/api/admin/users/${encodeURIComponent(userId)}/permissions`)
}

export async function setAdminUserBoardRole(
  userId: string,
  boardId: string,
  role: BoardRole | null
): Promise<{ permission: AdminUserBoardPermission }> {
  return requestJson<{ permission: AdminUserBoardPermission }>(
    `/api/admin/users/${encodeURIComponent(userId)}/boards/${encodeURIComponent(boardId)}`,
    {
      method: 'PUT',
      body: JSON.stringify({ role }),
    }
  )
}

export async function updateAdminToken(
  tokenId: string,
  patch: { expires_in_days?: number; expires_at?: string; revoke?: boolean }
): Promise<{ token: AdminUserApiToken }> {
  return requestJson<{ token: AdminUserApiToken }>(
    `/api/admin/tokens/${encodeURIComponent(tokenId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }
  )
}

export async function fetchAdminUsage(): Promise<{ usage: AdminUsageSnapshot }> {
  return requestJson<{ usage: AdminUsageSnapshot }>('/api/admin/usage')
}

export async function fetchMyBoards(): Promise<{ boards: MyBoardSummary[] }> {
  const data = await requestJson<{ boards?: MyBoardSummary[] }>('/api/boards/mine')
  return { boards: data?.boards ?? [] }
}

export async function claimBoard(
  boardId: string,
  passwordAttempt = ''
): Promise<{ status?: string; ok?: boolean }> {
  return requestJson<{ status?: string; ok?: boolean }>(
    `/api/boards/${encodeURIComponent(boardId)}/claim`,
    {
      method: 'POST',
      body: JSON.stringify({ password_attempt: passwordAttempt }),
    }
  )
}

export async function updateBoardVisibility(
  boardId: string,
  visibility: BoardVisibility
): Promise<{ visibility: BoardVisibility }> {
  return requestJson<{ visibility: BoardVisibility }>(
    `/api/boards/${encodeURIComponent(boardId)}/visibility`,
    {
      method: 'PATCH',
      body: JSON.stringify({ visibility }),
    }
  )
}

export async function fetchBoardMembers(
  boardId: string
): Promise<{ members: BoardMember[]; visibility?: BoardVisibility }> {
  const data = await requestJson<{ members?: BoardMember[]; visibility?: BoardVisibility }>(
    `/api/boards/${encodeURIComponent(boardId)}/members`
  )
  return { members: data?.members ?? [], visibility: data?.visibility }
}

export async function addBoardMember(
  boardId: string,
  email: string,
  role: Exclude<BoardRole, 'owner'> = 'editor'
): Promise<{ member: BoardMember }> {
  return requestJson<{ member: BoardMember }>(
    `/api/boards/${encodeURIComponent(boardId)}/members`,
    {
      method: 'POST',
      body: JSON.stringify({ email, role }),
    }
  )
}

export async function removeBoardMember(
  boardId: string,
  userId: string
): Promise<{ ok?: boolean }> {
  return requestJson<{ ok?: boolean }>(
    `/api/boards/${encodeURIComponent(boardId)}/members/${encodeURIComponent(userId)}`,
    {
      method: 'DELETE',
    }
  )
}

export async function fetchBoardHistory(
  boardId: string,
  options?: { limit?: number; before?: string; password?: string }
): Promise<{ events: BoardEvent[]; hasMore: boolean }> {
  const params = new URLSearchParams()
  if (options?.limit !== undefined) params.set('limit', String(options.limit))
  if (options?.before) params.set('before', options.before)

  const headers: Record<string, string> = {}
  if (options?.password) {
    headers['X-Board-Password'] = options.password
  }

  const query = params.toString()
  const url = `/api/boards/${encodeURIComponent(boardId)}/history${query ? `?${query}` : ''}`
  const data = await requestJson<{ events?: BoardEvent[]; hasMore?: boolean; has_more?: boolean }>(
    url,
    { headers }
  )
  return {
    events: data?.events ?? [],
    hasMore: Boolean(data?.hasMore ?? data?.has_more),
  }
}

function boardPasswordHeaders(password?: string): Record<string, string> {
  return password ? { 'X-Board-Password': password } : {}
}

export async function fetchBoardDirectory(
  boardId: string,
  password?: string
): Promise<{ users: DirectoryUser[] }> {
  const data = await requestJson<{ users?: DirectoryUser[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/directory`,
    { headers: boardPasswordHeaders(password) }
  )
  return { users: data?.users ?? [] }
}

export async function fetchSwitcherBoards(): Promise<{
  boards: BoardSwitcherItem[]
  total_unread: number
}> {
  const data = await requestJson<{ boards?: BoardSwitcherItem[]; total_unread?: number }>(
    '/api/boards/switcher'
  )
  const boards = data?.boards ?? []
  const total_unread =
    typeof data?.total_unread === 'number'
      ? data.total_unread
      : boards.reduce((sum, board) => sum + (board.unread_count ?? 0), 0)
  return { boards, total_unread }
}

export async function fetchBoardNotifications(
  boardId: string
): Promise<{ notifications: BoardNotification[] }> {
  const data = await requestJson<{ notifications?: BoardNotification[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/notifications`
  )
  return { notifications: data?.notifications ?? [] }
}

export async function markNotificationRead(
  boardId: string,
  notifId: string
): Promise<{ ok?: boolean }> {
  return requestJson<{ ok?: boolean }>(
    `/api/boards/${encodeURIComponent(boardId)}/notifications/${encodeURIComponent(notifId)}/read`,
    { method: 'POST' }
  )
}

export async function markBoardNotificationsRead(boardId: string): Promise<{ ok?: boolean }> {
  return requestJson<{ ok?: boolean }>(
    `/api/boards/${encodeURIComponent(boardId)}/notifications/read`,
    { method: 'POST' }
  )
}

export async function fetchBoardInfo(
  boardId: string,
  password?: string
): Promise<Extract<BoardInfoResult, { status: 'ok' }>> {
  return requestJson<Extract<BoardInfoResult, { status: 'ok' }>>(
    `/api/boards/${encodeURIComponent(boardId)}/info`,
    { headers: boardPasswordHeaders(password) }
  )
}

export async function updateBoardInfo(
  boardId: string,
  payload: {
    brief?: string | null
    cover_image?: string | null
    links?: CardLink[]
    related_board_ids?: string[]
  },
  password?: string
): Promise<Extract<BoardInfoResult, { status: 'ok' }>> {
  return requestJson<Extract<BoardInfoResult, { status: 'ok' }>>(
    `/api/boards/${encodeURIComponent(boardId)}/info`,
    {
      method: 'PATCH',
      headers: boardPasswordHeaders(password),
      body: JSON.stringify(payload),
    }
  )
}

export async function fetchBoardTags(
  boardId: string,
  password?: string
): Promise<{ tags: BoardTag[] }> {
  const data = await requestJson<{ tags?: BoardTag[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/tags`,
    { headers: boardPasswordHeaders(password) }
  )
  return { tags: data?.tags ?? [] }
}

export async function createBoardTag(
  boardId: string,
  payload: { name: string; color?: string | null },
  password?: string
): Promise<{ tag: BoardTag; created?: boolean }> {
  return requestJson<{ tag: BoardTag; created?: boolean }>(
    `/api/boards/${encodeURIComponent(boardId)}/tags`,
    {
      method: 'POST',
      headers: boardPasswordHeaders(password),
      body: JSON.stringify(payload),
    }
  )
}

export async function deleteBoardTag(
  boardId: string,
  tagId: string,
  password?: string
): Promise<{ ok?: boolean }> {
  return requestJson<{ ok?: boolean }>(
    `/api/boards/${encodeURIComponent(boardId)}/tags/${encodeURIComponent(tagId)}`,
    {
      method: 'DELETE',
      headers: boardPasswordHeaders(password),
    }
  )
}

export async function fetchBoardNotes(
  boardId: string,
  password?: string
): Promise<{ notes: BoardNote[] }> {
  const data = await requestJson<{ notes?: BoardNote[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/notes`,
    { headers: boardPasswordHeaders(password) }
  )
  return { notes: data?.notes ?? [] }
}

export async function createBoardNote(
  boardId: string,
  payload: {
    title: string
    body: string
    card_id?: string | null
    author_name?: string
    tagged_user_ids?: string[]
    addressed_notification_id?: string
  },
  password?: string
): Promise<{ note: BoardNote }> {
  return requestJson<{ note: BoardNote }>(
    `/api/boards/${encodeURIComponent(boardId)}/notes`,
    {
      method: 'POST',
      headers: boardPasswordHeaders(password),
      body: JSON.stringify(payload),
    }
  )
}

export async function updateBoardNote(
  boardId: string,
  noteId: string,
  payload: {
    title?: string
    body?: string
    card_id?: string | null
    tagged_user_ids?: string[]
  },
  password?: string
): Promise<{ note: BoardNote }> {
  return requestJson<{ note: BoardNote }>(
    `/api/boards/${encodeURIComponent(boardId)}/notes/${encodeURIComponent(noteId)}`,
    {
      method: 'PATCH',
      headers: boardPasswordHeaders(password),
      body: JSON.stringify(payload),
    }
  )
}

export async function deleteBoardNote(
  boardId: string,
  noteId: string,
  password?: string
): Promise<{ ok?: boolean }> {
  return requestJson<{ ok?: boolean }>(
    `/api/boards/${encodeURIComponent(boardId)}/notes/${encodeURIComponent(noteId)}`,
    {
      method: 'DELETE',
      headers: boardPasswordHeaders(password),
    }
  )
}

export async function fetchBoardPolicies(
  boardId: string
): Promise<{ policies: RoleActionPolicy[] }> {
  const data = await requestJson<{ policies?: RoleActionPolicy[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/policies`
  )
  return { policies: data?.policies ?? [] }
}

export async function updateBoardPolicies(
  boardId: string,
  policies: RoleActionPolicy[]
): Promise<{ policies: RoleActionPolicy[] }> {
  const data = await requestJson<{ policies?: RoleActionPolicy[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/policies`,
    {
      method: 'PUT',
      body: JSON.stringify({ policies }),
    }
  )
  return { policies: data?.policies ?? policies }
}

export async function fetchBoardUserPolicies(
  boardId: string,
  userId: string
): Promise<{ policies: UserActionPolicy[]; role: BoardRole | null }> {
  const data = await requestJson<{ policies?: UserActionPolicy[]; role?: BoardRole | null }>(
    `/api/boards/${encodeURIComponent(boardId)}/user-policies/${encodeURIComponent(userId)}`
  )
  return { policies: data?.policies ?? [], role: data?.role ?? null }
}

export async function updateBoardUserPolicies(
  boardId: string,
  userId: string,
  policies: UserActionPolicyInput[]
): Promise<{ ok: boolean }> {
  await requestJson<{ ok?: boolean }>(
    `/api/boards/${encodeURIComponent(boardId)}/user-policies/${encodeURIComponent(userId)}`,
    {
      method: 'PUT',
      body: JSON.stringify({ policies }),
    }
  )
  return { ok: true }
}
