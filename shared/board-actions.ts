export const BOARD_ACTIONS = [
  'board:read',
  'board:manage',
  'board:brief_edit',
  'column:create',
  'column:edit',
  'column:delete',
  'card:create',
  'card:edit',
  'card:move',
  'card:delete',
  'note:create',
  'note:edit',
  'note:delete',
  'share:manage',
] as const

export type BoardAction = (typeof BOARD_ACTIONS)[number]
