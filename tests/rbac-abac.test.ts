import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BoardRead, EffectiveBoardPermissions, RoleActionPolicy } from '@shared/contracts'
import { createApp } from '@server/app'
import { createNodeSqliteDriver } from '@server/db/adapters/node-sqlite'
import { runSqliteMigration } from '@server/db/migrate'
import type { SqlDriver } from '@server/db/sql-driver'

async function rpc<T = unknown>(
  app: ReturnType<typeof createApp>,
  fn: string,
  args: Record<string, unknown>,
  cookie?: string
): Promise<{ status: number; data: T }> {
  const res = await app.request(`http://localhost/api/rpc/${fn}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(args),
  })
  const body = (await res.json()) as { data?: T }
  return { status: res.status, data: body.data as T }
}

async function setupUser(
  app: ReturnType<typeof createApp>,
  opts: { name: string; email: string; phone: string; password: string }
) {
  const res = await app.request('http://localhost/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  })
  expect(res.status).toBe(201)
  const cookie = res.headers.get('set-cookie')!.split(';')[0]
  const json = (await res.json()) as { user: { id: string; name: string; email: string } }
  return { cookie, user: json.user }
}

describe('RBAC + ABAC Per-Action Permissions Matrix', () => {
  let db: SqlDriver
  let app: ReturnType<typeof createApp>

  beforeEach(async () => {
    db = createNodeSqliteDriver(':memory:')
    await runSqliteMigration(db)
    app = createApp({ getDriver: () => db })
  })

  afterEach(async () => {
    await db.close?.()
  })

  it('enforces owner-only /api/boards/:id/policies, ABAC own_only & assigned_only, and custom viewer permissions', async () => {
    const owner = await setupUser(app, {
      name: 'Owner User',
      email: 'owner@rbac.test',
      phone: '+218918000001',
      password: 'OwnerPassword123!',
    })
    const editor = await setupUser(app, {
      name: 'Editor User',
      email: 'editor@rbac.test',
      phone: '+218918000002',
      password: 'EditorPassword123!',
    })
    const viewer = await setupUser(app, {
      name: 'Viewer User',
      email: 'viewer@rbac.test',
      phone: '+218918000003',
      password: 'ViewerPassword123!',
    })

    const boardId = (
      await rpc<string>(
        app,
        'board_create',
        { name_param: 'ABAC Board', extra_columns: ['To Do', 'Done'], visibility_param: 'private' },
        owner.cookie
      )
    ).data

    for (const [email, role] of [
      [editor.user.email, 'editor'],
      [viewer.user.email, 'viewer'],
    ] as const) {
      const mRes = await app.request(`http://localhost/api/boards/${boardId}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
        body: JSON.stringify({ email, role }),
      })
      expect(mRes.status).toBe(201)
    }

    // Non-owners cannot read or update policies
    expect(
      (
        await app.request(`http://localhost/api/boards/${boardId}/policies`, {
          headers: { Cookie: editor.cookie },
        })
      ).status
    ).toBe(403)
    expect(
      (
        await app.request(`http://localhost/api/boards/${boardId}/policies`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Cookie: editor.cookie },
          body: JSON.stringify({ policies: [] }),
        })
      ).status
    ).toBe(403)

    // Owner fetches default matrix and customizes:
    // 1) editor card:edit -> own_only: true
    // 2) editor card:move -> assigned_only: true
    // 3) viewer note:create -> allowed: true
    const getPolRes = await app.request(`http://localhost/api/boards/${boardId}/policies`, {
      headers: { Cookie: owner.cookie },
    })
    expect(getPolRes.status).toBe(200)
    const { policies } = (await getPolRes.json()) as { policies: RoleActionPolicy[] }

    const updatedPolicies = policies.map((p) => {
      if (p.role === 'editor' && p.action === 'card:edit') {
        return { ...p, allowed: true, own_only: true, assigned_only: false }
      }
      if (p.role === 'editor' && p.action === 'card:move') {
        return { ...p, allowed: true, own_only: false, assigned_only: true }
      }
      if (p.role === 'viewer' && p.action === 'note:create') {
        return { ...p, allowed: true }
      }
      return p
    })

    const putPolRes = await app.request(`http://localhost/api/boards/${boardId}/policies`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ policies: updatedPolicies }),
    })
    expect(putPolRes.status).toBe(200)

    // Verify board_read returns effective permissions for editor
    const editorRead = await rpc<BoardRead>(
      app,
      'board_read',
      { board_id_param: boardId },
      editor.cookie
    )
    expect(editorRead.data.status).toBe('ok')
    if (editorRead.data.status !== 'ok') throw new Error('expected ok')
    const perms = editorRead.data.permissions as EffectiveBoardPermissions
    expect(perms['card:edit'].own_only).toBe(true)
    expect(perms['card:move'].assigned_only).toBe(true)
    expect(perms['board:manage'].allowed).toBe(false)

    const todoCol = editorRead.data.columns.find((c) => c.name === 'To Do')!
    const doneCol = editorRead.data.columns.find((c) => c.name === 'Done')!

    // Owner creates 2 cards:
    // - ownerCard (not assigned to editor)
    // - assignedCard (assigned to editor)
    const ownerCardId = crypto.randomUUID()
    const assignedCardId = crypto.randomUUID()
    await rpc(
      app,
      'board_save_cards',
      {
        board_id_param: boardId,
        cards_param: [
          { id: ownerCardId, column_id: todoCol.id, title: 'Owner Task', position: 0 },
          {
            id: assignedCardId,
            column_id: todoCol.id,
            title: 'Assigned Task',
            position: 1,
            assignees: [{ user_id: editor.user.id, name: editor.user.name }],
          },
        ],
      },
      owner.cookie
    )

    // Editor creates their own card
    const editorCardId = crypto.randomUUID()
    const createOwnRes = await rpc<string>(
      app,
      'board_save_cards',
      {
        board_id_param: boardId,
        cards_param: [{ id: editorCardId, column_id: todoCol.id, title: 'Editor Task', position: 2 }],
      },
      editor.cookie
    )
    expect(createOwnRes.data).toBe('ok')

    // ABAC card:edit own_only: editor CAN edit editorCardId, CANNOT edit ownerCardId
    const editOwnRes = await rpc<string>(
      app,
      'board_save_cards',
      {
        board_id_param: boardId,
        cards_param: [{ id: editorCardId, column_id: todoCol.id, title: 'Editor Task Edited', position: 2 }],
      },
      editor.cookie
    )
    expect(editOwnRes.data).toBe('ok')

    const editOwnerRes = await rpc<string>(
      app,
      'board_save_cards',
      {
        board_id_param: boardId,
        cards_param: [{ id: ownerCardId, column_id: todoCol.id, title: 'Hijacked', position: 0 }],
      },
      editor.cookie
    )
    expect(editOwnerRes.status).toBe(200)
    expect(editOwnerRes.data).toBe('forbidden')

    // ABAC card:move assigned_only: editor CANNOT move ownerCardId, CAN move assignedCardId
    const moveUnassignedRes = await rpc<string>(
      app,
      'board_save_cards',
      {
        board_id_param: boardId,
        cards_param: [{ id: ownerCardId, column_id: doneCol.id, title: 'Owner Task', position: 0 }],
      },
      editor.cookie
    )
    expect(moveUnassignedRes.status).toBe(200)
    expect(moveUnassignedRes.data).toBe('forbidden')

    const moveAssignedRes = await rpc<string>(
      app,
      'board_save_cards',
      {
        board_id_param: boardId,
        cards_param: [
          {
            id: assignedCardId,
            column_id: doneCol.id,
            title: 'Assigned Task',
            position: 0,
            assignees: [{ user_id: editor.user.id, name: editor.user.name }],
          },
        ],
      },
      editor.cookie
    )
    expect(moveAssignedRes.data).toBe('ok')

    // Custom viewer policy: viewer CAN create a note (note:create allowed), CANNOT create a card
    const viewerNoteRes = await app.request(`http://localhost/api/boards/${boardId}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: viewer.cookie },
      body: JSON.stringify({ title: 'Viewer Feedback', body: 'Looks good' }),
    })
    expect(viewerNoteRes.status).toBe(201)

    const viewerCardRes = await rpc<string>(
      app,
      'board_save_cards',
      {
        board_id_param: boardId,
        cards_param: [{ id: crypto.randomUUID(), column_id: todoCol.id, title: 'Nope', position: 5 }],
      },
      viewer.cookie
    )
    expect(viewerCardRes.status).toBe(200)
    expect(viewerCardRes.data).toBe('forbidden')

    // Per-user override: grant viewer card:create specifically, and verify effective permissions
    const putUserPolRes = await app.request(
      `http://localhost/api/boards/${boardId}/user-policies/${viewer.user.id}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
        body: JSON.stringify({
          policies: [
            {
              action: 'card:create',
              allowed: true,
              own_only: false,
              assigned_only: false,
              allowed_columns: [],
            },
          ],
        }),
      }
    )
    expect(putUserPolRes.status).toBe(200)

    const viewerReadAfter = await rpc<BoardRead>(
      app,
      'board_read',
      { board_id_param: boardId },
      viewer.cookie
    )
    expect(viewerReadAfter.data.status).toBe('ok')
    if (viewerReadAfter.data.status !== 'ok') throw new Error('expected ok')
    expect((viewerReadAfter.data.permissions as EffectiveBoardPermissions)['card:create'].allowed).toBe(
      true
    )

    // Reset per-user overrides back to role defaults
    const resetUserPolRes = await app.request(
      `http://localhost/api/boards/${boardId}/user-policies/${viewer.user.id}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
        body: JSON.stringify({ policies: [] }),
      }
    )
    expect(resetUserPolRes.status).toBe(200)

    const viewerReadReset = await rpc<BoardRead>(
      app,
      'board_read',
      { board_id_param: boardId },
      viewer.cookie
    )
    expect(viewerReadReset.data.status).toBe('ok')
    if (viewerReadReset.data.status !== 'ok') throw new Error('expected ok')
    expect((viewerReadReset.data.permissions as EffectiveBoardPermissions)['card:create'].allowed).toBe(
      false
    )
  })
})
