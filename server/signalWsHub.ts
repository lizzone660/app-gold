import type { IncomingMessage } from 'node:http';
import type { Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { TIMEFRAME_MAP, type TimeframeKey } from '../src/shared/marketTypes.ts';
import type { BiQuoteService } from './biquoteService.ts';
import { verifyOverlayBearerHeader } from './overlayAuth.ts';

interface ConnectedClient {
  ws: WebSocket;
  timeframe: TimeframeKey;
  seenVoiceIds: Set<string>;
}

/**
 * Authenticated WebSocket hub (`/ws/signals`) attached to port 3000 HTTP server.
 * Delivers real-time XAUUSD overlay snapshots, voice alerts, and 15s heartbeats to native Android clients.
 */
export class SignalWebSocketHub {
  private readonly wss: WebSocketServer;
  private readonly clients = new Set<ConnectedClient>();
  private readonly biquote: BiQuoteService;
  private readonly httpServer: HttpServer;
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor(biquote: BiQuoteService, httpServer: HttpServer) {
    this.biquote = biquote;
    this.httpServer = httpServer;
    this.wss = new WebSocketServer({ noServer: true });
    this.attachUpgradeHandler();
    this.attachBiQuoteListeners();
    this.startHeartbeatLoop();
  }

  private attachUpgradeHandler(): void {
    this.httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (reqUrl.pathname !== '/ws/signals') {
        return; // Allow Vite HMR or other upgrade paths untouched
      }

      const authHeader =
        typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
      const auth = verifyOverlayBearerHeader(authHeader, ['overlay:read', 'mobile-agent:control']);
      if (!auth.valid) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nUnauthorized');
        socket.destroy();
        return;
      }

      const tfParam = (reqUrl.searchParams.get('timeframe') ?? 'M1').toUpperCase() as TimeframeKey;
      const timeframe: TimeframeKey = tfParam in TIMEFRAME_MAP ? tfParam : 'M1';

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.registerClient(ws, timeframe, auth.payload?.scope ?? 'overlay:read');
      });
    });
  }

  private registerClient(ws: WebSocket, initialTimeframe: TimeframeKey, scope: string): void {
    const client: ConnectedClient = {
      ws,
      timeframe: initialTimeframe,
      seenVoiceIds: new Set<string>(),
    };
    this.clients.add(client);

    this.safeSend(ws, {
      type: 'hello',
      serverTime: new Date().toISOString(),
      timeframe: client.timeframe,
      scope,
    });
    this.safeSend(ws, {
      type: 'overlay',
      data: this.biquote.getOverlaySnapshot(client.timeframe),
    });

    ws.on('message', (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString('utf8')) as {
          type?: string;
          timeframe?: string;
          eventId?: string;
        };
        if (msg.type === 'ping') {
          this.safeSend(ws, {
            type: 'pong',
            serverTime: new Date().toISOString(),
          });
        } else if (msg.type === 'subscribe' && msg.timeframe) {
          const upper = msg.timeframe.toUpperCase() as TimeframeKey;
          if (upper in TIMEFRAME_MAP) {
            client.timeframe = upper;
            this.safeSend(ws, {
              type: 'overlay',
              data: this.biquote.getOverlaySnapshot(client.timeframe),
            });
          }
        } else if (msg.type === 'ack' && typeof msg.eventId === 'string') {
          client.seenVoiceIds.add(msg.eventId);
        }
      } catch {
        // Ignore malformed client message
      }
    });

    ws.on('close', () => {
      this.clients.delete(client);
    });
    ws.on('error', () => {
      this.clients.delete(client);
    });
  }

  private attachBiQuoteListeners(): void {
    const broadcastOverlay = () => {
      if (this.clients.size === 0) return;
      for (const client of this.clients) {
        if (client.ws.readyState === WebSocket.OPEN) {
          this.safeSend(client.ws, {
            type: 'overlay',
            data: this.biquote.getOverlaySnapshot(client.timeframe),
          });
        }
      }
    };

    const onVoiceAlert = (payload: { id?: string }) => {
      if (this.clients.size === 0) return;
      for (const client of this.clients) {
        if (client.ws.readyState !== WebSocket.OPEN) continue;
        if (payload?.id && client.seenVoiceIds.has(payload.id)) continue;
        if (payload?.id) {
          client.seenVoiceIds.add(payload.id);
          if (client.seenVoiceIds.size > 150) {
            const first = client.seenVoiceIds.values().next().value;
            if (first) client.seenVoiceIds.delete(first);
          }
        }
        this.safeSend(client.ws, {
          type: 'voiceAlert',
          data: payload,
        });
      }
    };

    const onOverlaySettings = (payload: unknown) => {
      for (const client of this.clients) {
        if (client.ws.readyState === WebSocket.OPEN) {
          this.safeSend(client.ws, {
            type: 'overlaySettings',
            data: payload,
          });
        }
      }
    };

    this.biquote.on('tick', broadcastOverlay);
    this.biquote.on('signal', broadcastOverlay);
    this.biquote.on('health', broadcastOverlay);
    this.biquote.on('mt5', broadcastOverlay);
    this.biquote.on('mobileAgent', broadcastOverlay);
    this.biquote.on('voiceAlert', onVoiceAlert);
    this.biquote.on('overlaySettings', onOverlaySettings);
  }

  private startHeartbeatLoop(): void {
    this.heartbeatTimer = setInterval(() => {
      const health = this.biquote.getHealth();
      for (const client of this.clients) {
        if (client.ws.readyState !== WebSocket.OPEN) {
          this.clients.delete(client);
          continue;
        }
        try {
          client.ws.ping();
          this.safeSend(client.ws, {
            type: 'heartbeat',
            serverTime: new Date().toISOString(),
            healthStatus: health.status,
            quoteAgeMs: health.quoteAgeMs,
          });
        } catch {
          this.clients.delete(client);
        }
      }
    }, 15_000);
  }

  private safeSend(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  getConnectedCount(): number {
    return this.clients.size;
  }

  close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of this.clients) {
      try {
        client.ws.close(1001, 'Server shutting down');
      } catch {
        // Ignore
      }
    }
    this.clients.clear();
    this.wss.close();
  }
}
