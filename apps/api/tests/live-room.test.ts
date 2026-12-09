import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  LiveServerMessage,
  QuestionVersion,
  QuizConfig,
} from '@quizpilot/shared';
import type { Bindings } from '../src/env.js';
import { createApp } from '../src/index.js';
import {
  containsProfanity,
  gradeLiveAnswer,
  LiveQuizRoom,
} from '../src/durable-objects/liveQuizRoom.js';
import { sha256Hex } from '../src/lib/crypto.js';
import { clearRateLimitBuckets } from '../src/middleware/rateLimit.js';
import { SqliteD1Database } from './helpers/d1-shim.js';
import {
  createTestDurableObjectNamespace,
  type MockWebSocket,
  type TestDurableObjectNamespace,
} from './helpers/do-shim.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = readFileSync(
  resolve(__dirname, '../migrations/0001_init.sql'),
  'utf-8'
);

function extractCookie(res: Response, name: string): string | null {
  const rawSetCookies = res.headers.getSetCookie?.() ?? [];
  const headerFallback = res.headers.get('set-cookie');
  const candidates =
    rawSetCookies.length > 0
      ? rawSetCookies
      : headerFallback
        ? [headerFallback]
        : [];

  for (const cookie of candidates) {
    const prefix = `${name}=`;
    if (cookie.startsWith(prefix)) {
      const valueEnd = cookie.indexOf(';');
      return valueEnd === -1
        ? cookie.slice(prefix.length)
        : cookie.slice(prefix.length, valueEnd);
    }
  }
  return null;
}

const DEFAULT_CONFIG: QuizConfig = {
  shuffleQuestions: false,
  shuffleOptions: false,
  allowNavigation: true,
  allowMarkForReview: true,
  showCalculator: false,
  requireFullscreen: false,
  negativeMarkingFloorZero: true,
  partialCreditEnabled: true,
  lateJoinAllowed: true,
  profanityFilterEnabled: true,
  pools: [],
};

