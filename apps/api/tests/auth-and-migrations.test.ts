import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createQuestionSchema,
  createQuizSchema,
  liveClientMessageSchema,
} from '@quizpilot/shared';
import type { Bindings } from '../src/env.js';
import { createApp } from '../src/index.js';
import { D1StorageAdapter } from '../src/adapters/storage.js';
import {
  createSignedToken,
  sha256Hex,
  verifySignedToken,
} from '../src/lib/crypto.js';
import { clearRateLimitBuckets } from '../src/middleware/rateLimit.js';
import { SqliteD1Database } from './helpers/d1-shim.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = readFileSync(
  resolve(__dirname, '../migrations/0001_init.sql'),
  'utf-8'
);

function createTestEnv(
  db: D1Database,
  overrides: Partial<Bindings> = {}
): Bindings {
  return {
    DB: db,
    LIVE_QUIZ_ROOM: {} as DurableObjectNamespace,
    ENVIRONMENT: 'local',
    APP_ORIGIN: 'http://localhost:5173',
    SESSION_SECRET: 'test-session-secret-with-32-chars-minimum',
    ...overrides,
  };
}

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
      return valueEnd === -1 ? cookie.slice(prefix.length) : cookie.slice(prefix.length, valueEnd);
    }
  }
  return null;
}

