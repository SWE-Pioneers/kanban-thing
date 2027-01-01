import type { AppRuntimeEnv } from '../server/app'
import { createApp } from '../server/app'
import { createD1Driver } from '../server/db/adapters/d1'
import { AuthService, parseSessionCookie } from '../server/services/auth'
import { KanbanService } from '../server/services/kanban'
import { evaluateAndNotifyUsage } from '../server/services/usage'
import type { BoardRoom } from './board-room'

export { BoardRoom } from './board-room'

export interface WorkerEnv extends AppRuntimeEnv {
  DB: D1Database
  ASSETS: Fetcher
  BOARD_ROOM: DurableObjectNamespace<BoardRoom>
  ADMIN_OTP_WEBHOOK_URL?: string
}

const WS_BOARD_PATH_REGEX =
  /^\/api\/boards\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/ws$/i

const workerApp = createApp({
  getDriver: (c) => createD1Driver((c.env as WorkerEnv).DB),
  getEnv: (c) => {
    const env = c.env as WorkerEnv
    return {
      APP_BASE_URL: env.APP_BASE_URL,
      CLI_LATEST_VERSION: env.CLI_LATEST_VERSION,
      CLI_MINIMUM_VERSION: env.CLI_MINIMUM_VERSION,
      CLI_MESSAGE: env.CLI_MESSAGE,
      ADMIN_OTP_WEBHOOK_URL: env.ADMIN_OTP_WEBHOOK_URL,
      USAGE_ALERT_WEBHOOK_URL: env.USAGE_ALERT_WEBHOOK_URL,
      D1_LIMIT_BYTES: env.D1_LIMIT_BYTES,
      MCP_ADMIN_TOKEN: env.MCP_ADMIN_TOKEN,
      VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY,
      VAPID_SUBJECT: env.VAPID_SUBJECT,
      PASSWORD_RESET_EMAIL_ENABLED: env.PASSWORD_RESET_EMAIL_ENABLED,
      RESEND_API_KEY: env.RESEND_API_KEY,
      EMAIL_FROM: env.EMAIL_FROM,
    }
  },
  onBoardMutated: async (ev, c) => {
    const env = c.env as WorkerEnv
    const stub = env.BOARD_ROOM.get(env.BOARD_ROOM.idFromName(ev.boardId))
    await stub.broadcast({
      type: 'board_updated',
      boardId: ev.boardId,
      actorId: ev.actorId,
      reason: ev.reason,
      timestamp: new Date().toISOString(),
    })
  },
})

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    const { pathname } = url

    if (
      request.method === 'GET' &&
      request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
    ) {
      const match = WS_BOARD_PATH_REGEX.exec(pathname)
      if (match) {
        const boardId = match[1]
        const driver = createD1Driver(env.DB)
        const auth = new AuthService(driver)
        const actor = await auth.getSessionUser(parseSessionCookie(request.headers.get('cookie')))
        const password = url.searchParams.get('password') ?? ''
        const kanban = new KanbanService(driver)
        const allowed = await kanban.canReadBoardForRealtime(boardId, actor, password)
        if (!allowed) {
          return new Response('Forbidden', { status: 403 })
        }

        const stub = env.BOARD_ROOM.get(env.BOARD_ROOM.idFromName(boardId))
        return stub.fetch(request)
      }
    }

    if (pathname.startsWith('/api/') || pathname === '/mcp') {
      return workerApp.fetch(request, env, ctx)
    }

    return env.ASSETS.fetch(request)
  },
  async scheduled(_controller: ScheduledController, env: WorkerEnv, ctx: ExecutionContext): Promise<void> {
    const driver = createD1Driver(env.DB)
    const rawLimit = Number(env.D1_LIMIT_BYTES)
    const dbLimitBytes = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : undefined
    const webhookUrl = env.USAGE_ALERT_WEBHOOK_URL || env.ADMIN_OTP_WEBHOOK_URL
    ctx.waitUntil(evaluateAndNotifyUsage(driver, { dbLimitBytes, webhookUrl }))
  },
} satisfies ExportedHandler<WorkerEnv>
