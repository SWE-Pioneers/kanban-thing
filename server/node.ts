import { createHash } from 'node:crypto'
import fs from 'node:fs'
import type { IncomingMessage } from 'node:http'
import type { Socket } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createApp } from './app'
import { createDriverFromEnv, runMigrations } from './db/migrate'
import { AuthService, parseSessionCookie } from './services/auth'
import { KanbanService } from './services/kanban'

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const WS_BOARD_PATH_REGEX =
  /^\/api\/boards\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/ws$/i

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length
  if (len < 126) {
    const frame = Buffer.allocUnsafe(2 + len)
    frame[0] = 0x80 | opcode
    frame[1] = len
    payload.copy(frame, 2)
    return frame
  }
  if (len < 65536) {
    const frame = Buffer.allocUnsafe(4 + len)
    frame[0] = 0x80 | opcode
    frame[1] = 126
    frame.writeUInt16BE(len, 2)
    payload.copy(frame, 4)
    return frame
  }
  const frame = Buffer.allocUnsafe(10 + len)
  frame[0] = 0x80 | opcode
  frame[1] = 127
  frame.writeBigUInt64BE(BigInt(len), 2)
  payload.copy(frame, 10)
  return frame
}

function encodeWsTextFrame(text: string): Buffer {
  return encodeWsFrame(0x1, Buffer.from(text, 'utf8'))
}

