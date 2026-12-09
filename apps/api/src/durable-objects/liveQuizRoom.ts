import type {
  AnswerKey,
  LeaderboardEntry,
  LiveClientMessage,
  LiveRoomStatus,
  LiveServerMessage,
  QuestionOption,
  QuestionType,
  QuizAccessMode,
  QuizConfig,
  SessionActor,
  ShortAnswerRules,
  SubmittedAnswerValue,
  UserRole,
} from '@quizpilot/shared';
import { liveClientMessageSchema } from '@quizpilot/shared';
import type { Bindings } from '../env.js';
import {
  getSessionSecret,
  randomId,
  sha256Hex,
  verifySignedToken,
} from '../lib/crypto.js';

// ============================================================================
// Types & Snapshots
// ============================================================================

export interface LiveSnapshotQuestion {
  questionVersionId: string;
  orderIndex: number;
  type: QuestionType;
  stemMd: string;
  stimulusMd: string | null;
  mediaAssetKey: string | null;
  cropAssetKey: string | null;
  options: QuestionOption[];
  answerKey: AnswerKey | null;
  shortAnswerRules: ShortAnswerRules | null;
  explanationMd: string | null;
  marks: number;
  negativeMarks: number;
}

export interface LiveRoomSnapshot {
  quizId: string;
  joinCode: string;
  title: string;
  description: string | null;
  accessMode: QuizAccessMode;
  passcodeHash: string | null;
  config: QuizConfig;
  questionDurationSec: number;
  rosterIdentifiers: string[];
  cohostUserIds: string[];
  startedAtIso: string | null;
  endedAtIso: string | null;
  questions: LiveSnapshotQuestion[];
}

export interface InitRoomPayload {
  quizId: string;
  joinCode: string;
  title: string;
  description: string | null;
  hostUserId: string;
  accessMode: QuizAccessMode;
  passcodeHash: string | null;
  config: QuizConfig;
  questionDurationSec: number;
  rosterIdentifiers: string[];
  questions: LiveSnapshotQuestion[];
  cohostTokenHash?: string | null;
}

export interface LiveWsTicketClaims extends Record<string, unknown> {
  kind: 'live_ws_ticket';
  quizId: string;
  joinCode: string;
  participantId: string;
  userId: string | null;
  guestId: string | null;
  displayName: string;
  role: UserRole;
  isGuest: boolean;
  isHost: boolean;
  accessVerified: boolean;
  exp: number;
}

export interface WsAttachment {
  participantId: string;
  userId: string | null;
  guestId: string | null;
  displayName: string;
  isHost: boolean;
  joined: boolean;
  accessVerified: boolean;
}

interface RoomStateRow extends Record<string, SqlStorageValue> {
  id: number;
  quiz_id: string;
  status: string;
  current_index: number;
  phase_deadline_ms: number | null;
  paused_remaining_ms: number | null;
  host_user_id: string;
  cohost_token_hash: string | null;
  snapshot_json: string;
}

interface ParticipantRow extends Record<string, SqlStorageValue> {
  participant_id: string;
  display_name: string;
  is_banned: number;
  score: number;
  correct_count: number;
  total_time_ms: number;
  joined_at: string;
  user_id: string | null;
  guest_id: string | null;
  flushed_attempt_id: string | null;
}

interface LiveAnswerRow extends Record<string, SqlStorageValue> {
  participant_id: string;
  question_version_id: string;
  answer_json: string;
  idempotency_key: string;
  awarded_marks: number;
  latency_ms: number;
  answered_at: string;
  is_correct: number;
}

interface SessionTokenClaims extends Record<string, unknown> {
  kind: 'session';
  sid: string;
  uid: string;
  role: UserRole;
  exp: number;
}

interface GuestTokenClaims extends Record<string, unknown> {
  kind: 'guest';
  guestId: string;
  scopedQuizId: string;
  displayName: string;
  exp: number;
}

interface SessionJoinRow {
  session_id: string;
  expires_at: string;
  revoked_at: string | null;
  user_id: string;
  email: string;
  name: string;
  role: UserRole;
}

// ============================================================================
// Profanity Filter (word-boundary & obfuscation aware without Scunthorpe traps)
// ============================================================================

const PROFANITY_ROOTS = [
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'cunt',
  'dickhead',
  'motherfucker',
  'nigger',
  'nigga',
  'faggot',
  'slut',
  'whore',
  'retard',
  'kike',
  'spic',
  'chink',
  'cocksucker',
  'pussy',
  'wanker',
  'twat',
  'jackass',
  'bullshit',
  'dumbass',
];

function normalizeLeetToken(token: string): string {
  return token
    .replace(/@/g, 'a')
    .replace(/4/g, 'a')
    .replace(/3/g, 'e')
    .replace(/1/g, 'i')
    .replace(/!/g, 'i')
    .replace(/0/g, 'o')
    .replace(/\$/g, 's')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/[^a-z]/g, '');
}

export function containsProfanity(rawDisplayName: string): boolean {
  const lowered = rawDisplayName.toLowerCase().trim();
  if (!lowered) return false;

  // Tokenize by whitespace/punctuation boundaries first to avoid blocking names like "Cassandra" or "Assessment".
  const tokens = lowered.split(/[\s_\-.,;:!?/\\|()[\]{}]+/).filter(Boolean);
  for (const rawToken of tokens) {
    const cleaned = normalizeLeetToken(rawToken);
    if (!cleaned) continue;
    for (const bad of PROFANITY_ROOTS) {
      if (cleaned === bad || cleaned.startsWith(`${bad}s`) || cleaned.startsWith(`${bad}er`) || cleaned.startsWith(`${bad}ing`)) {
        return true;
      }
    }
  }

  // Also detect spaced-out obfuscations like "f u c k" or "f*u*c*k" when collapsed across short 1-2 char runs.
  if (tokens.length >= 3 && tokens.every((t) => t.length <= 2)) {
    const collapsed = normalizeLeetToken(tokens.join(''));
    for (const bad of PROFANITY_ROOTS) {
      if (collapsed.includes(bad)) {
        return true;
      }
    }
  }

  // Catch asterisk-masked strong profanities like f*ck, fu*k, sh*t, b*tch.
  if (
    /\bf[\W_]*[u*][\W_]*[c*]?[\W_]*k\b|\bs[\W_]*h[\W_]*[i1!*][\W_]*t\b|\bb[\W_]*[i1!*][\W_]*t[\W_]*c[\W_]*h\b/i.test(
      lowered
    )
  ) {
    return true;
  }

  return false;
}

// ============================================================================
// Self-Contained Deterministic Scoring (shared types only)
// ============================================================================

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function normalizeShortText(text: string, rules: ShortAnswerRules | null): string {
  let out = text;
  const trim = rules ? rules.trimWhitespace : true;
  const collapse = rules ? rules.normalizeWhitespace : true;
  const caseSensitive = rules ? rules.caseSensitive : false;
  if (trim) out = out.trim();
  if (collapse) out = out.replace(/\s+/g, ' ');
  if (!caseSensitive) out = out.toLowerCase();
  return out;
}