describe('Milestone 5: LiveQuizRoom DO (Hibernation, SQLite Buffering, State Machine & D1 Flush)', () => {
  let db: SqliteD1Database;
  let env: Bindings;
  let doNs: TestDurableObjectNamespace;
  let app: ReturnType<typeof createApp>;

  async function loginLocal(email: string, name: string, role: 'creator' | 'participant' | 'admin') {
    const res = await app.request(
      'http://localhost/api/auth/local-dev',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, name, role }),
      },
      env
    );
    expect(res.status).toBe(200);
    const cookie = extractCookie(res, 'qp_session');
    expect(cookie).toBeTruthy();
    const body = (await res.json()) as { user: { id: string; name: string; email: string } };
    return { cookie: cookie!, user: body.user };
  }

  async function guestJoin(joinCode: string, displayName: string, passcode?: string) {
    const res = await app.request(
      'http://localhost/api/auth/guest-join',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ joinCode, displayName, passcode }),
      },
      env
    );
    expect(res.status).toBe(200);
    const cookie = extractCookie(res, 'qp_guest');
    expect(cookie).toBeTruthy();
    const body = (await res.json()) as { actor: { guestId: string; name: string } };
    return { cookie: cookie!, actor: body.actor };
  }

  async function seedLiveQuiz(params: {
    quizId: string;
    creatorId: string;
    joinCode: string;
    title?: string;
    status?: 'draft' | 'published' | 'active';
    accessMode?: 'open_guest' | 'passcode' | 'roster_verified';
    passcode?: string;
    config?: Partial<QuizConfig>;
    durationSec?: number;
  }) {
    const now = new Date().toISOString();
    const bankId = `bnk_${params.quizId}`;
    await db
      .prepare(
        `INSERT INTO question_banks (id, owner_id, title, subject, is_public, created_at, updated_at)
         VALUES (?1, ?2, 'Live Test Bank', 'Physics', 0, ?3, ?3)`
      )
      .bind(bankId, params.creatorId, now)
      .run();

    const q1Id = `q_${params.quizId}_1`;
    const qv1Id = `qv_${params.quizId}_1`;
    const q1Snap: QuestionVersion = {
      id: qv1Id,
      questionId: q1Id,
      versionNum: 1,
      type: 'single_mcq',
      stemMd: 'What is $2 + 2$?',
      options: [
        { id: 'opt_a', textMd: '3' },
        { id: 'opt_b', textMd: '4' },
        { id: 'opt_c', textMd: '5' },
      ],
      answerKey: { type: 'single_mcq', correctOptionId: 'opt_b' },
      shortAnswerRules: null,
      explanationMd: 'Because $2 + 2 = 4$.',
      difficulty: 'easy',
      subject: 'Math',
      topic: 'Arithmetic',
      tags: ['basic'],
      marks: 2,
      negativeMarks: 0.5,
      sourceFileId: null,
      sourcePage: null,
      cropAssetKey: null,
      extractionMode: 'manual',
      reviewStatus: 'approved',
      confidence: null,
      warnings: [],
      contentHash: `hash_${qv1Id}`,
      createdBy: params.creatorId,
      createdAt: now,
    };

    const q2Id = `q_${params.quizId}_2`;
    const qv2Id = `qv_${params.quizId}_2`;
    const q2Snap: QuestionVersion = {
      id: qv2Id,
      questionId: q2Id,
      versionNum: 1,
      type: 'multi_mcq',
      stemMd: 'Select all prime numbers.',
      options: [
        { id: 'opt_2', textMd: '2' },
        { id: 'opt_3', textMd: '3' },
        { id: 'opt_4', textMd: '4' },
      ],
      answerKey: {
        type: 'multi_mcq',
        correctOptionIds: ['opt_2', 'opt_3'],
        partialCreditMode: 'proportional_no_penalty',
      },
      shortAnswerRules: null,
      explanationMd: '2 and 3 are prime; 4 is composite.',
      difficulty: 'medium',
      subject: 'Math',
      topic: 'Number Theory',
      tags: ['primes'],
      marks: 4,
      negativeMarks: 1,
      sourceFileId: null,
      sourcePage: null,
      cropAssetKey: null,
      extractionMode: 'manual',
      reviewStatus: 'approved',
      confidence: null,
      warnings: [],
      contentHash: `hash_${qv2Id}`,
      createdBy: params.creatorId,
      createdAt: now,
    };

    for (const [qId, snap] of [
      [q1Id, q1Snap],
      [q2Id, q2Snap],
    ] as const) {
      await db
        .prepare(
          `INSERT INTO questions (id, bank_id, current_version_id, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?4)`
        )
        .bind(qId, bankId, snap.id, now)
        .run();

      await db
        .prepare(
          `INSERT INTO question_versions (
             id, question_id, version_num, type, stem_md, options_json,
             answer_key_json, explanation_md, difficulty, subject, topic,
             marks, negative_marks, content_hash, created_by, created_at
           ) VALUES (?1, ?2, 1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)`
        )
        .bind(
          snap.id,
          qId,
          snap.type,
          snap.stemMd,
          JSON.stringify(snap.options),
          JSON.stringify(snap.answerKey),
          snap.explanationMd,
          snap.difficulty,
          snap.subject,
          snap.topic,
          snap.marks,
          snap.negativeMarks,
          snap.contentHash,
          params.creatorId,
          now
        )
        .run();
    }

    const passcodeHash = params.passcode ? await sha256Hex(params.passcode) : null;
    const mergedConfig: QuizConfig = { ...DEFAULT_CONFIG, ...(params.config ?? {}) };

    await db
      .prepare(
        `INSERT INTO quizzes (
           id, creator_id, title, description, mode, join_code, passcode_hash,
           access_mode, config_json, duration_sec, results_release_mode, status,
           published_at, created_at, updated_at
         ) VALUES (?1, ?2, ?3, 'Live exam', 'live', ?4, ?5, ?6, ?7, ?8, 'immediate', ?9, ?10, ?10, ?10)`
      )
      .bind(
        params.quizId,
        params.creatorId,
        params.title ?? 'Live Calculus Bowl',
        params.joinCode,
        passcodeHash,
        params.accessMode ?? 'open_guest',
        JSON.stringify(mergedConfig),
        params.durationSec ?? 30,
        params.status ?? 'published',
        now
      )
      .run();

    await db
      .prepare(
        `INSERT INTO quiz_questions (id, quiz_id, question_version_id, order_index, snapshot_json)
         VALUES (?1, ?2, ?3, 0, ?4)`
      )
      .bind(`qq_${params.quizId}_1`, params.quizId, qv1Id, JSON.stringify(q1Snap))
      .run();

    await db
      .prepare(
        `INSERT INTO quiz_questions (id, quiz_id, question_version_id, order_index, snapshot_json)
         VALUES (?1, ?2, ?3, 1, ?4)`
      )
      .bind(`qq_${params.quizId}_2`, params.quizId, qv2Id, JSON.stringify(q2Snap))
      .run();

    return { qv1Id, qv2Id };
  }

  async function connectWs(pathAndQuery: string, cookieHeader: string): Promise<MockWebSocket> {
    const res = await app.request(
      `http://localhost${pathAndQuery}`,
      {
        headers: {
          Upgrade: 'websocket',
          Cookie: cookieHeader,
        },
      },
      env
    );
    expect(res.status).toBe(101);
    const ws = (res as unknown as { webSocket: MockWebSocket }).webSocket;
    expect(ws).toBeTruthy();
    return ws;
  }

  beforeEach(async () => {
    clearRateLimitBuckets();
    db = new SqliteD1Database();
    await db.exec(MIGRATION_SQL);
    doNs = createTestDurableObjectNamespace(
      (state, bindings) => new LiveQuizRoom(state, bindings),
      () => env
    );
    env = {
      DB: db,
      LIVE_QUIZ_ROOM: doNs,
      ENVIRONMENT: 'local',
      APP_ORIGIN: 'http://localhost:5173',
      SESSION_SECRET: 'test-session-secret-with-32-chars-minimum',
    };
    app = createApp();
  });

  it('initializes room from D1 snapshot, issues WS tickets, and rejects draft/non-owner init', async () => {
    const host = await loginLocal('host@edu.org', 'Prof. Turing', 'creator');
    const other = await loginLocal('other@edu.org', 'Other Teacher', 'creator');

    await seedLiveQuiz({
      quizId: 'qz_draft',
      creatorId: host.user.id,
      joinCode: 'DRAFT1',
      status: 'draft',
    });
    await seedLiveQuiz({
      quizId: 'qz_pub',
      creatorId: host.user.id,
      joinCode: 'LIVE01',
      status: 'published',
    });

    // Draft quiz cannot be initialized
    const draftRes = await app.request(
      'http://localhost/api/live/DRAFT1/init',
      { method: 'POST', headers: { Cookie: `qp_session=${host.cookie}` } },
      env
    );
    expect(draftRes.status).toBe(400);

    // Non-owner cannot initialize
    const forbiddenRes = await app.request(
      'http://localhost/api/live/LIVE01/init',
      { method: 'POST', headers: { Cookie: `qp_session=${other.cookie}` } },
      env
    );
    expect(forbiddenRes.status).toBe(403);

    // Owner initializes cleanly
    const initRes = await app.request(
      'http://localhost/api/live/LIVE01/init',
      {
        method: 'POST',
        headers: {
          Cookie: `qp_session=${host.cookie}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ questionDurationSec: 25 }),
      },
      env
    );
    expect(initRes.status).toBe(200);
    const initBody = (await initRes.json()) as {
      ok: boolean;
      totalQuestions: number;
      cohostToken: string;
    };
    expect(initBody.ok).toBe(true);
    expect(initBody.totalQuestions).toBe(2);
    expect(initBody.cohostToken).toBeTruthy();

    // Ticket issuance works for host & guest, and state endpoint hides answer keys
    const hostTicketRes = await app.request(
      'http://localhost/api/live/LIVE01/ticket',
      { method: 'POST', headers: { Cookie: `qp_session=${host.cookie}` } },
      env
    );
    expect(hostTicketRes.status).toBe(200);
    const hostTicket = (await hostTicketRes.json()) as {
      isHost: boolean;
      wsUrl: string;
      ticket: string;
    };
    expect(hostTicket.isHost).toBe(true);

    const stateRes = await app.request(
      'http://localhost/api/live/LIVE01/state',
      { headers: { Cookie: `qp_session=${host.cookie}` } },
      env
    );
    expect(stateRes.status).toBe(200);
    const stateText = await stateRes.text();
    expect(stateText).not.toContain('correctOptionId');
    expect(stateText).not.toContain('opt_b');

    // Invalid ticket is rejected with 401
    const badWsRes = await app.request(
      'http://localhost/ws/live/LIVE01?ticket=tampered.ticket',
      { headers: { Upgrade: 'websocket' } },
      env
    );
    expect(badWsRes.status).toBe(401);
  });

  it('enforces lobby profanity filter, kick, and ban over cookie and ticket auth', async () => {
    const host = await loginLocal('host@edu.org', 'Host', 'creator');
    await seedLiveQuiz({
      quizId: 'qz_mod',
      creatorId: host.user.id,
      joinCode: 'MOD101',
      config: { profanityFilterEnabled: true },
    });

    await app.request(
      'http://localhost/api/live/MOD101/init',
      { method: 'POST', headers: { Cookie: `qp_session=${host.cookie}` } },
      env
    );

    const hostTicketRes = await app.request(
      'http://localhost/api/live/MOD101/ticket',
      { method: 'POST', headers: { Cookie: `qp_session=${host.cookie}` } },
      env
    );
    const hostTicket = (await hostTicketRes.json()) as { wsUrl: string };
    const hostWs = await connectWs(hostTicket.wsUrl, `qp_session=${host.cookie}`);
    hostWs.drainJson();

    const g1 = await guestJoin('MOD101', 'Cassandra'); // Scunthorpe-safe name
    const g2 = await guestJoin('MOD101', 'TempName');

    // Direct cookie auth without ?ticket=
    const ws1 = await connectWs('/ws/live/MOD101', `qp_guest=${g1.cookie}`);
    const ws2 = await connectWs('/ws/live/MOD101', `qp_guest=${g2.cookie}`);
    ws1.drainJson();
    ws2.drainJson();

    // Profane name (obfuscated) is rejected
    await ws2.sendJson({ type: 'join', displayName: 'sh1t_head' });
    const profanityErr = ws2
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'error');
    expect(profanityErr).toMatchObject({ type: 'error', code: 'PROFANITY_DETECTED' });

    // Clean names succeed and trigger lobby_update
    await ws1.sendJson({ type: 'join', displayName: 'Cassandra' });
    await ws2.sendJson({ type: 'join', displayName: 'Euler' });

    const hostLobbyMsgs = hostWs
      .drainJson<LiveServerMessage>()
      .filter((m) => m.type === 'lobby_update');
    const latestLobby = hostLobbyMsgs[hostLobbyMsgs.length - 1];
    expect(latestLobby).toMatchObject({
      type: 'lobby_update',
      participantCount: 2,
    });

    // Host kicks g1 -> socket receives kicked(banned: false) & closes, can rejoin
    await hostWs.sendJson({ type: 'host_kick', participantId: g1.actor.guestId });
    const kickedMsgs = ws1.drainJson<LiveServerMessage>();
    expect(kickedMsgs.some((m) => m.type === 'kicked' && !m.banned)).toBe(true);
    expect(ws1.readyState).toBe(3);

    const ws1Rejoin = await connectWs('/ws/live/MOD101', `qp_guest=${g1.cookie}`);
    await ws1Rejoin.sendJson({ type: 'join', displayName: 'Cassandra' });
    expect(
      ws1Rejoin.drainJson<LiveServerMessage>().some((m) => m.type === 'room_state')
    ).toBe(true);

    // Host bans g2 -> socket receives kicked(banned: true) & future ticket/WS blocked
    await hostWs.sendJson({ type: 'host_ban', participantId: g2.actor.guestId });
    const banMsgs = ws2.drainJson<LiveServerMessage>();
    expect(banMsgs.some((m) => m.type === 'kicked' && m.banned)).toBe(true);
    expect(ws2.readyState).toBe(3);

    const bannedTicketRes = await app.request(
      'http://localhost/api/live/MOD101/ticket',
      { method: 'POST', headers: { Cookie: `qp_guest=${g2.cookie}` } },
      env
    );
    expect(bannedTicketRes.status).toBe(403);

    const bannedWs = await connectWs('/ws/live/MOD101', `qp_guest=${g2.cookie}`);
    expect(
      bannedWs.drainJson<LiveServerMessage>().some((m) => m.type === 'kicked' && m.banned)
    ).toBe(true);
    expect(bannedWs.readyState).toBe(3);
  });

  it('executes complete live lifecycle with deterministic grading, pause freeze, idempotent answers, secrecy, and D1 flush', async () => {
    const host = await loginLocal('host@edu.org', 'Prof. Gauss', 'creator');
    const student = await loginLocal('ada@edu.org', 'Ada Lovelace', 'participant');
    const { qv1Id, qv2Id } = await seedLiveQuiz({
      quizId: 'qz_full',
      creatorId: host.user.id,
      joinCode: 'CALC99',
      durationSec: 40,
    });
    const guest = await guestJoin('CALC99', 'Alan Turing');

    await app.request(
      'http://localhost/api/live/CALC99/init',
      {
        method: 'POST',
        headers: {
          Cookie: `qp_session=${host.cookie}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ questionDurationSec: 40 }),
      },
      env
    );

    const hostWs = await connectWs(
      ((await (
        await app.request(
          'http://localhost/api/live/CALC99/ticket',
          { method: 'POST', headers: { Cookie: `qp_session=${host.cookie}` } },
          env
        )
      ).json()) as { wsUrl: string }).wsUrl,
      `qp_session=${host.cookie}`
    );

    const adaWs = await connectWs(
      ((await (
        await app.request(
          'http://localhost/api/live/CALC99/ticket',
          { method: 'POST', headers: { Cookie: `qp_session=${student.cookie}` } },
          env
        )
      ).json()) as { wsUrl: string }).wsUrl,
      `qp_session=${student.cookie}`
    );

    const alanWs = await connectWs(
      ((await (
        await app.request(
          'http://localhost/api/live/CALC99/ticket',
          { method: 'POST', headers: { Cookie: `qp_guest=${guest.cookie}` } },
          env
        )
      ).json()) as { wsUrl: string }).wsUrl,
      `qp_guest=${guest.cookie}`
    );

    await adaWs.sendJson({ type: 'join', displayName: 'Ada Lovelace' });
    await alanWs.sendJson({ type: 'join', displayName: 'Alan Turing' });

    // Ping/pong clock sync check
    await adaWs.sendJson({ type: 'ping', clientTimeMs: 123456 });
    const pongMsg = adaWs
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'pong');
    expect(pongMsg).toMatchObject({ type: 'pong', clientTimeMs: 123456 });
    alanWs.drainJson();
    hostWs.drainJson();

    // Start question 1
    await hostWs.sendJson({ type: 'host_start' });
    const adaQ1Raw = adaWs.receivedMessages[adaWs.receivedMessages.length - 1]!;
    expect(adaQ1Raw).not.toContain('correctOptionId');
    expect(adaQ1Raw).not.toContain('explanationMd');
    expect(adaQ1Raw).not.toContain('2 + 2 = 4');

    const adaQ1 = adaWs
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'question_push');
    expect(adaQ1).toMatchObject({
      type: 'question_push',
      currentIndex: 0,
      totalQuestions: 2,
    });
    alanWs.drainJson();
    hostWs.drainJson();

    // Pause freezes pausedRemainingMs and rejects submissions while paused
    await hostWs.sendJson({ type: 'host_pause' });
    const pausedMsg = adaWs
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'paused');
    expect(pausedMsg?.type).toBe('paused');
    if (pausedMsg?.type === 'paused') {
      expect(pausedMsg.pausedRemainingMs).toBeGreaterThan(35_000);
      expect(pausedMsg.pausedRemainingMs).toBeLessThanOrEqual(40_000);
    }

    await adaWs.sendJson({
      type: 'submit_answer',
      questionVersionId: qv1Id,
      answer: { type: 'single_mcq', optionId: 'opt_b' },
      idempotencyKey: 'idem_ada_q1_01',
    });
    const pausedAck = adaWs
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'answer_ack');
    expect(pausedAck).toMatchObject({ type: 'answer_ack', accepted: false });

    // Resume restores phaseDeadlineMs
    await hostWs.sendJson({ type: 'host_resume' });
    const resumedMsg = adaWs
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'resumed');
    expect(resumedMsg?.type).toBe('resumed');

    // Ada answers Q1 correctly; Alan answers Q1 wrongly (-0.5, floored at 0)
    await adaWs.sendJson({
      type: 'submit_answer',
      questionVersionId: qv1Id,
      answer: { type: 'single_mcq', optionId: 'opt_b' },
      idempotencyKey: 'idem_ada_q1_01',
    });
    // Retry with SAME idempotencyKey -> accepted: true, no double score
    await adaWs.sendJson({
      type: 'submit_answer',
      questionVersionId: qv1Id,
      answer: { type: 'single_mcq', optionId: 'opt_b' },
      idempotencyKey: 'idem_ada_q1_01',
    });
    // Duplicate submission with DIFFERENT idempotencyKey -> accepted: false
    await adaWs.sendJson({
      type: 'submit_answer',
      questionVersionId: qv1Id,
      answer: { type: 'single_mcq', optionId: 'opt_a' },
      idempotencyKey: 'idem_ada_q1_02',
    });

    const adaAcks = adaWs
      .drainJson<LiveServerMessage>()
      .filter((m) => m.type === 'answer_ack');
    expect(adaAcks).toHaveLength(3);
    expect(adaAcks[0]).toMatchObject({ accepted: true, idempotencyKey: 'idem_ada_q1_01' });
    expect(adaAcks[1]).toMatchObject({ accepted: true, idempotencyKey: 'idem_ada_q1_01' });
    expect(adaAcks[2]).toMatchObject({ accepted: false, idempotencyKey: 'idem_ada_q1_02' });

    await alanWs.sendJson({
      type: 'submit_answer',
      questionVersionId: qv1Id,
      answer: { type: 'single_mcq', optionId: 'opt_a' },
      idempotencyKey: 'idem_alan_q1_01',
    });
    alanWs.drainJson();

    // Verify ZERO attempts flushed to D1 while live quiz is still running!
    const midAttemptCount = await db
      .prepare('SELECT COUNT(*) AS cnt FROM attempts WHERE quiz_id = ?1')
      .bind('qz_full')
      .first<{ cnt: number }>();
    expect(midAttemptCount?.cnt).toBe(0);

    // Host reveals Q1 -> reveals answerKey, explanationMd, optionCounts, leaderboard
    await hostWs.sendJson({ type: 'host_reveal' });
    const adaReview = adaWs
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'question_review');
    expect(adaReview).toMatchObject({
      type: 'question_review',
      questionVersionId: qv1Id,
      correctAnswer: { type: 'single_mcq', correctOptionId: 'opt_b' },
      explanationMd: 'Because $2 + 2 = 4$.',
      optionCounts: { opt_a: 1, opt_b: 1, opt_c: 0 },
      selfRank: 1,
      selfScore: 2,
    });

    const alanReview = alanWs
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'question_review');
    expect(alanReview).toMatchObject({
      type: 'question_review',
      selfRank: 2,
      selfScore: 0, // floored at 0 due to negativeMarkingFloorZero
    });

    // Host advances to Q2 (multi_mcq with partial credit)
    await hostWs.sendJson({ type: 'host_next' });
    const adaQ2 = adaWs
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'question_push');
    expect(adaQ2).toMatchObject({ type: 'question_push', currentIndex: 1 });
    alanWs.drainJson();

    // Ada selects all correct options (4 marks); Alan selects 1 of 2 correct (2 marks partial)
    await adaWs.sendJson({
      type: 'submit_answer',
      questionVersionId: qv2Id,
      answer: { type: 'multi_mcq', optionIds: ['opt_2', 'opt_3'] },
      idempotencyKey: 'idem_ada_q2_01',
    });
    await alanWs.sendJson({
      type: 'submit_answer',
      questionVersionId: qv2Id,
      answer: { type: 'multi_mcq', optionIds: ['opt_2'] },
      idempotencyKey: 'idem_alan_q2_01',
    });
    adaWs.drainJson();
    alanWs.drainJson();

    // Host ends quiz -> batched D1 flush of attempts + attempt_answers
    await hostWs.sendJson({ type: 'host_end' });
    const adaEnd = adaWs
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'quiz_ended');
    const alanEnd = alanWs
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'quiz_ended');

    expect(adaEnd).toMatchObject({
      type: 'quiz_ended',
      selfRank: 1,
      selfScore: 6,
    });
    if (adaEnd?.type === 'quiz_ended') {
      expect(adaEnd.flushedAttemptId).toBeTruthy();
    }
    expect(alanEnd).toMatchObject({
      type: 'quiz_ended',
      selfRank: 2,
      selfScore: 1.5,
    });

    // Verify D1 attempts, attempt_answers, and quizzes.status = 'closed'
    const attemptsRows = await db
      .prepare('SELECT * FROM attempts WHERE quiz_id = ?1 ORDER BY score DESC')
      .bind('qz_full')
      .all<{
        id: string;
        user_id: string | null;
        guest_id: string | null;
        score: number;
        max_score: number;
        correct_count: number;
        incorrect_count: number;
        unanswered_count: number;
        status: string;
      }>();
    expect(attemptsRows.results).toHaveLength(2);
    expect(attemptsRows.results[0]).toMatchObject({
      user_id: student.user.id,
      guest_id: null,
      score: 6,
      max_score: 6,
      correct_count: 2,
      incorrect_count: 0,
      unanswered_count: 0,
      status: 'submitted',
    });
    expect(attemptsRows.results[1]).toMatchObject({
      user_id: null,
      guest_id: guest.actor.guestId,
      score: 1.5,
      max_score: 6,
      correct_count: 0,
      incorrect_count: 2,
      unanswered_count: 0,
      status: 'submitted',
    });

    const answerRows = await db
      .prepare('SELECT COUNT(*) AS cnt FROM attempt_answers')
      .first<{ cnt: number }>();
    expect(answerRows?.cnt).toBe(4);

    const quizStatus = await db
      .prepare('SELECT status FROM quizzes WHERE id = ?1')
      .bind('qz_full')
      .first<{ status: string }>();
    expect(quizStatus?.status).toBe('closed');

    // Calling host_end a second time does not duplicate attempts in D1
    await hostWs.sendJson({ type: 'host_end' });
    const countAfterSecondEnd = await db
      .prepare('SELECT COUNT(*) AS cnt FROM attempts WHERE quiz_id = ?1')
      .bind('qz_full')
      .first<{ cnt: number }>();
    expect(countAfterSecondEnd?.cnt).toBe(2);
  });

  it('enforces lateJoinAllowed = false for newcomers while allowing existing participants to reconnect', async () => {
    const host = await loginLocal('host@edu.org', 'Host', 'creator');
    await seedLiveQuiz({
      quizId: 'qz_nolate',
      creatorId: host.user.id,
      joinCode: 'NOLATE',
      config: { lateJoinAllowed: false },
    });

    await app.request(
      'http://localhost/api/live/NOLATE/init',
      { method: 'POST', headers: { Cookie: `qp_session=${host.cookie}` } },
      env
    );

    const hostWs = await connectWs('/ws/live/NOLATE', `qp_session=${host.cookie}`);
    const earlyGuest = await guestJoin('NOLATE', 'EarlyBird');
    const lateGuest = await guestJoin('NOLATE', 'LateComer');

    const earlyWs = await connectWs('/ws/live/NOLATE', `qp_guest=${earlyGuest.cookie}`);
    await earlyWs.sendJson({ type: 'join', displayName: 'EarlyBird' });

    await hostWs.sendJson({ type: 'host_start' });

    // Early participant drops and reconnects -> allowed!
    await earlyWs.closeClient(1000, 'Network drop');
    const earlyReconnect = await connectWs('/ws/live/NOLATE', `qp_guest=${earlyGuest.cookie}`);
    const catchUpMsgs = earlyReconnect.drainJson<LiveServerMessage>();
    expect(catchUpMsgs.some((m) => m.type === 'question_push')).toBe(true);

    // Late newcomer blocked both at ticket endpoint and direct cookie WS upgrade
    const lateTicketRes = await app.request(
      'http://localhost/api/live/NOLATE/ticket',
      { method: 'POST', headers: { Cookie: `qp_guest=${lateGuest.cookie}` } },
      env
    );
    expect(lateTicketRes.status).toBe(403);

    const lateWs = await connectWs('/ws/live/NOLATE', `qp_guest=${lateGuest.cookie}`);
    const lateErr = lateWs
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'error');
    expect(lateErr).toMatchObject({ type: 'error', code: 'LATE_JOIN_DISABLED' });
    expect(lateWs.readyState).toBe(3);
  });

  it('survives Durable Object hibernation, supports host reconnect, and enables co-host token handoff', async () => {
    const host = await loginLocal('host@edu.org', 'Primary Host', 'creator');
    const cohost = await loginLocal('ta@edu.org', 'Teaching Assistant', 'creator');
    const { qv1Id } = await seedLiveQuiz({
      quizId: 'qz_hib',
      creatorId: host.user.id,
      joinCode: 'HIBER1',
    });
    const student = await guestJoin('HIBER1', 'StudentA');

    const initRes = await app.request(
      'http://localhost/api/live/HIBER1/init',
      { method: 'POST', headers: { Cookie: `qp_session=${host.cookie}` } },
      env
    );
    const initJson = (await initRes.json()) as { cohostToken: string };

    const hostWs = await connectWs('/ws/live/HIBER1', `qp_session=${host.cookie}`);
    const studentWs = await connectWs('/ws/live/HIBER1', `qp_guest=${student.cookie}`);
    await studentWs.sendJson({ type: 'join', displayName: 'StudentA' });
    await hostWs.sendJson({ type: 'host_start' });

    // Host disconnects and DO hibernates (brand new LiveQuizRoom instance, zero JS heap state)
    await hostWs.closeClient(1000, 'Browser closed');
    doNs.hibernateRoom('HIBER1');

    // Host reconnects after hibernation -> catches up as host
    const hostReconnect = await connectWs('/ws/live/HIBER1', `qp_session=${host.cookie}`);
    const hostCatchUp = hostReconnect.drainJson<LiveServerMessage>();
    expect(hostCatchUp.some((m) => m.type === 'room_state' && m.isHost)).toBe(true);
    expect(hostCatchUp.some((m) => m.type === 'question_push')).toBe(true);

    // Invalid co-host token rejected
    const badCohostRes = await app.request(
      'http://localhost/api/live/HIBER1/cohost-claim',
      {
        method: 'POST',
        headers: {
          Cookie: `qp_session=${cohost.cookie}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ cohostToken: 'wrong-token-123456' }),
      },
      env
    );
    expect(badCohostRes.status).toBe(403);

    // Valid co-host claims handoff token, connects, and controls quiz after another hibernation!
    const claimRes = await app.request(
      'http://localhost/api/live/HIBER1/cohost-claim',
      {
        method: 'POST',
        headers: {
          Cookie: `qp_session=${cohost.cookie}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ cohostToken: initJson.cohostToken }),
      },
      env
    );
    expect(claimRes.status).toBe(200);
    const claimJson = (await claimRes.json()) as { wsUrl: string; isHost: boolean };
    expect(claimJson.isHost).toBe(true);

    const cohostWs = await connectWs(claimJson.wsUrl, `qp_session=${cohost.cookie}`);
    cohostWs.drainJson();
    studentWs.drainJson();

    await studentWs.sendJson({
      type: 'submit_answer',
      questionVersionId: qv1Id,
      answer: { type: 'single_mcq', optionId: 'opt_b' },
      idempotencyKey: 'idem_hib_student_1',
    });
    expect(
      studentWs.drainJson<LiveServerMessage>().some((m) => m.type === 'answer_ack' && m.accepted)
    ).toBe(true);

    // Hibernate again before co-host reveals & ends
    doNs.hibernateRoom('HIBER1');

    await cohostWs.sendJson({ type: 'host_reveal' });
    const reveal = studentWs
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'question_review');
    expect(reveal).toMatchObject({ type: 'question_review', selfScore: 2, selfRank: 1 });

    await cohostWs.sendJson({ type: 'host_end' });
    const ended = studentWs
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'quiz_ended');
    expect(ended?.type).toBe('quiz_ended');
  });

  it('caps leaderboard broadcast to Top-20 while returning personalized selfRank and selfScore beyond rank 20', async () => {
    const host = await loginLocal('host@edu.org', 'Host', 'creator');
    const { qv1Id } = await seedLiveQuiz({
      quizId: 'qz_top20',
      creatorId: host.user.id,
      joinCode: 'TOP20X',
    });

    await app.request(
      'http://localhost/api/live/TOP20X/init',
      { method: 'POST', headers: { Cookie: `qp_session=${host.cookie}` } },
      env
    );

    const hostWs = await connectWs('/ws/live/TOP20X', `qp_session=${host.cookie}`);
    const sockets: MockWebSocket[] = [];
    for (let i = 0; i < 24; i++) {
      const g = await guestJoin('TOP20X', `Player_${String(i).padStart(2, '0')}`);
      const ws = await connectWs('/ws/live/TOP20X', `qp_guest=${g.cookie}`);
      await ws.sendJson({ type: 'join', displayName: `Player_${String(i).padStart(2, '0')}` });
      sockets.push(ws);
    }

    await hostWs.sendJson({ type: 'host_start' });

    // First 21 answer correctly; last 3 answer wrong
    for (let i = 0; i < 24; i++) {
      await sockets[i]!.sendJson({
        type: 'submit_answer',
        questionVersionId: qv1Id,
        answer: { type: 'single_mcq', optionId: i < 21 ? 'opt_b' : 'opt_a' },
        idempotencyKey: `idem_top20_${i}`,
      });
      sockets[i]!.drainJson();
    }

    await hostWs.sendJson({ type: 'host_end' });

    const lastPlayerEnd = sockets[23]!
      .drainJson<LiveServerMessage>()
      .find((m) => m.type === 'quiz_ended');
    expect(lastPlayerEnd?.type).toBe('quiz_ended');
    if (lastPlayerEnd?.type === 'quiz_ended') {
      expect(lastPlayerEnd.leaderboard).toHaveLength(20);
      expect(lastPlayerEnd.selfRank).toBeGreaterThan(20);
      expect(lastPlayerEnd.selfScore).toBe(0);
    }
  });

  it('grades true_false, short_answer (case/whitespace/numeric tolerance), and numeric tolerances accurately and avoids Scunthorpe false positives', () => {
    expect(containsProfanity('Cassandra')).toBe(false);
    expect(containsProfanity('Assessment Hero')).toBe(false);
    expect(containsProfanity('f*ck')).toBe(true);
    expect(containsProfanity('a$$hole')).toBe(true);

    const tf = gradeLiveAnswer(
      {
        questionVersionId: 'qv_tf',
        orderIndex: 0,
        type: 'true_false',
        stemMd: 'Earth orbits the Sun.',
        stimulusMd: null,
        mediaAssetKey: null,
        cropAssetKey: null,
        options: [],
        answerKey: { type: 'true_false', correctBoolean: true },
        shortAnswerRules: null,
        explanationMd: null,
        marks: 1,
        negativeMarks: 0.25,
      },
      { type: 'true_false', value: true },
      DEFAULT_CONFIG
    );
    expect(tf).toEqual({ isCorrect: true, awardedMarks: 1 });

    const sa = gradeLiveAnswer(
      {
        questionVersionId: 'qv_sa',
        orderIndex: 1,
        type: 'short_answer',
        stemMd: 'Capital of France?',
        stimulusMd: null,
        mediaAssetKey: null,
        cropAssetKey: null,
        options: [],
        answerKey: { type: 'short_answer', acceptedAnswers: ['Paris'] },
        shortAnswerRules: {
          acceptedAnswers: ['Paris', 'City of Light'],
          caseSensitive: false,
          trimWhitespace: true,
          normalizeWhitespace: true,
        },
        explanationMd: null,
        marks: 3,
        negativeMarks: 0,
      },
      { type: 'short_answer', text: '   city   of   light  ' },
      DEFAULT_CONFIG
    );
    expect(sa).toEqual({ isCorrect: true, awardedMarks: 3 });

    const num = gradeLiveAnswer(
      {
        questionVersionId: 'qv_num',
        orderIndex: 2,
        type: 'numeric',
        stemMd: 'Value of pi?',
        stimulusMd: null,
        mediaAssetKey: null,
        cropAssetKey: null,
        options: [],
        answerKey: { type: 'numeric', targetValue: 3.14, tolerance: 0.01 },
        shortAnswerRules: null,
        explanationMd: null,
        marks: 2,
        negativeMarks: 0.5,
      },
      { type: 'numeric', value: 3.145 },
      DEFAULT_CONFIG
    );
    expect(num).toEqual({ isCorrect: true, awardedMarks: 2 });
  });
});
