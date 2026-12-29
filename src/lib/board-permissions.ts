import type {
  BoardAction,
  BoardNote,
  BoardRole,
  Card,
  EffectiveBoardPermissions,
} from '@/types'

function matchesAbac(
  rule: { allowed: boolean; own_only: boolean; assigned_only: boolean },
  isOwner: boolean,
  isAssigned: boolean
): boolean {
  if (!rule.allowed) return false
  if (rule.own_only && rule.assigned_only) return isOwner || isAssigned
  if (rule.own_only) return isOwner
  if (rule.assigned_only) return isAssigned
  return true
}

export interface BoardPermissionHelpers {
  canManageBoard: boolean
  canEditBrief: boolean
  canCreateColumns: boolean
  canEditColumns: boolean
  canDeleteColumns: boolean
  canCreateCards: boolean
  canManageShare: boolean
  canCreateNotes: boolean
  canEditCard: (card: Card) => boolean
  canMoveCard: (card: Card) => boolean
  canDeleteCard: (card: Card) => boolean
  canEditNote: (note: BoardNote) => boolean
  canDeleteNote: (note: BoardNote) => boolean
  canAction: (action: BoardAction) => boolean
}

export function createBoardPermissionHelpers(
  permissions: EffectiveBoardPermissions | undefined,
  role: BoardRole | null,
  userId: string | null,
  ownerId: string | null = null
): BoardPermissionHelpers {
  const defaultCanEdit = role !== 'viewer'
  const isBoardOwner = role === 'owner' || ownerId === null

  const canAction = (action: BoardAction): boolean => {
    if (!permissions) {
      if (action === 'board:manage') return isBoardOwner && defaultCanEdit
      return defaultCanEdit
    }
    return Boolean(permissions[action]?.allowed)
  }

  const checkCardAction = (action: 'card:edit' | 'card:move' | 'card:delete', card: Card) => {
    if (!permissions) return defaultCanEdit
    const rule = permissions[action]
    if (!rule) return defaultCanEdit
    const isCardOwner = Boolean(userId && card.created_by_id && card.created_by_id === userId)
    const isAssigned = Boolean(
      userId && card.assignees?.some((assignee) => assignee.user_id === userId)
    )
    return matchesAbac(rule, isCardOwner, isAssigned)
  }

  const checkNoteAction = (action: 'note:edit' | 'note:delete', note: BoardNote) => {
    if (!permissions) {
      if (!defaultCanEdit) return false
      if (isBoardOwner) return true
      return Boolean(userId && note.author_id !== null && note.author_id === userId)
    }
    const rule = permissions[action]
    if (!rule) return defaultCanEdit
    const isNoteOwner = Boolean(userId && note.author_id !== null && note.author_id === userId)
    return matchesAbac(rule, isNoteOwner, false)
  }

  return {
    canManageBoard: canAction('board:manage'),
    canEditBrief: canAction('board:brief_edit'),
    canCreateColumns: canAction('column:create'),
    canEditColumns: canAction('column:edit'),
    canDeleteColumns: canAction('column:delete'),
    canCreateCards: canAction('card:create'),
    canManageShare: canAction('share:manage'),
    canCreateNotes: canAction('note:create'),
    canEditCard: (card) => checkCardAction('card:edit', card),
    canMoveCard: (card) => checkCardAction('card:move', card),
    canDeleteCard: (card) => checkCardAction('card:delete', card),
    canEditNote: (note) => checkNoteAction('note:edit', note),
    canDeleteNote: (note) => checkNoteAction('note:delete', note),
    canAction,
  }
}