export function gradeLiveAnswer(
  question: LiveSnapshotQuestion,
  answer: SubmittedAnswerValue,
  config: QuizConfig
): { isCorrect: boolean; awardedMarks: number } {
  const marks = Number.isFinite(question.marks) ? question.marks : 1;
  const neg = Number.isFinite(question.negativeMarks) ? question.negativeMarks : 0;
  const key = question.answerKey;

  if (!key || answer.type !== question.type || key.type !== question.type) {
    return { isCorrect: false, awardedMarks: 0 };
  }

  switch (key.type) {
    case 'single_mcq': {
      if (answer.type !== 'single_mcq') return { isCorrect: false, awardedMarks: 0 };
      const isCorrect = answer.optionId === key.correctOptionId;
      return {
        isCorrect,
        awardedMarks: isCorrect ? round2(marks) : round2(-neg),
      };
    }

    case 'multi_mcq': {
      if (answer.type !== 'multi_mcq') return { isCorrect: false, awardedMarks: 0 };
      const selected = new Set(answer.optionIds);
      const correct = new Set(key.correctOptionIds);
      if (selected.size === 0) {
        return { isCorrect: false, awardedMarks: 0 };
      }

      let truePositives = 0;
      let falsePositives = 0;
      for (const optId of selected) {
        if (correct.has(optId)) {
          truePositives += 1;
        } else {
          falsePositives += 1;
        }
      }

      if (truePositives === correct.size && falsePositives === 0) {
        return { isCorrect: true, awardedMarks: round2(marks) };
      }

      const mode = config.partialCreditEnabled
        ? (key.partialCreditMode ?? 'proportional_no_penalty')
        : 'none';

      if (mode === 'none') {
        return { isCorrect: false, awardedMarks: round2(-neg) };
      }

      if (mode === 'proportional_no_penalty') {
        if (falsePositives > 0) {
          return { isCorrect: false, awardedMarks: 0 };
        }
        return {
          isCorrect: false,
          awardedMarks: round2((truePositives / Math.max(1, correct.size)) * marks),
        };
      }

      // proportional_with_penalty
      const ratio = (truePositives - falsePositives) / Math.max(1, correct.size);
      if (ratio <= 0) {
        return { isCorrect: false, awardedMarks: round2(-neg) };
      }
      return {
        isCorrect: false,
        awardedMarks: round2(ratio * marks),
      };
    }

    case 'true_false': {
      if (answer.type !== 'true_false') return { isCorrect: false, awardedMarks: 0 };
      const isCorrect = answer.value === key.correctBoolean;
      return {
        isCorrect,
        awardedMarks: isCorrect ? round2(marks) : round2(-neg),
      };
    }

    case 'short_answer': {
      if (answer.type !== 'short_answer') return { isCorrect: false, awardedMarks: 0 };
      const rules = question.shortAnswerRules;
      const acceptedList =
        rules && rules.acceptedAnswers.length > 0
          ? rules.acceptedAnswers
          : key.acceptedAnswers;
      const normSubmitted = normalizeShortText(answer.text, rules);
      if (!normSubmitted) {
        return { isCorrect: false, awardedMarks: 0 };
      }

      let isCorrect = acceptedList.some(
        (accepted) => normalizeShortText(accepted, rules) === normSubmitted
      );

      if (!isCorrect && rules?.numericTolerance != null && Number.isFinite(rules.numericTolerance)) {
        const subNum = Number(normSubmitted);
        if (Number.isFinite(subNum)) {
          isCorrect = acceptedList.some((accepted) => {
            const accNum = Number(normalizeShortText(accepted, rules));
            return (
              Number.isFinite(accNum) &&
              Math.abs(subNum - accNum) <= (rules.numericTolerance ?? 0)
            );
          });
        }
      }

      return {
        isCorrect,
        awardedMarks: isCorrect ? round2(marks) : round2(-neg),
      };
    }

    case 'numeric': {
      if (answer.type !== 'numeric' || !Number.isFinite(answer.value)) {
        return { isCorrect: false, awardedMarks: 0 };
      }
      if (
        key.unit &&
        answer.unit &&
        answer.unit.trim().toLowerCase() !== key.unit.trim().toLowerCase()
      ) {
        return { isCorrect: false, awardedMarks: round2(-neg) };
      }
      const tolerance = Math.max(0, key.tolerance ?? 0);
      const isCorrect = Math.abs(answer.value - key.targetValue) <= tolerance;
      return {
        isCorrect,
        awardedMarks: isCorrect ? round2(marks) : round2(-neg),
      };
    }
  }
}

// ============================================================================
// Cookie & Actor Helpers
// ============================================================================

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

export async function resolveActorFromRequest(
  env: Bindings,
  request: Request
): Promise<SessionActor | null> {
  let secret: string;
  try {
    secret = getSessionSecret(env);
  } catch {
    return null;
  }

  const candidates: string[] = [];
  const authHeader = request.headers.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) candidates.push(bearer);
  }

  const cookies = parseCookies(request.headers.get('cookie'));
  if (cookies.qp_session) candidates.push(cookies.qp_session);
  if (cookies.qp_guest) candidates.push(cookies.qp_guest);

  for (const token of candidates) {
    const claims = await verifySignedToken<SessionTokenClaims | GuestTokenClaims>(
      secret,
      token
    );
    if (!claims) continue;

    if (claims.kind === 'guest') {
      if (!claims.guestId || !claims.scopedQuizId || !claims.displayName) {
        continue;
      }
      return {
        userId: null,
        guestId: claims.guestId,
        email: null,
        name: claims.displayName,
        role: 'participant',
        isGuest: true,
        scopedQuizId: claims.scopedQuizId,
      };
    }

    if (claims.kind === 'session') {
      const tokenHash = await sha256Hex(token);
      const row = await env.DB.prepare(
        `SELECT s.id AS session_id, s.expires_at, s.revoked_at,
                u.id AS user_id, u.email, u.name, u.role
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.id = ?1 AND s.token_hash = ?2`
      )
        .bind(claims.sid, tokenHash)
        .first<SessionJoinRow>();

      if (!row || row.revoked_at !== null) {
        continue;
      }
      if (row.expires_at <= new Date().toISOString()) {
        continue;
      }

      return {
        userId: row.user_id,
        guestId: null,
        email: row.email,
        name: row.name,
        role: row.role,
        isGuest: false,
        scopedQuizId: null,
      };
    }
  }

  return null;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function createWebSocketUpgradeResponse(client: WebSocket): Response {
  try {
    return new Response(null, { status: 101, webSocket: client });
  } catch {
    // Node.js undici Response disallows status 101 in unit tests; shim properties cleanly.
    const res = new Response(null, { status: 200 });
    Object.defineProperty(res, 'status', { value: 101 });
    Object.defineProperty(res, 'webSocket', { value: client });
    return res;
  }
}

function toPublicQuestion(q: LiveSnapshotQuestion) {
  return {
    questionVersionId: q.questionVersionId,
    orderIndex: q.orderIndex,
    type: q.type,
    stemMd: q.stemMd,
    stimulusMd: q.stimulusMd,
    mediaAssetKey: q.mediaAssetKey,
    cropAssetKey: q.cropAssetKey,
    options: q.options,
    marks: q.marks,
    negativeMarks: q.negativeMarks,
  };
}

// ============================================================================
// LiveQuizRoom Durable Object (WebSocket Hibernation + DO SQLite Buffering)
// ============================================================================

export class LiveQuizRoom implements DurableObject {
  private readonly ctx: DurableObjectState;
  private readonly env: Bindings;
  private readonly ready: Promise<void>;
  private lastHostLeaderboardBroadcastMs = 0;

