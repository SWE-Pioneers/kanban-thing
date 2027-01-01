import {
  BOARD_ACTIONS,
  type BoardAction,
  type BoardRole,
  type EffectiveBoardPermissions,
  type RoleActionPolicy,
  type UserActionPolicy,
} from '../../shared/contracts'

export type PermissionRule = EffectiveBoardPermissions[BoardAction]

const ROLES: readonly Exclude<BoardRole, 'owner'>[] = ['editor', 'viewer']

function buildDefaultMap(
  allowedFn: (action: BoardAction) => boolean,
  ownOnlyFn: (action: BoardAction) => boolean = () => false
): Record<BoardAction, PermissionRule> {
  const map = {} as Record<BoardAction, PermissionRule>
  for (const action of BOARD_ACTIONS) {
    map[action] = {
      allowed: allowedFn(action),
      own_only: ownOnlyFn(action),
      assigned_only: false,
      allowed_columns: [],
    }
  }
  return map
}

export const DEFAULT_ROLE_POLICIES: Record<
  Exclude<BoardRole, 'owner'>,
  Record<BoardAction, PermissionRule>
> = {
  editor: buildDefaultMap(
    (action) => action !== 'board:manage',
    (action) => action === 'note:edit' || action === 'note:delete'
  ),
  viewer: buildDefaultMap((action) => action === 'board:read'),
}

export function mergePolicies(storedRows: RoleActionPolicy[]): RoleActionPolicy[] {
  const storedMap = new Map<string, RoleActionPolicy>()
  for (const row of storedRows) {
    storedMap.set(`${row.role}:${row.action}`, row)
  }

  const result: RoleActionPolicy[] = []
  for (const role of ROLES) {
    for (const action of BOARD_ACTIONS) {
      const stored = storedMap.get(`${role}:${action}`)
      if (stored) {
        result.push({
          role,
          action,
          allowed: stored.allowed,
          own_only: stored.own_only,
          assigned_only: stored.assigned_only,
          allowed_columns: [...stored.allowed_columns],
        })
      } else {
        const def = DEFAULT_ROLE_POLICIES[role][action]
        result.push({
          role,
          action,
          allowed: def.allowed,
          own_only: def.own_only,
          assigned_only: def.assigned_only,
          allowed_columns: [...def.allowed_columns],
        })
      }
    }
  }
  return result
}

export function buildEffectivePermissions(
  role: BoardRole | null,
  storedRows: RoleActionPolicy[],
  isUnownedLinkOrPublic: boolean
): EffectiveBoardPermissions {
  if (role === 'owner' || isUnownedLinkOrPublic) {
    return buildDefaultMap(() => true)
  }

  if (role === 'editor' || role === 'viewer') {
    const merged = mergePolicies(storedRows)
    const perms = {} as EffectiveBoardPermissions
    for (const policy of merged) {
      if (policy.role === role) {
        perms[policy.action] = {
          allowed: policy.allowed,
          own_only: policy.own_only,
          assigned_only: policy.assigned_only,
          allowed_columns: [...policy.allowed_columns],
        }
      }
    }
    return perms
  }

  // role === null on an owned link/public board: all actions except board:manage
  return buildDefaultMap((action) => action !== 'board:manage')
}

export function applyUserPolicyOverrides(
  base: EffectiveBoardPermissions,
  userRows: readonly UserActionPolicy[]
): EffectiveBoardPermissions {
  if (userRows.length === 0) return base
  const next = { ...base }
  for (const row of userRows) {
    next[row.action] = {
      allowed: row.allowed,
      own_only: row.own_only,
      assigned_only: row.assigned_only,
      allowed_columns: [...row.allowed_columns],
    }
  }
  return next
}

export function evaluateAbac(
  perm: PermissionRule,
  attrs: {
    actorId: string | null
    resourceOwnerId?: string | null
    assigneeIds?: string[]
    columnId?: string | null
  }
): boolean {
  if (!perm.allowed) {
    return false
  }
  if (perm.own_only) {
    if (attrs.actorId === null || attrs.resourceOwnerId !== attrs.actorId) {
      return false
    }
  }
  if (perm.assigned_only) {
    if (attrs.actorId === null || !attrs.assigneeIds?.includes(attrs.actorId)) {
      return false
    }
  }
  if (perm.allowed_columns.length > 0) {
    if (!attrs.columnId || !perm.allowed_columns.includes(attrs.columnId)) {
      return false
    }
  }
  return true
}
