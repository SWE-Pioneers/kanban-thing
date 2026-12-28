import { DurableObject } from 'cloudflare:workers'
import type { WorkerEnv } from './index'

export interface BoardUpdatedPayload {
  type: 'board_updated'
  boardId: string
  actorId: string | null
  reason: string
  timestamp: string
}

export class BoardRoom extends DurableObject<WorkerEnv> {
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 })
    }

    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]

    this.ctx.acceptWebSocket(server)
    server.send(JSON.stringify({ type: 'connected' }))

    return new Response(null, {
      status: 101,
      webSocket: client,
    })
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message === 'string' && message === 'ping') {
      ws.send('pong')
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason)
    } catch {
      // already closed
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'WebSocket error')
    } catch {
      // already closed
    }
  }

  async broadcast(payload: BoardUpdatedPayload): Promise<void> {
    const encoded = JSON.stringify(payload)
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(encoded)
      } catch {
        try {
          ws.close(1011, 'Send failed')
        } catch {
          // ignore
        }
      }
    }
  }
}