  constructor(ctx: DurableObjectState, env: Bindings) {
    this.ctx = ctx;
    this.env = env;

    this.ready = this.ctx.blockConcurrencyWhile(async () => {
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
          joined_at TEXT NOT NULL,
          user_id TEXT,
          guest_id TEXT,
          flushed_attempt_id TEXT
        );

        CREATE TABLE IF NOT EXISTS live_answers (
          participant_id TEXT NOT NULL,
          question_version_id TEXT NOT NULL,
          answer_json TEXT NOT NULL,
          idempotency_key TEXT NOT NULL,
          awarded_marks REAL NOT NULL DEFAULT 0,
          latency_ms INTEGER NOT NULL DEFAULT 0,
          answered_at TEXT NOT NULL,
          is_correct INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (participant_id, question_version_id)
        );
      `);

      this.ensureSchemaMigrations();
    });
  }

  private ensureSchemaMigrations(): void {
    const participantCols = new Set(
      this.ctx.storage.sql
        .exec<{ name: string }>('PRAGMA table_info(participants)')
        .toArray()
        .map((c) => c.name)
    );
    if (!participantCols.has('user_id')) {
      this.ctx.storage.sql.exec('ALTER TABLE participants ADD COLUMN user_id TEXT');
    }
    if (!participantCols.has('guest_id')) {
      this.ctx.storage.sql.exec('ALTER TABLE participants ADD COLUMN guest_id TEXT');
    }
    if (!participantCols.has('flushed_attempt_id')) {
      this.ctx.storage.sql.exec('ALTER TABLE participants ADD COLUMN flushed_attempt_id TEXT');
    }

    const answerCols = new Set(
      this.ctx.storage.sql
        .exec<{ name: string }>('PRAGMA table_info(live_answers)')
        .toArray()
        .map((c) => c.name)
    );
    if (!answerCols.has('is_correct')) {
      this.ctx.storage.sql.exec(
        'ALTER TABLE live_answers ADD COLUMN is_correct INTEGER NOT NULL DEFAULT 0'
      );
    }
  }

  // --------------------------------------------------------------------------
  // SQLite State Helpers (Zero in-memory room state — safe across hibernation)
  // --------------------------------------------------------------------------

  private getRoomRow(): RoomStateRow | null {
    const rows = this.ctx.storage.sql
      .exec<RoomStateRow>('SELECT * FROM room_state WHERE id = 1')
      .toArray();
    return rows[0] ?? null;
  }

  private getSnapshot(row: RoomStateRow): LiveRoomSnapshot {
    return JSON.parse(row.snapshot_json) as LiveRoomSnapshot;
  }

  private saveSnapshot(snapshot: LiveRoomSnapshot): void {
    this.ctx.storage.sql.exec(
      'UPDATE room_state SET snapshot_json = ?1 WHERE id = 1',
      JSON.stringify(snapshot)
    );
  }

  private getParticipant(participantId: string): ParticipantRow | null {
    const rows = this.ctx.storage.sql
      .exec<ParticipantRow>(
        'SELECT * FROM participants WHERE participant_id = ?1',
        participantId
      )
      .toArray();
    return rows[0] ?? null;
  }

  private getNonBannedParticipants(): ParticipantRow[] {
    return this.ctx.storage.sql
      .exec<ParticipantRow>(
        'SELECT * FROM participants WHERE is_banned = 0 ORDER BY joined_at ASC'
      )
      .toArray();
  }

  private getConnectedParticipantIds(): Set<string> {
    const connected = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as WsAttachment | null;
      if (att && !att.isHost && att.joined) {
        connected.add(att.participantId);
      }
    }
    return connected;
  }

  private buildRankedLeaderboard(): {
    top20: LeaderboardEntry[];
    byParticipant: Map<string, { rank: number; score: number }>;
  } {
    const rows = this.ctx.storage.sql
      .exec<ParticipantRow>(
        `SELECT * FROM participants
         WHERE is_banned = 0
         ORDER BY score DESC, correct_count DESC, total_time_ms ASC, joined_at ASC`
      )
      .toArray();

    const byParticipant = new Map<string, { rank: number; score: number }>();
    const top20: LeaderboardEntry[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      const rank = i + 1;
      byParticipant.set(row.participant_id, { rank, score: row.score });
      if (i < 20) {
        top20.push({
          rank,
          participantId: row.participant_id,
          displayName: row.display_name,
          score: row.score,
          correctCount: row.correct_count,
          totalTimeMs: row.total_time_ms,
        });
      }
    }

    return { top20, byParticipant };
  }

  private safeSend(ws: WebSocket, message: LiveServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Socket already closing/closed
    }
  }

  private safeClose(ws: WebSocket, code = 1000, reason = ''): void {
    const safeCode = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
    try {
      ws.close(safeCode, reason);
    } catch {
      // Ignore already closed socket
    }
  }

  private buildRoomStateMessage(
    room: RoomStateRow,
    snapshot: LiveRoomSnapshot,
    att: WsAttachment,
    participantCount: number
  ): LiveServerMessage {
    return {
      type: 'room_state',
      quizId: room.quiz_id,
      status: room.status as LiveRoomStatus,
      currentIndex: room.current_index,
      totalQuestions: snapshot.questions.length,
      phaseDeadlineMs: room.phase_deadline_ms,
      pausedRemainingMs: room.paused_remaining_ms,
      serverNowMs: Date.now(),
      participantCount,
      selfParticipantId: att.isHost ? null : att.participantId,
      isHost: att.isHost,
    };
  }

  private broadcastLobbyUpdate(): void {
    const participants = this.getNonBannedParticipants();
    const connectedIds = this.getConnectedParticipantIds();
    const payload: LiveServerMessage = {
      type: 'lobby_update',
      participants: participants.map((p) => ({
        participantId: p.participant_id,
        displayName: p.display_name,
        isConnected: connectedIds.has(p.participant_id),
      })),
      participantCount: participants.length,
    };
    const encoded = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as WsAttachment | null;
      if (!att || (!att.isHost && !att.joined)) continue;
      try {
        ws.send(encoded);
      } catch {
        // Ignore dead socket
      }
    }
  }

  private computeOptionCounts(question: LiveSnapshotQuestion): Record<string, number> {
    const counts: Record<string, number> = {};
    if (question.type === 'single_mcq' || question.type === 'multi_mcq') {
      for (const opt of question.options) {
        counts[opt.id] = 0;
      }
    } else if (question.type === 'true_false') {
      counts.true = 0;
      counts.false = 0;
    }

    const answers = this.ctx.storage.sql
      .exec<{ answer_json: string }>(
        'SELECT answer_json FROM live_answers WHERE question_version_id = ?1',
        question.questionVersionId
      )
      .toArray();

    for (const row of answers) {
      let parsed: SubmittedAnswerValue;
      try {
        parsed = JSON.parse(row.answer_json) as SubmittedAnswerValue;
      } catch {
        continue;
      }
      if (parsed.type === 'single_mcq') {
        counts[parsed.optionId] = (counts[parsed.optionId] ?? 0) + 1;
      } else if (parsed.type === 'multi_mcq') {
        for (const optId of new Set(parsed.optionIds)) {
          counts[optId] = (counts[optId] ?? 0) + 1;
        }
      } else if (parsed.type === 'true_false') {
        const key = parsed.value ? 'true' : 'false';
        counts[key] = (counts[key] ?? 0) + 1;
      } else if (parsed.type === 'short_answer') {
        const label = parsed.text.trim() || '(blank)';
        counts[label] = (counts[label] ?? 0) + 1;
      } else if (parsed.type === 'numeric') {
        const label = String(parsed.value);
        counts[label] = (counts[label] ?? 0) + 1;
      }
    }

    return counts;
  }

  private sendCatchUp(ws: WebSocket, room: RoomStateRow, snapshot: LiveRoomSnapshot, att: WsAttachment): void {
    const participants = this.getNonBannedParticipants();
    this.safeSend(ws, this.buildRoomStateMessage(room, snapshot, att, participants.length));

    const status = room.status as LiveRoomStatus;
    if (status === 'lobby') {
      const connectedIds = this.getConnectedParticipantIds();
      this.safeSend(ws, {
        type: 'lobby_update',
        participants: participants.map((p) => ({
          participantId: p.participant_id,
          displayName: p.display_name,
          isConnected: connectedIds.has(p.participant_id),
        })),
        participantCount: participants.length,
      });
      return;
    }

    const currentQuestion = snapshot.questions[room.current_index];
    if (status === 'question_active' && currentQuestion) {
      this.safeSend(ws, {
        type: 'question_push',
        currentIndex: room.current_index,
        totalQuestions: snapshot.questions.length,
        question: toPublicQuestion(currentQuestion),
        phaseDeadlineMs: room.phase_deadline_ms ?? Date.now(),
        serverNowMs: Date.now(),
      });
      return;
    }

    if (status === 'paused' && currentQuestion) {
      this.safeSend(ws, {
        type: 'question_push',
        currentIndex: room.current_index,
        totalQuestions: snapshot.questions.length,
        question: toPublicQuestion(currentQuestion),
        phaseDeadlineMs: Date.now() + (room.paused_remaining_ms ?? 0),
        serverNowMs: Date.now(),
      });
      this.safeSend(ws, {
        type: 'paused',
        pausedRemainingMs: room.paused_remaining_ms ?? 0,
        serverNowMs: Date.now(),
      });
      return;
    }

    if (status === 'question_review' && currentQuestion) {
      this.safeSend(ws, {
        type: 'question_push',
        currentIndex: room.current_index,
        totalQuestions: snapshot.questions.length,
        question: toPublicQuestion(currentQuestion),
        phaseDeadlineMs: Date.now(),
        serverNowMs: Date.now(),
      });
      const { top20, byParticipant } = this.buildRankedLeaderboard();
      const self = att.isHost ? undefined : byParticipant.get(att.participantId);
      this.safeSend(ws, {
        type: 'question_review',
        questionVersionId: currentQuestion.questionVersionId,
        correctAnswer: currentQuestion.answerKey,
        explanationMd: currentQuestion.explanationMd,
        optionCounts: this.computeOptionCounts(currentQuestion),
        leaderboard: top20,
        selfRank: self?.rank ?? null,
        selfScore: self?.score ?? null,
      });
      return;
    }

    if (status === 'ended') {
      const { top20, byParticipant } = this.buildRankedLeaderboard();
      const self = att.isHost ? undefined : byParticipant.get(att.participantId);
      const participantRow = att.isHost ? null : this.getParticipant(att.participantId);
      this.safeSend(ws, {
        type: 'quiz_ended',
        leaderboard: top20,
        selfRank: self?.rank ?? null,
        selfScore: self?.score ?? null,
        flushedAttemptId: participantRow?.flushed_attempt_id ?? null,
      });
    }
  }

  // --------------------------------------------------------------------------
  // HTTP & WebSocket Upgrade Entrypoint
  // --------------------------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    await this.ready;
    const url = new URL(request.url);

    if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      return this.handleWebSocketUpgrade(request, url);
    }

    if (request.method === 'POST' && url.pathname === '/init') {
      return this.handleHttpInit(request);
    }

    if (request.method === 'GET' && url.pathname === '/status') {
      return this.handleHttpStatus();
    }

    if (request.method === 'POST' && url.pathname === '/rotate-cohost') {
      return this.handleHttpRotateCohost(request);
    }

    if (request.method === 'POST' && url.pathname === '/verify-cohost') {
      return this.handleHttpVerifyCohost(request);
    }

    if (request.method === 'POST' && url.pathname === '/check-access') {
      return this.handleHttpCheckAccess(request);
    }

    return Response.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: `Unknown LiveQuizRoom endpoint: ${request.method} ${url.pathname}`,
        },
      },
      { status: 404 }
    );
  }

  private async handleHttpInit(request: Request): Promise<Response> {
    let payload: InitRoomPayload;
    try {
      payload = (await request.json()) as InitRoomPayload;
    } catch {
      return Response.json(
        { error: { code: 'INVALID_JSON', message: 'Init payload must be JSON.' } },
        { status: 400 }
      );
    }

    if (!payload.quizId || !payload.hostUserId || !Array.isArray(payload.questions) || payload.questions.length === 0) {
      return Response.json(
        { error: { code: 'INVALID_INIT_PAYLOAD', message: 'Missing quiz metadata or questions.' } },
        { status: 400 }
      );
    }

    const existing = this.getRoomRow();
    if (existing && existing.status !== 'lobby') {
      const existingSnap = this.getSnapshot(existing);
      return Response.json({
        ok: true,
        alreadyInitialized: true,
        quizId: existing.quiz_id,
        status: existing.status,
        currentIndex: existing.current_index,
        totalQuestions: existingSnap.questions.length,
      });
    }

    const questions = payload.questions.map((q, idx) => ({
      ...q,
      orderIndex: idx,
    }));

    const existingCohostUsers = existing ? this.getSnapshot(existing).cohostUserIds : [];
    const snapshot: LiveRoomSnapshot = {
      quizId: payload.quizId,
      joinCode: payload.joinCode.toUpperCase(),
      title: payload.title,
      description: payload.description ?? null,
      accessMode: payload.accessMode,
      passcodeHash: payload.passcodeHash ?? null,
      config: payload.config,
      questionDurationSec: Math.max(5, Math.min(3600, Math.round(payload.questionDurationSec || 30))),
      rosterIdentifiers: payload.rosterIdentifiers.map((id) => id.trim().toLowerCase()),
      cohostUserIds: existingCohostUsers,
      startedAtIso: null,
      endedAtIso: null,
      questions,
    };

    const cohostTokenHash =
      payload.cohostTokenHash !== undefined
        ? payload.cohostTokenHash
        : (existing?.cohost_token_hash ?? null);

    this.ctx.storage.sql.exec(
      `INSERT INTO room_state (
         id, quiz_id, status, current_index, phase_deadline_ms,
         paused_remaining_ms, host_user_id, cohost_token_hash, snapshot_json
       ) VALUES (1, ?1, 'lobby', -1, NULL, NULL, ?2, ?3, ?4)
       ON CONFLICT(id) DO UPDATE SET
         quiz_id = excluded.quiz_id,
         host_user_id = excluded.host_user_id,
         cohost_token_hash = COALESCE(excluded.cohost_token_hash, room_state.cohost_token_hash),
         snapshot_json = excluded.snapshot_json`,
      payload.quizId,
      payload.hostUserId,
      cohostTokenHash,
      JSON.stringify(snapshot)
    );

    return Response.json({
      ok: true,
      alreadyInitialized: Boolean(existing),
      quizId: payload.quizId,
      status: 'lobby',
      currentIndex: -1,
      totalQuestions: questions.length,
    });
  }

  private handleHttpStatus(): Response {
    const room = this.getRoomRow();
    if (!room) {
      return Response.json({
        initialized: false,
        connectedSockets: this.ctx.getWebSockets().length,
      });
    }
    const snapshot = this.getSnapshot(room);
    const participants = this.getNonBannedParticipants();
    return Response.json({
      initialized: true,
      quizId: room.quiz_id,
      joinCode: snapshot.joinCode,
      status: room.status,
      currentIndex: room.current_index,
      totalQuestions: snapshot.questions.length,
      phaseDeadlineMs: room.phase_deadline_ms,
      pausedRemainingMs: room.paused_remaining_ms,
      participantCount: participants.length,
      connectedSockets: this.ctx.getWebSockets().length,
      lateJoinAllowed: snapshot.config.lateJoinAllowed,
      profanityFilterEnabled: snapshot.config.profanityFilterEnabled,
    });
  }

  private async handleHttpRotateCohost(request: Request): Promise<Response> {
    const room = this.getRoomRow();
    if (!room) {
      return Response.json(
        { error: { code: 'ROOM_NOT_INITIALIZED', message: 'Live room is not initialized.' } },
        { status: 409 }
      );
    }
    const body = (await request.json()) as { tokenHash?: string };
    if (!body.tokenHash) {
      return Response.json(
        { error: { code: 'INVALID_REQUEST', message: 'tokenHash is required.' } },
        { status: 400 }
      );
    }
    this.ctx.storage.sql.exec(
      'UPDATE room_state SET cohost_token_hash = ?1 WHERE id = 1',
      body.tokenHash
    );
    return Response.json({ ok: true });
  }

  private async handleHttpVerifyCohost(request: Request): Promise<Response> {
    const room = this.getRoomRow();
    if (!room) {
      return Response.json({ valid: false, reason: 'ROOM_NOT_INITIALIZED' }, { status: 409 });
    }
    const body = (await request.json()) as { tokenHash?: string; userId?: string };
    if (!body.tokenHash || !room.cohost_token_hash) {
      return Response.json({ valid: false });
    }
    const valid = constantTimeEqual(body.tokenHash, room.cohost_token_hash);
    if (valid && body.userId) {
      const snapshot = this.getSnapshot(room);
      if (!snapshot.cohostUserIds.includes(body.userId)) {
        snapshot.cohostUserIds.push(body.userId);
        this.saveSnapshot(snapshot);
      }
    }
    return Response.json({ valid });
  }

  private async handleHttpCheckAccess(request: Request): Promise<Response> {
    const room = this.getRoomRow();
    if (!room) {
      return Response.json(
        { allowed: false, code: 'ROOM_NOT_INITIALIZED', message: 'Live room has not been started by the host yet.' },
        { status: 409 }
      );
    }
    const body = (await request.json()) as {
      participantId?: string;
      userId?: string | null;
      isHost?: boolean;
    };
    const snapshot = this.getSnapshot(room);
    const isCohost = Boolean(body.userId && snapshot.cohostUserIds.includes(body.userId));
    if (body.isHost || isCohost) {
      return Response.json({ allowed: true, isCohost });
    }
    const participantId = body.participantId ?? '';
    const existing = participantId ? this.getParticipant(participantId) : null;
    if (existing?.is_banned === 1) {
      return Response.json(
        { allowed: false, code: 'BANNED', message: 'You have been banned from this live session.' },
        { status: 403 }
      );
    }
    if (room.status === 'ended') {
      if (existing) {
        return Response.json({ allowed: true, isCohost: false });
      }
      return Response.json(
        { allowed: false, code: 'QUIZ_ENDED', message: 'This live quiz has already ended.' },
        { status: 403 }
      );
    }
    if (room.status !== 'lobby' && !existing && !snapshot.config.lateJoinAllowed) {
      return Response.json(
        { allowed: false, code: 'LATE_JOIN_DISABLED', message: 'Late joining is disabled for this session.' },
        { status: 403 }
      );
    }
    return Response.json({ allowed: true, isCohost: false });
  }

  private async handleWebSocketUpgrade(request: Request, url: URL): Promise<Response> {
    const room = this.getRoomRow();
    if (!room) {
      return Response.json(
        {
          error: {
            code: 'ROOM_NOT_INITIALIZED',
            message: 'Host has not initialized this live quiz room yet.',
          },
        },
        { status: 409 }
      );
    }

    const snapshot = this.getSnapshot(room);
    const ticket = url.searchParams.get('ticket');
    const cohostToken = url.searchParams.get('cohostToken');
    const pathMatch = url.pathname.match(/\/ws\/live\/([^/]+)$/i);
    const pathCode = pathMatch?.[1]?.toUpperCase() ?? null;

    let attachment: WsAttachment | null = null;

    if (ticket) {
      let secret: string;
      try {
        secret = getSessionSecret(this.env);
      } catch {
        return Response.json(
          { error: { code: 'SERVER_CONFIG_ERROR', message: 'Missing session secret.' } },
          { status: 500 }
        );
      }
      const claims = await verifySignedToken<LiveWsTicketClaims>(secret, ticket);
      if (
        !claims ||
        claims.kind !== 'live_ws_ticket' ||
        claims.quizId !== room.quiz_id ||
        (pathCode && claims.joinCode.toUpperCase() !== pathCode)
      ) {
        return Response.json(
          { error: { code: 'INVALID_WS_TICKET', message: 'Invalid or expired WebSocket ticket.' } },
          { status: 401 }
        );
      }

      const existing = !claims.isHost ? this.getParticipant(claims.participantId) : null;
      attachment = {
        participantId: claims.participantId,
        userId: claims.userId,
        guestId: claims.guestId,
        displayName: existing?.display_name ?? claims.displayName,
        isHost: claims.isHost,
        joined: claims.isHost || Boolean(existing && existing.is_banned === 0),
        accessVerified: claims.accessVerified,
      };
    } else {
      const actor = await resolveActorFromRequest(this.env, request);
      if (!actor) {
        return Response.json(
          { error: { code: 'UNAUTHORIZED', message: 'Authentication or guest cookie required.' } },
          { status: 401 }
        );
      }
      if (actor.isGuest && actor.scopedQuizId !== room.quiz_id) {
        return Response.json(
          { error: { code: 'FORBIDDEN', message: 'Guest session is scoped to a different quiz.' } },
          { status: 403 }
        );
      }

      let isHost =
        !actor.isGuest &&
        (actor.userId === room.host_user_id ||
          actor.role === 'admin' ||
          (actor.userId !== null && snapshot.cohostUserIds.includes(actor.userId)));

      if (!isHost && cohostToken && !actor.isGuest && actor.userId && room.cohost_token_hash) {
        const providedHash = await sha256Hex(cohostToken);
        if (constantTimeEqual(providedHash, room.cohost_token_hash)) {
          isHost = true;
          if (!snapshot.cohostUserIds.includes(actor.userId)) {
            snapshot.cohostUserIds.push(actor.userId);
            this.saveSnapshot(snapshot);
          }
        }
      }

      const participantId = actor.isGuest ? actor.guestId! : actor.userId!;
      const existing = !isHost ? this.getParticipant(participantId) : null;
      const accessVerified =
        isHost ||
        snapshot.accessMode === 'open_guest' ||
        (actor.isGuest && actor.scopedQuizId === room.quiz_id) ||
        (snapshot.accessMode === 'roster_verified' &&
          Boolean(actor.email && snapshot.rosterIdentifiers.includes(actor.email.toLowerCase())));

      attachment = {
        participantId,
        userId: actor.userId,
        guestId: actor.guestId,
        displayName: existing?.display_name ?? actor.name,
        isHost,
        joined: isHost || Boolean(existing && existing.is_banned === 0),
        accessVerified,
      };
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server, [attachment.isHost ? 'host' : 'participant']);
    server.serializeAttachment(attachment);

    if (!attachment.isHost) {
      const existing = this.getParticipant(attachment.participantId);
      if (existing?.is_banned === 1) {
        this.safeSend(server, {
          type: 'kicked',
          banned: true,
          reason: 'You have been banned from this session.',
        });
        this.safeClose(server, 4003, 'Banned');
        return createWebSocketUpgradeResponse(client);
      }

      if (room.status === 'ended' && !existing) {
        this.safeSend(server, {
          type: 'error',
          code: 'QUIZ_ENDED',
          message: 'This live quiz session has already ended.',
        });
        this.safeClose(server, 4005, 'Quiz ended');
        return createWebSocketUpgradeResponse(client);
      }

      if (room.status !== 'lobby' && !existing && !snapshot.config.lateJoinAllowed) {
        this.safeSend(server, {
          type: 'error',
          code: 'LATE_JOIN_DISABLED',
          message: 'Late joining is disabled because the quiz has already started.',
        });
        this.safeClose(server, 4004, 'Late join disabled');
        return createWebSocketUpgradeResponse(client);
      }
    }

    this.sendCatchUp(server, room, snapshot, attachment);

    if (!attachment.isHost && attachment.joined && room.status === 'lobby') {
      this.broadcastLobbyUpdate();
    }

    return createWebSocketUpgradeResponse(client);
  }

  // --------------------------------------------------------------------------
  // Hibernation WebSocket Handlers
  // --------------------------------------------------------------------------

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.ready;

    if (typeof message !== 'string') {
      this.safeSend(ws, {
        type: 'error',
        code: 'UNSUPPORTED_MESSAGE',
        message: 'Binary WebSocket frames are not supported.',
      });
      return;
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(message);
    } catch {
      this.safeSend(ws, {
        type: 'error',
        code: 'INVALID_JSON',
        message: 'Message must be valid JSON.',
      });
      return;
    }

    const parsed = liveClientMessageSchema.safeParse(rawJson);
    if (!parsed.success) {
      this.safeSend(ws, {
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: parsed.error.issues[0]?.message ?? 'Malformed live message.',
      });
      return;
    }

    const msg: LiveClientMessage = parsed.data;

    if (msg.type === 'ping') {
      this.safeSend(ws, {
        type: 'pong',
        clientTimeMs: msg.clientTimeMs,
        serverNowMs: Date.now(),
      });
      return;
    }

    const room = this.getRoomRow();
    if (!room) {
      this.safeSend(ws, {
        type: 'error',
        code: 'ROOM_NOT_INITIALIZED',
        message: 'Room has not been initialized.',
      });
      return;
    }

    const att = ws.deserializeAttachment() as WsAttachment | null;
    if (!att) {
      this.safeSend(ws, {
        type: 'error',
        code: 'UNAUTHENTICATED_SOCKET',
        message: 'WebSocket session state missing.',
      });
      return;
    }

    const snapshot = this.getSnapshot(room);

    switch (msg.type) {
      case 'join':
        await this.handleJoin(ws, room, snapshot, att, msg.displayName, msg.passcode);
        return;

      case 'submit_answer':
        this.handleSubmitAnswer(ws, room, snapshot, att, msg);
        return;

      case 'host_start':
      case 'host_pause':
      case 'host_resume':
      case 'host_next':
      case 'host_reveal':
      case 'host_end':
      case 'host_kick':
      case 'host_ban':
        if (!att.isHost) {
          this.safeSend(ws, {
            type: 'error',
            code: 'FORBIDDEN',
            message: 'Host permissions are required for this action.',
          });
          return;
        }
        await this.handleHostCommand(ws, room, snapshot, msg);
        return;
    }
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    _wasClean?: boolean
  ): Promise<void> {
    await this.ready;
    const att = ws.deserializeAttachment() as WsAttachment | null;
    this.safeClose(ws, code, reason);

    if (att && !att.isHost && att.joined) {
      const room = this.getRoomRow();
      if (room && room.status === 'lobby') {
        this.broadcastLobbyUpdate();
      }
    }
  }

  async webSocketError(_ws: WebSocket, _error: unknown): Promise<void> {
    // Hibernation error hook — no-op
  }

  // --------------------------------------------------------------------------
  // State Machine Operations
  // --------------------------------------------------------------------------

  private async handleJoin(
    ws: WebSocket,
    room: RoomStateRow,
    snapshot: LiveRoomSnapshot,
    att: WsAttachment,
    rawDisplayName: string,
    passcode?: string
  ): Promise<void> {
    if (att.isHost) {
      this.sendCatchUp(ws, room, snapshot, att);
      return;
    }

    const existing = this.getParticipant(att.participantId);
    if (existing?.is_banned === 1) {
      this.safeSend(ws, {
        type: 'kicked',
        banned: true,
        reason: 'You have been banned from this session.',
      });
      this.safeClose(ws, 4003, 'Banned');
      return;
    }

    if (room.status === 'ended' && !existing) {
      this.safeSend(ws, {
        type: 'error',
        code: 'QUIZ_ENDED',
        message: 'This live quiz has already ended.',
      });
      return;
    }

    if (room.status !== 'lobby' && !existing && !snapshot.config.lateJoinAllowed) {
      this.safeSend(ws, {
        type: 'error',
        code: 'LATE_JOIN_DISABLED',
        message: 'Late joining is disabled for this session.',
      });
      this.safeClose(ws, 4004, 'Late join disabled');
      return;
    }

    if (!att.accessVerified && snapshot.accessMode === 'passcode') {
      if (!passcode || !snapshot.passcodeHash) {
        this.safeSend(ws, {
          type: 'error',
          code: 'PASSCODE_REQUIRED',
          message: 'Passcode is required to join this live quiz.',
        });
        return;
      }
      const providedHash = await sha256Hex(passcode);
      if (!constantTimeEqual(providedHash, snapshot.passcodeHash)) {
        this.safeSend(ws, {
          type: 'error',
          code: 'INVALID_PASSCODE',
          message: 'Incorrect quiz passcode.',
        });
        return;
      }
    }

    if (!att.accessVerified && snapshot.accessMode === 'roster_verified') {
      this.safeSend(ws, {
        type: 'error',
        code: 'NOT_ON_ROSTER',
        message: 'Your account is not verified on this quiz roster.',
      });
      return;
    }

    const displayName = rawDisplayName.trim().replace(/\s+/g, ' ').slice(0, 48);
    if (!displayName) {
      this.safeSend(ws, {
        type: 'error',
        code: 'INVALID_DISPLAY_NAME',
        message: 'Display name is required.',
      });
      return;
    }

    if (snapshot.config.profanityFilterEnabled && containsProfanity(displayName)) {
      this.safeSend(ws, {
        type: 'error',
        code: 'PROFANITY_DETECTED',
        message: 'Display name contains inappropriate language. Please choose another name.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    this.ctx.storage.sql.exec(
      `INSERT INTO participants (
         participant_id, display_name, is_banned, score, correct_count,
         total_time_ms, joined_at, user_id, guest_id, flushed_attempt_id
       ) VALUES (?1, ?2, 0, 0, 0, 0, ?3, ?4, ?5, NULL)
       ON CONFLICT(participant_id) DO UPDATE SET
         display_name = excluded.display_name`,
      att.participantId,
      displayName,
      nowIso,
      att.userId,
      att.guestId
    );

    const updatedAtt: WsAttachment = {
      ...att,
      displayName,
      joined: true,
      accessVerified: true,
    };
    ws.serializeAttachment(updatedAtt);

    if (room.status === 'lobby') {
      this.broadcastLobbyUpdate();
      this.safeSend(
        ws,
        this.buildRoomStateMessage(room, snapshot, updatedAtt, this.getNonBannedParticipants().length)
      );
    } else {
      this.sendCatchUp(ws, room, snapshot, updatedAtt);
    }
  }

  private handleSubmitAnswer(
    ws: WebSocket,
    room: RoomStateRow,
    snapshot: LiveRoomSnapshot,
    att: WsAttachment,
    msg: Extract<LiveClientMessage, { type: 'submit_answer' }>
  ): void {
    const now = Date.now();

    if (att.isHost) {
      this.safeSend(ws, {
        type: 'answer_ack',
        questionVersionId: msg.questionVersionId,
        idempotencyKey: msg.idempotencyKey,
        accepted: false,
        serverNowMs: now,
      });
      return;
    }

    const participant = this.getParticipant(att.participantId);
    if (!participant || !att.joined) {
      this.safeSend(ws, {
        type: 'error',
        code: 'NOT_JOINED',
        message: 'Join the session before submitting answers.',
      });
      this.safeSend(ws, {
        type: 'answer_ack',
        questionVersionId: msg.questionVersionId,
        idempotencyKey: msg.idempotencyKey,
        accepted: false,
        serverNowMs: now,
      });
      return;
    }

    if (participant.is_banned === 1) {
      this.safeSend(ws, {
        type: 'kicked',
        banned: true,
        reason: 'You have been banned from this session.',
      });
      this.safeClose(ws, 4003, 'Banned');
      return;
    }

    if (room.status !== 'question_active') {
      this.safeSend(ws, {
        type: 'error',
        code: room.status === 'paused' ? 'ROOM_PAUSED' : 'NO_ACTIVE_QUESTION',
        message:
          room.status === 'paused'
            ? 'Quiz is currently paused.'
            : 'Submissions are only accepted while a question is active.',
      });
      this.safeSend(ws, {
        type: 'answer_ack',
        questionVersionId: msg.questionVersionId,
        idempotencyKey: msg.idempotencyKey,
        accepted: false,
        serverNowMs: now,
      });
      return;
    }

    const currentQuestion = snapshot.questions[room.current_index];
    if (!currentQuestion || currentQuestion.questionVersionId !== msg.questionVersionId) {
      this.safeSend(ws, {
        type: 'error',
        code: 'QUESTION_MISMATCH',
        message: 'Answer does not match the active question.',
      });
      this.safeSend(ws, {
        type: 'answer_ack',
        questionVersionId: msg.questionVersionId,
        idempotencyKey: msg.idempotencyKey,
        accepted: false,
        serverNowMs: now,
      });
      return;
    }

    if (room.phase_deadline_ms !== null && now > room.phase_deadline_ms) {
      this.safeSend(ws, {
        type: 'error',
        code: 'QUESTION_TIMED_OUT',
        message: 'Time has expired for this question.',
      });
      this.safeSend(ws, {
        type: 'answer_ack',
        questionVersionId: msg.questionVersionId,
        idempotencyKey: msg.idempotencyKey,
        accepted: false,
        serverNowMs: now,
      });
      return;
    }

    if (msg.answer.type !== currentQuestion.type) {
      this.safeSend(ws, {
        type: 'error',
        code: 'INVALID_ANSWER_TYPE',
        message: `Expected answer type ${currentQuestion.type}.`,
      });
      this.safeSend(ws, {
        type: 'answer_ack',
        questionVersionId: msg.questionVersionId,
        idempotencyKey: msg.idempotencyKey,
        accepted: false,
        serverNowMs: now,
      });
      return;
    }

    // Idempotency check keyed by (participant_id, question_version_id) + idempotencyKey
    const existingAnswer = this.ctx.storage.sql
      .exec<LiveAnswerRow>(
        `SELECT * FROM live_answers
         WHERE participant_id = ?1 AND question_version_id = ?2`,
        att.participantId,
        msg.questionVersionId
      )
      .toArray()[0];

    if (existingAnswer) {
      const sameKey = existingAnswer.idempotency_key === msg.idempotencyKey;
      this.safeSend(ws, {
        type: 'answer_ack',
        questionVersionId: msg.questionVersionId,
        idempotencyKey: msg.idempotencyKey,
        accepted: sameKey,
        serverNowMs: now,
      });
      return;
    }

    const questionDurationMs = snapshot.questionDurationSec * 1000;
    const remainingMs =
      room.phase_deadline_ms !== null ? Math.max(0, room.phase_deadline_ms - now) : 0;
    const latencyMs = Math.max(0, Math.min(questionDurationMs, questionDurationMs - remainingMs));

    const graded = gradeLiveAnswer(currentQuestion, msg.answer, snapshot.config);
    const answeredAtIso = new Date(now).toISOString();

    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `INSERT INTO live_answers (
           participant_id, question_version_id, answer_json, idempotency_key,
           awarded_marks, latency_ms, answered_at, is_correct
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
        att.participantId,
        msg.questionVersionId,
        JSON.stringify(msg.answer),
        msg.idempotencyKey,
        graded.awardedMarks,
        latencyMs,
        answeredAtIso,
        graded.isCorrect ? 1 : 0
      );

      const totals = this.ctx.storage.sql
        .exec<{ raw_score: number; correct_cnt: number; total_lat: number }>(
          `SELECT COALESCE(SUM(awarded_marks), 0) AS raw_score,
                  COALESCE(SUM(is_correct), 0) AS correct_cnt,
                  COALESCE(SUM(latency_ms), 0) AS total_lat
           FROM live_answers
           WHERE participant_id = ?1`,
          att.participantId
        )
        .toArray()[0]!;

      const nextScore = snapshot.config.negativeMarkingFloorZero
        ? Math.max(0, round2(totals.raw_score))
        : round2(totals.raw_score);

      this.ctx.storage.sql.exec(
        `UPDATE participants
         SET score = ?1, correct_count = ?2, total_time_ms = ?3
         WHERE participant_id = ?4`,
        nextScore,
        totals.correct_cnt,
        totals.total_lat,
        att.participantId
      );
    });

