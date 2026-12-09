import type { Bindings } from '../env.js';

/**
 * LiveQuizRoom Durable Object (WebSocket Hibernation + DO SQLite buffering).
 * Milestone 1 initializes the DO SQLite schema and Hibernation lifecycle hooks;
 * Milestone 5 implements the full real-time quiz state machine and D1 flush.
 */
export class LiveQuizRoom {
  private readonly ctx: DurableObjectState;
  private readonly env: Bindings;

  constructor(ctx: DurableObjectState, env: Bindings) {
    this.ctx = ctx;
    this.env = env;

    void this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          quiz_id TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'lobby',
          current_index INTEGER NOT NULL DEFAULT -1,
          phase_deadline_ms INTEGER,
          paused_remaining_ms INTEGER,
          host_user_id TEXT NOT NULL,
          cohost_token_hash TEXT,
          snapshot_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS participants (
          participant_id TEXT PRIMARY KEY,
          display_name TEXT NOT NULL,
          is_banned INTEGER NOT NULL DEFAULT 0,
          score REAL NOT NULL DEFAULT 0,
          correct_count INTEGER NOT NULL DEFAULT 0,
          total_time_ms INTEGER NOT NULL DEFAULT 0,
          joined_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS live_answers (
          participant_id TEXT NOT NULL,
          question_version_id TEXT NOT NULL,
          answer_json TEXT NOT NULL,
          idempotency_key TEXT NOT NULL,
          awarded_marks REAL NOT NULL DEFAULT 0,
          latency_ms INTEGER NOT NULL DEFAULT 0,
          answered_at TEXT NOT NULL,
          PRIMARY KEY (participant_id, question_version_id)
        );
      `);
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.ctx.acceptWebSocket(server);
      server.send(
        JSON.stringify({
          type: 'room_state',
          quizId: url.searchParams.get('quizId') ?? '',
          status: 'lobby',
          currentIndex: -1,
          totalQuestions: 0,
          phaseDeadlineMs: null,
          pausedRemainingMs: null,
          serverNowMs: Date.now(),
          participantCount: this.ctx.getWebSockets().length,
          selfParticipantId: null,
          isHost: false,
        })
      );
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname.endsWith('/status')) {
      return Response.json({
        ok: true,
        connectedSockets: this.ctx.getWebSockets().length,
        environment: this.env.ENVIRONMENT,
      });
    }

    return Response.json(
      {
        error: {
          code: 'NOT_IMPLEMENTED',
          message: 'Live quiz room commands will be enabled in Milestone 5.',
        },
      },
      { status: 501 }
    );
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') {
      return;
    }
    try {
      const parsed = JSON.parse(message) as { type?: string; clientTimeMs?: number };
      if (parsed.type === 'ping') {
        ws.send(
          JSON.stringify({
            type: 'pong',
            clientTimeMs: parsed.clientTimeMs ?? Date.now(),
            serverNowMs: Date.now(),
          })
        );
        return;
      }
    } catch {
      // Malformed message handled below
    }

    ws.send(
      JSON.stringify({
        type: 'error',
        code: 'LIVE_ROOM_STUB',
        message: 'Live quiz session gameplay is scheduled for Milestone 5.',
      })
    );
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    ws.close(code, reason);
  }

  async webSocketError(_ws: WebSocket, _error: unknown): Promise<void> {
    // Hibernation error hook
  }
}