function writeHttpRejection(socket: Socket, statusLine: string): void {
  try {
    socket.write(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\n\r\n`)
  } finally {
    socket.destroy()
  }
}

function attachWsFrameHandlers(socket: Socket): void {
  let buffer = Buffer.alloc(0)
  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk])
    while (buffer.length >= 2) {
      const opcode = buffer[0] & 0x0f
      const masked = (buffer[1] & 0x80) !== 0
      let payloadLen = buffer[1] & 0x7f
      let offset = 2

      if (payloadLen === 126) {
        if (buffer.length < 4) return
        payloadLen = buffer.readUInt16BE(2)
        offset = 4
      } else if (payloadLen === 127) {
        if (buffer.length < 10) return
        const bigLen = buffer.readBigUInt64BE(2)
        if (bigLen > BigInt(65536)) {
          socket.destroy()
          return
        }
        payloadLen = Number(bigLen)
        offset = 10
      }

      const maskLen = masked ? 4 : 0
      if (buffer.length < offset + maskLen + payloadLen) return

      const payload = Buffer.allocUnsafe(payloadLen)
      if (masked) {
        const mask = buffer.subarray(offset, offset + 4)
        const raw = buffer.subarray(offset + 4, offset + 4 + payloadLen)
        for (let i = 0; i < payloadLen; i++) {
          payload[i] = raw[i] ^ mask[i % 4]
        }
      } else {
        buffer.copy(payload, 0, offset, offset + payloadLen)
      }

      buffer = buffer.subarray(offset + maskLen + payloadLen)

      if (opcode === 0x8) {
        try {
          socket.write(encodeWsFrame(0x8, Buffer.alloc(0)))
        } catch {
          // ignore
        }
        socket.end()
        return
      }
      if (opcode === 0x9) {
        try {
          socket.write(encodeWsFrame(0xA, payload))
        } catch {
          // ignore
        }
      } else if (opcode === 0x1 && payload.toString('utf8') === 'ping') {
        try {
          socket.write(encodeWsTextFrame('pong'))
        } catch {
          // ignore
        }
      }
    }
  })
}

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CLIENT_DIST_DIR = path.resolve(__dirname, '../dist/client')
const INDEX_HTML_PATH = path.join(CLIENT_DIST_DIR, 'index.html')

const PORT = Number(process.env.PORT ?? 8787)
const HOST = process.env.HOST ?? '0.0.0.0'
const AUTO_MIGRATE = process.env.AUTO_MIGRATE !== 'false'

async function start(): Promise<void> {
  const driver = createDriverFromEnv(process.env.DATABASE_URL)

  if (AUTO_MIGRATE) {
    const applied = await runMigrations(driver)
    if (applied.length > 0) {
      console.log(
        JSON.stringify({
          event: 'auto_migrate',
          driver: driver.driverName,
          dialect: driver.dialect,
          applied,
        })
      )
    }
  }

  const boardRooms = new Map<string, Set<Socket>>()

  const app = createApp({
    getDriver: () => driver,
    getEnv: () => ({
      APP_BASE_URL: process.env.APP_BASE_URL,
      CLI_LATEST_VERSION: process.env.CLI_LATEST_VERSION,
      CLI_MINIMUM_VERSION: process.env.CLI_MINIMUM_VERSION,
      CLI_MESSAGE: process.env.CLI_MESSAGE,
      ADMIN_OTP_WEBHOOK_URL: process.env.ADMIN_OTP_WEBHOOK_URL,
      MCP_ADMIN_TOKEN: process.env.MCP_ADMIN_TOKEN,
      VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
      VAPID_SUBJECT: process.env.VAPID_SUBJECT,
      PASSWORD_RESET_EMAIL_ENABLED: process.env.PASSWORD_RESET_EMAIL_ENABLED,
      RESEND_API_KEY: process.env.RESEND_API_KEY,
      EMAIL_FROM: process.env.EMAIL_FROM,
    }),
    onBoardMutated: (ev) => {
      const sockets = boardRooms.get(ev.boardId)
      if (!sockets || sockets.size === 0) return

      const frame = encodeWsTextFrame(
        JSON.stringify({
          type: 'board_updated',
          boardId: ev.boardId,
          actorId: ev.actorId,
          reason: ev.reason,
          timestamp: new Date().toISOString(),
        })
      )

      for (const socket of sockets) {
        if (socket.destroyed) {
          sockets.delete(socket)
          continue
        }
        try {
          socket.write(frame)
        } catch {
          sockets.delete(socket)
          socket.destroy()
        }
      }
    },
  })

  // Serve static SPA assets when built dist/client exists
  if (fs.existsSync(CLIENT_DIST_DIR)) {
    // Content-hashed Vite assets get long-lived immutable caching
    app.use('/assets/*', async (c, next) => {
      await next()
      if (c.res.status === 200) {
        c.header('Cache-Control', 'public, max-age=31536000, immutable')
      }
    })

    app.use(
      '*',
      serveStatic({
        root: path.relative(process.cwd(), CLIENT_DIST_DIR) || '.',
      })
    )

    // SPA fallback for client-side routes (never swallow /api/* or /mcp)
    app.get('*', (c) => {
      const reqPath = c.req.path
      if (reqPath.startsWith('/api/') || reqPath === '/mcp') {
        return c.json({ error: 'Not found' }, 404)
      }
      if (!fs.existsSync(INDEX_HTML_PATH)) {
        return c.text('Client build not found. Run `npm run build`.', 404)
      }
      const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8')
      c.header('Cache-Control', 'no-cache')
      return c.html(html)
    })
  }

  const server = serve(
    {
      fetch: app.fetch,
      hostname: HOST,
      port: PORT,
    },
    (info) => {
      console.log(
        JSON.stringify({
          event: 'server_started',
          host: info.address,
          port: info.port,
          driver: driver.driverName,
          dialect: driver.dialect,
        })
      )
    }
  )

  server.on('upgrade', (req: IncomingMessage, socket: Socket) => {
    void (async () => {
      if (
        req.method !== 'GET' ||
        req.headers.upgrade?.toLowerCase() !== 'websocket'
      ) {
        writeHttpRejection(socket, '400 Bad Request')
        return
      }

      const url = new URL(req.url ?? '/', 'http://localhost')
      const match = WS_BOARD_PATH_REGEX.exec(url.pathname)
      if (!match) {
        writeHttpRejection(socket, '404 Not Found')
        return
      }

      const wsKey = req.headers['sec-websocket-key']
      if (typeof wsKey !== 'string' || wsKey.length === 0) {
        writeHttpRejection(socket, '400 Bad Request')
        return
      }

      const boardId = match[1]
      const auth = new AuthService(driver)
      const actor = await auth.getSessionUser(parseSessionCookie(req.headers.cookie))
      const password = url.searchParams.get('password') ?? ''
      const kanban = new KanbanService(driver)
      const allowed = await kanban.canReadBoardForRealtime(boardId, actor, password)
      if (!allowed) {
        writeHttpRejection(socket, '403 Forbidden')
        return
      }

      const accept = createHash('sha1')
        .update(`${wsKey}${WS_GUID}`)
        .digest('base64')

      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Accept: ${accept}`,
          '',
          '',
        ].join('\r\n')
      )

      let room = boardRooms.get(boardId)
      if (!room) {
        room = new Set<Socket>()
        boardRooms.set(boardId, room)
      }
      room.add(socket)

      const cleanup = () => {
        const current = boardRooms.get(boardId)
        if (!current) return
        current.delete(socket)
        if (current.size === 0) {
          boardRooms.delete(boardId)
        }
      }

      socket.on('close', cleanup)
      socket.on('error', cleanup)
      attachWsFrameHandlers(socket)

      socket.write(encodeWsTextFrame(JSON.stringify({ type: 'connected' })))
    })().catch(() => {
      try {
        socket.destroy()
      } catch {
        // ignore
      }
    })
  })

  const shutdown = async (signal: string) => {
    console.log(JSON.stringify({ event: 'server_stopping', signal }))
    for (const sockets of boardRooms.values()) {
      for (const socket of sockets) {
        socket.destroy()
      }
    }
    boardRooms.clear()
    server.close()
    await driver.close?.()
    process.exit(0)
  }

  process.on('SIGINT', () => {
    void shutdown('SIGINT')
  })
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM')
  })
}

start().catch((error: unknown) => {
  console.error('Failed to start KanbanThing server:', error)
  process.exit(1)
})