describe('Milestone 1: D1 Schema, StorageAdapter, Auth, RBAC & Rate Limit', () => {
  let db: SqliteD1Database;
  let env: Bindings;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    clearRateLimitBuckets();
    db = new SqliteD1Database();
    await db.exec(MIGRATION_SQL);
    env = createTestEnv(db);
    app = createApp();
  });

  it('applies 0001_init.sql cleanly with all milestone tables', async () => {
    const result = await db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`
      )
      .all<{ name: string }>();

    const tableNames = new Set(result.results.map((r) => r.name));
    const expectedTables = [
      'users',
      'oauth_accounts',
      'sessions',
      'magic_link_tokens',
      'ai_provider_configs',
      'asset_blobs',
      'question_banks',
      'import_batches',
      'import_files',
      'question_groups',
      'questions',
      'question_versions',
      'quizzes',
      'quiz_questions',
      'quiz_roster',
      'attempts',
      'attempt_answers',
      'activity_logs',
      'user_badges',
      'abuse_reports',
    ];

    for (const table of expectedTables) {
      expect(tableNames.has(table)).toBe(true);
    }
  });

  it('stores, reads, deletes, and purges expired blobs via D1StorageAdapter', async () => {
    const storage = new D1StorageAdapter(db);
    expect(storage.backend).toBe('d1');

    const payload = new Uint8Array([1, 2, 3, 4, 5]);
    await storage.putObject('imports/test-diagram.png', payload, {
      contentType: 'image/png',
      expiresAt: '2099-01-01T00:00:00.000Z',
    });

    const loaded = await storage.getObject('imports/test-diagram.png');
    expect(loaded).not.toBeNull();
    expect(loaded?.metadata.contentType).toBe('image/png');
    expect(Array.from(loaded?.data ?? [])).toEqual([1, 2, 3, 4, 5]);

    await storage.putObject('imports/expired.png', payload, {
      contentType: 'image/png',
      expiresAt: '2020-01-01T00:00:00.000Z',
    });

    const purged = await storage.purgeExpired('2025-01-01T00:00:00.000Z');
    expect(purged).toBe(1);
    expect(await storage.getObject('imports/expired.png')).toBeNull();
    expect(await storage.getObject('imports/test-diagram.png')).not.toBeNull();

    await storage.deleteObject('imports/test-diagram.png');
    expect(await storage.getObject('imports/test-diagram.png')).toBeNull();
  });

  it('signs and verifies HMAC-SHA256 tokens and rejects tampering or expiry', async () => {
    const secret = 'test-hmac-secret-at-least-32-bytes-long';
    const token = await createSignedToken(secret, {
      uid: 'usr_123',
      exp: Date.now() + 60_000,
    });

    const verified = await verifySignedToken<{ uid: string; exp: number }>(secret, token);
    expect(verified?.uid).toBe('usr_123');

    const tampered = `${token.slice(0, -2)}AA`;
    expect(await verifySignedToken(secret, tampered)).toBeNull();
    expect(await verifySignedToken('wrong-secret-at-least-32-bytes-long', token)).toBeNull();

    const expiredToken = await createSignedToken(secret, {
      uid: 'usr_123',
      exp: Date.now() - 1_000,
    });
    expect(await verifySignedToken(secret, expiredToken)).toBeNull();
  });

  it('returns healthy status from /api/health', async () => {
    const res = await app.request('http://localhost/api/health', {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; storageBackend: string };
    expect(body.ok).toBe(true);
    expect(body.storageBackend).toBe('d1');
  });

  it('supports local-dev login, HttpOnly cookie sessions, logout revocation, and blocks non-local', async () => {
    const prodEnv = createTestEnv(db, { ENVIRONMENT: 'production' });
    const blockedRes = await app.request(
      'http://localhost/api/auth/local-dev',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'a@b.com', role: 'creator' }),
      },
      prodEnv
    );
    expect(blockedRes.status).toBe(403);

    const loginRes = await app.request(
      'http://localhost/api/auth/local-dev',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'creator@quizpilot.local',
          name: 'Dr. Euler',
          role: 'creator',
        }),
      },
      env
    );
    expect(loginRes.status).toBe(200);

    const cookie = extractCookie(loginRes, 'qp_session');
    expect(cookie).toBeTruthy();

    const meRes = await app.request(
      'http://localhost/api/auth/me',
      {
        headers: { Cookie: `qp_session=${cookie}` },
      },
      env
    );
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as {
      actor: { email: string; role: string } | null;
    };
    expect(meJson.actor?.email).toBe('creator@quizpilot.local');
    expect(meJson.actor?.role).toBe('creator');

    // Tampered cookie is rejected
    const tamperedCookie = `${cookie!.slice(0, -3)}xyz`;
    const tamperedMe = await app.request(
      'http://localhost/api/auth/me',
      { headers: { Cookie: `qp_session=${tamperedCookie}` } },
      env
    );
    const tamperedJson = (await tamperedMe.json()) as { actor: unknown };
    expect(tamperedJson.actor).toBeNull();

    // Logout revokes session in D1
    const logoutRes = await app.request(
      'http://localhost/api/auth/logout',
      {
        method: 'POST',
        headers: { Cookie: `qp_session=${cookie}` },
      },
      env
    );
    expect(logoutRes.status).toBe(200);

    const afterLogoutMe = await app.request(
      'http://localhost/api/auth/me',
      { headers: { Cookie: `qp_session=${cookie}` } },
      env
    );
    const afterLogoutJson = (await afterLogoutMe.json()) as { actor: unknown };
    expect(afterLogoutJson.actor).toBeNull();
  });

  it('issues single-use magic links in local preview mode and rejects replay', async () => {
    const reqRes = await app.request(
      'http://localhost/api/auth/magic-link/request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'prof@example.edu' }),
      },
      env
    );
    expect(reqRes.status).toBe(200);
    const reqBody = (await reqRes.json()) as {
      mode: string;
      previewToken: string;
    };
    expect(reqBody.mode).toBe('local_preview');
    expect(reqBody.previewToken).toBeTruthy();

    const verifyRes = await app.request(
      'http://localhost/api/auth/magic-link/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: reqBody.previewToken }),
      },
      env
    );
    expect(verifyRes.status).toBe(200);
    expect(extractCookie(verifyRes, 'qp_session')).toBeTruthy();

    const replayRes = await app.request(
      'http://localhost/api/auth/magic-link/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: reqBody.previewToken }),
      },
      env
    );
    expect(replayRes.status).toBe(400);
  });

  it('enforces RBAC across unauthenticated, guest, participant, creator, and admin roles', async () => {
    // Unauthenticated -> 401
    expect(
      (await app.request('http://localhost/api/banks', {}, env)).status
    ).toBe(401);

    // Participant -> 403 on creator routes, 403 on admin routes
    const partLogin = await app.request(
      'http://localhost/api/auth/local-dev',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'student@edu.org', role: 'participant' }),
      },
      env
    );
    const partCookie = extractCookie(partLogin, 'qp_session')!;

    expect(
      (
        await app.request(
          'http://localhost/api/banks',
          { headers: { Cookie: `qp_session=${partCookie}` } },
          env
        )
      ).status
    ).toBe(403);
    expect(
      (
        await app.request(
          'http://localhost/api/admin/quota',
          { headers: { Cookie: `qp_session=${partCookie}` } },
          env
        )
      ).status
    ).toBe(403);
    expect(
      (
        await app.request(
          'http://localhost/api/attempts/stub',
          { headers: { Cookie: `qp_session=${partCookie}` } },
          env
        )
      ).status
    ).toBe(404);

    // Creator -> passes creator RBAC (200 on /banks and /ai/config), 403 on /admin
    const creatorLogin = await app.request(
      'http://localhost/api/auth/local-dev',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'teach@edu.org', role: 'creator' }),
      },
      env
    );
    const creatorCookie = extractCookie(creatorLogin, 'qp_session')!;

    expect(
      (
        await app.request(
          'http://localhost/api/banks',
          { headers: { Cookie: `qp_session=${creatorCookie}` } },
          env
        )
      ).status
    ).toBe(200);
    expect(
      (
        await app.request(
          'http://localhost/api/ai/config',
          { headers: { Cookie: `qp_session=${creatorCookie}` } },
          env
        )
      ).status
    ).toBe(200);
    expect(
      (
        await app.request(
          'http://localhost/api/admin/quota',
          { headers: { Cookie: `qp_session=${creatorCookie}` } },
          env
        )
      ).status
    ).toBe(403);

    // Admin -> passes /admin RBAC
    const adminLogin = await app.request(
      'http://localhost/api/auth/local-dev',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@edu.org', role: 'admin' }),
      },
      env
    );
    const adminCookie = extractCookie(adminLogin, 'qp_session')!;

    expect(
      (
        await app.request(
          'http://localhost/api/admin/quota',
          { headers: { Cookie: `qp_session=${adminCookie}` } },
          env
        )
      ).status
    ).toBe(200);
  });

  it('handles guest join for open, passcode, and roster-verified quizzes', async () => {
    const now = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO users (id, email, name, role, created_at, updated_at)
         VALUES ('usr_1', 'host@edu.org', 'Host', 'creator', ?1, ?1)`
      )
      .bind(now)
      .run();

    const passHash = await sha256Hex('SECRET42');
    await db
      .prepare(
        `INSERT INTO quizzes (id, creator_id, title, mode, join_code, passcode_hash, access_mode, config_json, status, created_at, updated_at)
         VALUES ('qz_pass', 'usr_1', 'Physics Midterm', 'live', 'PHY101', ?1, 'passcode', '{}', 'active', ?2, ?2)`
      )
      .bind(passHash, now)
      .run();

    const wrongPass = await app.request(
      'http://localhost/api/auth/guest-join',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          joinCode: 'phy101',
          displayName: 'Newton',
          passcode: 'WRONG',
        }),
      },
      env
    );
    expect(wrongPass.status).toBe(403);

    const okJoin = await app.request(
      'http://localhost/api/auth/guest-join',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          joinCode: 'phy101',
          displayName: 'Newton',
          passcode: 'SECRET42',
        }),
      },
      env
    );
    expect(okJoin.status).toBe(200);
    const guestCookie = extractCookie(okJoin, 'qp_guest');
    expect(guestCookie).toBeTruthy();

    // Guest cannot access creator endpoints (403)
    expect(
      (
        await app.request(
          'http://localhost/api/banks',
          { headers: { Cookie: `qp_guest=${guestCookie}` } },
          env
        )
      ).status
    ).toBe(403);

    // Guest can access attempt/live actor-scoped endpoints (passes RBAC, 404 for unknown code)
    expect(
      (
        await app.request(
          'http://localhost/api/live/UNKNOWN/state',
          { headers: { Cookie: `qp_guest=${guestCookie}` } },
          env
        )
      ).status
    ).toBe(404);

    // Open guest quiz
    await db
      .prepare(
        `INSERT INTO quizzes (id, creator_id, title, mode, join_code, access_mode, config_json, status, created_at, updated_at)
         VALUES ('qz_open', 'usr_1', 'Open Trivia', 'practice', 'OPEN99', 'open_guest', '{}', 'published', ?1, ?1)`
      )
      .bind(now)
      .run();

    const openRes = await app.request(
      'http://localhost/api/auth/guest-join',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ joinCode: 'OPEN99', displayName: 'Euler' }),
      },
      env
    );
    expect(openRes.status).toBe(200);

    // Roster-verified quiz
    await db
      .prepare(
        `INSERT INTO quizzes (id, creator_id, title, mode, join_code, access_mode, config_json, status, created_at, updated_at)
         VALUES ('qz_roster', 'usr_1', 'CS101 Exam', 'scheduled', 'CS101X', 'roster_verified', '{}', 'published', ?1, ?1)`
      )
      .bind(now)
      .run();
    await db
      .prepare(
        `INSERT INTO quiz_roster (id, quiz_id, identifier, display_name, max_attempts)
         VALUES ('rst_1', 'qz_roster', 'STU-007', 'Grace Hopper', 1)`
      )
      .run();

    const notOnRoster = await app.request(
      'http://localhost/api/auth/guest-join',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          joinCode: 'CS101X',
          displayName: 'Guest',
          identifier: 'STU-999',
        }),
      },
      env
    );
    expect(notOnRoster.status).toBe(403);

    const onRoster = await app.request(
      'http://localhost/api/auth/guest-join',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          joinCode: 'CS101X',
          displayName: 'Grace Hopper',
          identifier: 'stu-007',
        }),
      },
      env
    );
    expect(onRoster.status).toBe(200);
  });

  it('rate limits repeated auth attempts per IP', async () => {
    for (let i = 0; i < 30; i++) {
      const res = await app.request(
        'http://localhost/api/auth/local-dev',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': '203.0.113.9',
          },
          body: JSON.stringify({ email: 'rate@test.local', role: 'creator' }),
        },
        env
      );
      expect(res.status).toBe(200);
    }

    const throttled = await app.request(
      'http://localhost/api/auth/local-dev',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '203.0.113.9',
        },
        body: JSON.stringify({ email: 'rate@test.local', role: 'creator' }),
      },
      env
    );
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get('Retry-After')).toBeTruthy();
  });

  it('validates shared Zod schemas cleanly', () => {
    const q = createQuestionSchema.parse({
      type: 'single_mcq',
      stemMd: 'What is $2+2$?',
      options: [
        { id: 'a', textMd: '3' },
        { id: 'b', textMd: '4' },
      ],
      answerKey: { type: 'single_mcq', correctOptionId: 'b' },
    });
    expect(q.marks).toBe(1);

    const quiz = createQuizSchema.parse({
      title: 'Calculus Quiz',
      mode: 'scheduled',
      durationSec: 1800,
    });
    expect(quiz.resultsReleaseMode).toBe('immediate');

    const msg = liveClientMessageSchema.parse({
      type: 'submit_answer',
      questionVersionId: 'qv_1',
      answer: { type: 'true_false', value: true },
      idempotencyKey: 'key_12345678',
    });
    expect(msg.type).toBe('submit_answer');
  });
});