    this.safeSend(ws, {
      type: 'answer_ack',
      questionVersionId: msg.questionVersionId,
      idempotencyKey: msg.idempotencyKey,
      accepted: true,
      serverNowMs: now,
    });

    // Notify host sockets of live standings (throttled for high-concurrency load tests) without leaking answers to participants.
    if (now - this.lastHostLeaderboardBroadcastMs >= 350) {
      this.lastHostLeaderboardBroadcastMs = now;
      const hostSockets = this.ctx.getWebSockets('host');
      if (hostSockets.length > 0) {
        const { top20 } = this.buildRankedLeaderboard();
        const msgStr = JSON.stringify({
          type: 'leaderboard_update',
          leaderboard: top20,
          selfRank: null,
          selfScore: null,
        } satisfies LiveServerMessage);
        for (const hostWs of hostSockets) {
          try {
            hostWs.send(msgStr);
          } catch {
            // Ignore closed host socket
          }
        }
      }
    }
  }

  private async handleHostCommand(
    ws: WebSocket,
    room: RoomStateRow,
    snapshot: LiveRoomSnapshot,
    msg: Exclude<LiveClientMessage, { type: 'join' | 'submit_answer' | 'ping' }>
  ): Promise<void> {
    const now = Date.now();
    const status = room.status as LiveRoomStatus;

    switch (msg.type) {
      case 'host_start': {
        if (status !== 'lobby') {
          this.safeSend(ws, {
            type: 'error',
            code: 'INVALID_STATE_TRANSITION',
            message: 'Quiz has already started.',
          });
          return;
        }
        const firstQuestion = snapshot.questions[0];
        if (!firstQuestion) {
          this.safeSend(ws, {
            type: 'error',
            code: 'EMPTY_QUIZ',
            message: 'Quiz has no questions.',
          });
          return;
        }
        const deadlineMs = now + snapshot.questionDurationSec * 1000;
        snapshot.startedAtIso = new Date(now).toISOString();
        this.ctx.storage.transactionSync(() => {
          this.ctx.storage.sql.exec(
            `UPDATE room_state
             SET status = 'question_active', current_index = 0,
                 phase_deadline_ms = ?1, paused_remaining_ms = NULL, snapshot_json = ?2
             WHERE id = 1`,
            deadlineMs,
            JSON.stringify(snapshot)
          );
        });
        await this.tryUpdateQuizStatusInD1(room.quiz_id, 'active', 'published');
        this.broadcastQuestionPush(0, snapshot.questions.length, firstQuestion, deadlineMs, now);
        return;
      }

      case 'host_pause': {
        if (status !== 'question_active') {
          this.safeSend(ws, {
            type: 'error',
            code: 'INVALID_STATE_TRANSITION',
            message: 'Can only pause during an active question.',
          });
          return;
        }
        const remainingMs = Math.max(0, (room.phase_deadline_ms ?? now) - now);
        this.ctx.storage.sql.exec(
          `UPDATE room_state
           SET status = 'paused', phase_deadline_ms = NULL, paused_remaining_ms = ?1
           WHERE id = 1`,
          remainingMs
        );
        this.broadcastJoinedAndHost({
          type: 'paused',
          pausedRemainingMs: remainingMs,
          serverNowMs: now,
        });
        return;
      }

      case 'host_resume': {
        if (status !== 'paused') {
          this.safeSend(ws, {
            type: 'error',
            code: 'INVALID_STATE_TRANSITION',
            message: 'Can only resume a paused question.',
          });
          return;
        }
        const remainingMs = Math.max(0, room.paused_remaining_ms ?? 0);
        const deadlineMs = now + remainingMs;
        this.ctx.storage.sql.exec(
          `UPDATE room_state
           SET status = 'question_active', phase_deadline_ms = ?1, paused_remaining_ms = NULL
           WHERE id = 1`,
          deadlineMs
        );
        this.broadcastJoinedAndHost({
          type: 'resumed',
          phaseDeadlineMs: deadlineMs,
          serverNowMs: now,
        });
        return;
      }

      case 'host_reveal': {
        if (status !== 'question_active' && status !== 'paused') {
          this.safeSend(ws, {
            type: 'error',
            code: 'INVALID_STATE_TRANSITION',
            message: 'No active or paused question to reveal.',
          });
          return;
        }
        const question = snapshot.questions[room.current_index];
        if (!question) {
          this.safeSend(ws, {
            type: 'error',
            code: 'NO_QUESTION',
            message: 'Current question not found.',
          });
          return;
        }
        this.ctx.storage.sql.exec(
          `UPDATE room_state
           SET status = 'question_review', phase_deadline_ms = NULL, paused_remaining_ms = NULL
           WHERE id = 1`
        );
        const optionCounts = this.computeOptionCounts(question);
        const { top20, byParticipant } = this.buildRankedLeaderboard();

        for (const socket of this.ctx.getWebSockets()) {
          const att = socket.deserializeAttachment() as WsAttachment | null;
          if (!att || (!att.isHost && !att.joined)) continue;
          const self = att.isHost ? undefined : byParticipant.get(att.participantId);
          this.safeSend(socket, {
            type: 'question_review',
            questionVersionId: question.questionVersionId,
            correctAnswer: question.answerKey,
            explanationMd: question.explanationMd,
            optionCounts,
            leaderboard: top20,
            selfRank: self?.rank ?? null,
            selfScore: self?.score ?? null,
          });
        }
        return;
      }

      case 'host_next': {
        if (status !== 'question_active' && status !== 'paused' && status !== 'question_review') {
          this.safeSend(ws, {
            type: 'error',
            code: 'INVALID_STATE_TRANSITION',
            message: 'Cannot advance to next question from current state.',
          });
          return;
        }
        const nextIndex = room.current_index + 1;
        const nextQuestion = snapshot.questions[nextIndex];
        if (!nextQuestion) {
          await this.endQuizAndFlush(room, snapshot, now);
          return;
        }
        const deadlineMs = now + snapshot.questionDurationSec * 1000;
        this.ctx.storage.sql.exec(
          `UPDATE room_state
           SET status = 'question_active', current_index = ?1,
               phase_deadline_ms = ?2, paused_remaining_ms = NULL
           WHERE id = 1`,
          nextIndex,
          deadlineMs
        );
        this.broadcastQuestionPush(nextIndex, snapshot.questions.length, nextQuestion, deadlineMs, now);
        return;
      }

      case 'host_end': {
        if (status === 'ended') {
          const { top20 } = this.buildRankedLeaderboard();
          this.safeSend(ws, {
            type: 'quiz_ended',
            leaderboard: top20,
            selfRank: null,
            selfScore: null,
            flushedAttemptId: null,
          });
          return;
        }
        await this.endQuizAndFlush(room, snapshot, now);
        return;
      }

      case 'host_kick': {
        this.moderateParticipant(room, msg.participantId, false);
        return;
      }

      case 'host_ban': {
        this.moderateParticipant(room, msg.participantId, true);
        return;
      }
    }
  }

  private broadcastQuestionPush(
    currentIndex: number,
    totalQuestions: number,
    question: LiveSnapshotQuestion,
    phaseDeadlineMs: number,
    serverNowMs: number
  ): void {
    this.broadcastJoinedAndHost({
      type: 'question_push',
      currentIndex,
      totalQuestions,
      question: toPublicQuestion(question),
      phaseDeadlineMs,
      serverNowMs,
    });
  }

  private broadcastJoinedAndHost(message: LiveServerMessage): void {
    const encoded = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      const att = socket.deserializeAttachment() as WsAttachment | null;
      if (!att || (!att.isHost && !att.joined)) continue;
      try {
        socket.send(encoded);
      } catch {
        // Ignore dead socket
      }
    }
  }

  private moderateParticipant(
    room: RoomStateRow,
    targetParticipantId: string,
    ban: boolean
  ): void {
    if (targetParticipantId === room.host_user_id) {
      return;
    }

    if (ban) {
      const existing = this.getParticipant(targetParticipantId);
      if (existing) {
        this.ctx.storage.sql.exec(
          'UPDATE participants SET is_banned = 1 WHERE participant_id = ?1',
          targetParticipantId
        );
      } else {
        this.ctx.storage.sql.exec(
          `INSERT INTO participants (
             participant_id, display_name, is_banned, score, correct_count,
             total_time_ms, joined_at, user_id, guest_id, flushed_attempt_id
           ) VALUES (?1, 'Banned User', 1, 0, 0, 0, ?2, NULL, NULL, NULL)`,
          targetParticipantId,
          new Date().toISOString()
        );
      }
    } else {
      this.ctx.storage.transactionSync(() => {
        this.ctx.storage.sql.exec(
          'DELETE FROM live_answers WHERE participant_id = ?1',
          targetParticipantId
        );
        this.ctx.storage.sql.exec(
          'DELETE FROM participants WHERE participant_id = ?1',
          targetParticipantId
        );
      });
    }

    for (const socket of this.ctx.getWebSockets()) {
      const att = socket.deserializeAttachment() as WsAttachment | null;
      if (att && !att.isHost && att.participantId === targetParticipantId) {
        this.safeSend(socket, {
          type: 'kicked',
          banned: ban,
          reason: ban
            ? 'You have been banned from this session by the host.'
            : 'You were removed from the session by the host.',
        });
        this.safeClose(socket, ban ? 4003 : 4001, ban ? 'Banned by host' : 'Kicked by host');
      }
    }

    if (room.status === 'lobby') {
      this.broadcastLobbyUpdate();
    }
  }

  private async tryUpdateQuizStatusInD1(
    quizId: string,
    nextStatus: 'active' | 'closed',
    onlyWhenStatus?: string
  ): Promise<void> {
    if (!this.env.DB) return;
    try {
      const nowIso = new Date().toISOString();
      if (onlyWhenStatus) {
        await this.env.DB.prepare(
          'UPDATE quizzes SET status = ?1, updated_at = ?2 WHERE id = ?3 AND status = ?4'
        )
          .bind(nextStatus, nowIso, quizId, onlyWhenStatus)
          .run();
      } else {
        await this.env.DB.prepare(
          'UPDATE quizzes SET status = ?1, updated_at = ?2 WHERE id = ?3'
        )
          .bind(nextStatus, nowIso, quizId)
          .run();
      }
    } catch {
      // Non-fatal in isolated DO tests without seeded quizzes row
    }
  }

  private async endQuizAndFlush(
    room: RoomStateRow,
    snapshot: LiveRoomSnapshot,
    nowMs: number
  ): Promise<void> {
    const endedAtIso = new Date(nowMs).toISOString();
    snapshot.endedAtIso = endedAtIso;

    this.ctx.storage.sql.exec(
      `UPDATE room_state
       SET status = 'ended', phase_deadline_ms = NULL, paused_remaining_ms = NULL, snapshot_json = ?1
       WHERE id = 1`,
      JSON.stringify(snapshot)
    );

    const attemptIdsByParticipant = await this.flushAttemptsToD1(room, snapshot, endedAtIso);
    const { top20, byParticipant } = this.buildRankedLeaderboard();

    for (const socket of this.ctx.getWebSockets()) {
      const att = socket.deserializeAttachment() as WsAttachment | null;
      if (!att || (!att.isHost && !att.joined)) continue;
      const self = att.isHost ? undefined : byParticipant.get(att.participantId);
      const flushedAttemptId = att.isHost
        ? null
        : (attemptIdsByParticipant.get(att.participantId) ?? null);

      this.safeSend(socket, {
        type: 'quiz_ended',
        leaderboard: top20,
        selfRank: self?.rank ?? null,
        selfScore: self?.score ?? null,
        flushedAttemptId,
      });
    }
  }

  private async flushAttemptsToD1(
    room: RoomStateRow,
    snapshot: LiveRoomSnapshot,
    endedAtIso: string
  ): Promise<Map<string, string>> {
    const attemptIds = new Map<string, string>();
    const participants = this.getNonBannedParticipants();
    if (!this.env.DB) {
      return attemptIds;
    }

    const assignedQuestionIds = snapshot.questions.map((q) => q.questionVersionId);
    const assignedQuestionsJson = JSON.stringify(assignedQuestionIds);
    const optionOrders: Record<string, string[]> = {};
    let maxScore = 0;
    for (const q of snapshot.questions) {
      optionOrders[q.questionVersionId] = q.options.map((o) => o.id);
      maxScore += Number.isFinite(q.marks) ? q.marks : 1;
    }
    maxScore = round2(maxScore);
    const optionOrdersJson = JSON.stringify(optionOrders);

    const allAnswers = this.ctx.storage.sql
      .exec<LiveAnswerRow>('SELECT * FROM live_answers')
      .toArray();
    const answersByParticipant = new Map<string, LiveAnswerRow[]>();
    for (const ans of allAnswers) {
      const list = answersByParticipant.get(ans.participant_id) ?? [];
      list.push(ans);
      answersByParticipant.set(ans.participant_id, list);
    }

    const statements: D1PreparedStatement[] = [];
    const newAttemptIdUpdates: Array<{ participantId: string; attemptId: string }> = [];

    for (const participant of participants) {
      const attemptId = participant.flushed_attempt_id ?? randomId('att');
      attemptIds.set(participant.participant_id, attemptId);

      if (participant.flushed_attempt_id) {
        // Already flushed for this participant
        continue;
      }

      newAttemptIdUpdates.push({
        participantId: participant.participant_id,
        attemptId,
      });

      const pAnswers = answersByParticipant.get(participant.participant_id) ?? [];
      let rawScore = 0;
      let correctCount = 0;
      let incorrectCount = 0;
      for (const ans of pAnswers) {
        rawScore += ans.awarded_marks;
        if (ans.is_correct === 1) {
          correctCount += 1;
        } else {
          incorrectCount += 1;
        }
      }

      const finalScore = snapshot.config.negativeMarkingFloorZero
        ? Math.max(0, round2(rawScore))
        : round2(rawScore);
      const unansweredCount = Math.max(0, snapshot.questions.length - pAnswers.length);

      statements.push(
        this.env.DB.prepare(
          `INSERT INTO attempts (
             id, quiz_id, user_id, guest_id, display_name,
             assigned_questions_json, option_orders_json,
             started_at, server_deadline_at, submitted_at,
             status, score, max_score, correct_count, incorrect_count, unanswered_count, regraded_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9, 'submitted', ?10, ?11, ?12, ?13, ?14, NULL)
           ON CONFLICT(id) DO NOTHING`
        ).bind(
          attemptId,
          room.quiz_id,
          participant.user_id,
          participant.guest_id,
          participant.display_name,
          assignedQuestionsJson,
          optionOrdersJson,
          snapshot.startedAtIso ?? participant.joined_at,
          endedAtIso,
          finalScore,
          maxScore,
          correctCount,
          incorrectCount,
          unansweredCount
        )
      );

      for (const ans of pAnswers) {
        statements.push(
          this.env.DB.prepare(
            `INSERT INTO attempt_answers (
               id, attempt_id, question_version_id, answer_json,
               is_correct, awarded_marks, manual_override, answered_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7)
             ON CONFLICT(attempt_id, question_version_id) DO NOTHING`
          ).bind(
            randomId('ans'),
            attemptId,
            ans.question_version_id,
            ans.answer_json,
            ans.is_correct,
            ans.awarded_marks,
            ans.answered_at
          )
        );
      }
    }

    statements.push(
      this.env.DB.prepare(
        `UPDATE quizzes SET status = 'closed', updated_at = ?1 WHERE id = ?2`
      ).bind(endedAtIso, room.quiz_id)
    );

    // Chunk batched statements so large rooms respect D1 batch limits
    const BATCH_CHUNK_SIZE = 400;
    for (let i = 0; i < statements.length; i += BATCH_CHUNK_SIZE) {
      const chunk = statements.slice(i, i + BATCH_CHUNK_SIZE);
      await this.env.DB.batch(chunk);
    }

    if (newAttemptIdUpdates.length > 0) {
      this.ctx.storage.transactionSync(() => {
        for (const item of newAttemptIdUpdates) {
          this.ctx.storage.sql.exec(
            'UPDATE participants SET flushed_attempt_id = ?1 WHERE participant_id = ?2',
            item.attemptId,
            item.participantId
          );
        }
      });
    }

    return attemptIds;
  }
}
