import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Bindings } from '../src/env.js';
import { createApp } from '../src/index.js';
import { D1StorageAdapter } from '../src/adapters/storage.js';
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
      return valueEnd === -1
        ? cookie.slice(prefix.length)
        : cookie.slice(prefix.length, valueEnd);
    }
  }
  return null;
}

async function loginLocalUser(
  app: ReturnType<typeof createApp>,
  env: Bindings,
  email: string,
  role: 'creator' | 'participant' | 'admin',
  name?: string
): Promise<{ cookie: string; userId: string }> {
  const res = await app.request(
    'http://localhost/api/auth/local-dev',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, role, name }),
    },
    env
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { user: { id: string } };
  const cookie = extractCookie(res, 'qp_session');
  expect(cookie).toBeTruthy();
  return { cookie: cookie!, userId: body.user.id };
}

async function seedQuizFixture(
  db: D1Database,
  creatorId: string,
  options: { quizId?: string; joinCode?: string; mode?: 'live' | 'scheduled' | 'practice'; status?: string; durationSec?: number | null } = {}
) {
  const now = new Date().toISOString();
  const quizId = options.quizId ?? 'qz_pool_1';
  const joinCode = options.joinCode ?? 'POOL101';
  const bankId = `bnk_${quizId}`;

  await db
    .prepare(
      `INSERT INTO question_banks (id, owner_id, title, subject, is_public, created_at, updated_at)
       VALUES (?1, ?2, 'STEM Bank', 'Mathematics', 1, ?3, ?3)`
    )
    .bind(bankId, creatorId, now)
    .run();

  const questions = [
    { id: `q_${quizId}_1`, qvid: `qv_${quizId}_1`, stem: 'Derivative of $x^2$?', subject: 'Mathematics', topic: 'Calculus', diff: 'easy' },
    { id: `q_${quizId}_2`, qvid: `qv_${quizId}_2`, stem: 'Solve $2x + 4 = 10$', subject: 'Mathematics', topic: 'Algebra', diff: 'medium' },
    { id: `q_${quizId}_3`, qvid: `qv_${quizId}_3`, stem: 'Compute $\\int_0^1 x^3\\,dx$', subject: 'Mathematics', topic: 'Calculus', diff: 'hard' },
    { id: `q_${quizId}_4`, qvid: `qv_${quizId}_4`, stem: 'Unit of force?', subject: 'Physics', topic: 'Mechanics', diff: 'easy' },
  ];

  await db
    .prepare(
      `INSERT INTO quizzes (id, creator_id, title, description, mode, join_code, access_mode, config_json, duration_sec, status, published_at, created_at, updated_at)
       VALUES (?1, ?2, 'Pooled STEM Midterm', 'Stratified quiz', ?3, ?4, 'open_guest', '{}', ?5, ?6, ?7, ?7, ?7)`
    )
    .bind(
      quizId,
      creatorId,
      options.mode ?? 'scheduled',
      joinCode,
      options.durationSec === undefined ? 1800 : options.durationSec,
      options.status ?? 'published',
      now
    )
    .run();

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i]!;
    await db
      .prepare(
        `INSERT INTO questions (id, bank_id, current_version_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?4)`
      )
      .bind(q.id, bankId, q.qvid, now)
      .run();

    await db
      .prepare(
        `INSERT INTO question_versions (id, question_id, version_num, type, stem_md, options_json, difficulty, subject, topic, marks, content_hash, created_by, created_at)
         VALUES (?1, ?2, 1, 'single_mcq', ?3, '[]', ?4, ?5, ?6, 2, ?7, ?8, ?9)`
      )
      .bind(q.qvid, q.id, q.stem, q.diff, q.subject, q.topic, `hash_${q.qvid}`, creatorId, now)
      .run();

    const snap = JSON.stringify({
      id: q.qvid,
      questionId: q.id,
      type: 'single_mcq',
      stemMd: q.stem,
      difficulty: q.diff,
      subject: q.subject,
      topic: q.topic,
      marks: 2,
    });

    await db
      .prepare(
        `INSERT INTO quiz_questions (id, quiz_id, question_version_id, order_index, pool_group, snapshot_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
      )
      .bind(`qq_${quizId}_${i + 1}`, quizId, q.qvid, i, i < 2 ? 'pool_a' : 'pool_b', snap)
      .run();
  }

  return { quizId, bankId, joinCode, qvids: questions.map((q) => q.qvid) };
}

describe('Milestone 6: Analytics, Badges, Exports, Admin Moderation & Quota Telemetry', () => {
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

  it('computes pooled quiz analytics using servedCount from assigned_questions_json as denominator', async () => {
    const creator = await loginLocalUser(app, env, 'prof@edu.org', 'creator', 'Prof Ada');
    const student1 = await loginLocalUser(app, env, 's1@edu.org', 'participant', 'Alice');
    const student2 = await loginLocalUser(app, env, 's2@edu.org', 'participant', 'Bob');
    const fixture = await seedQuizFixture(db, creator.userId);
    const [qv1, qv2, qv3, qv4] = fixture.qvids;

    // Attempt 1 (submitted): served [qv1, qv2], both right -> score 4/4
    await db
      .prepare(
        `INSERT INTO attempts (id, quiz_id, user_id, display_name, assigned_questions_json, started_at, submitted_at, status, score, max_score, correct_count, incorrect_count, unanswered_count)
         VALUES ('att_1', ?1, ?2, 'Alice', ?3, '2026-12-01T10:00:00.000Z', '2026-12-01T10:10:00.000Z', 'submitted', 4, 4, 2, 0, 0)`
      )
      .bind(fixture.quizId, student1.userId, JSON.stringify([qv1, qv2]))
      .run();
    await db
      .prepare(
        `INSERT INTO attempt_answers (id, attempt_id, question_version_id, answer_json, is_correct, awarded_marks, answered_at)
         VALUES ('aa_1', 'att_1', ?1, '{"type":"single_mcq","optionId":"a"}', 1, 2, '2026-12-01T10:02:00.000Z'),
                ('aa_2', 'att_1', ?2, '{"type":"single_mcq","optionId":"b"}', 1, 2, '2026-12-01T10:06:00.000Z')`
      )
      .bind(qv1, qv2)
      .run();

    // Attempt 2 (submitted): served [qv1, qv3], qv1 right, qv3 unanswered! -> score 2/4
    await db
      .prepare(
        `INSERT INTO attempts (id, quiz_id, user_id, display_name, assigned_questions_json, started_at, submitted_at, status, score, max_score, correct_count, incorrect_count, unanswered_count)
         VALUES ('att_2', ?1, ?2, 'Bob', ?3, '2026-12-01T10:00:00.000Z', '2026-12-01T10:20:00.000Z', 'submitted', 2, 4, 1, 0, 1)`
      )
      .bind(fixture.quizId, student2.userId, JSON.stringify([qv1, qv3]))
      .run();
    await db
      .prepare(
        `INSERT INTO attempt_answers (id, attempt_id, question_version_id, answer_json, is_correct, awarded_marks, answered_at)
         VALUES ('aa_3', 'att_2', ?1, '{"type":"single_mcq","optionId":"a"}', 1, 2, '2026-12-01T10:05:00.000Z')`
      )
      .bind(qv1)
      .run();

    // Attempt 3 (timed_out): served [qv2, qv4], qv2 wrong, qv4 right -> score 2/4 (Actually 1/2 wrong)
    await db
      .prepare(
        `INSERT INTO attempts (id, quiz_id, guest_id, display_name, assigned_questions_json, started_at, submitted_at, status, score, max_score, correct_count, incorrect_count, unanswered_count)
         VALUES ('att_3', ?1, 'gst_1', 'Guest Carol', ?2, '2026-12-01T10:00:00.000Z', '2026-12-01T10:30:00.000Z', 'timed_out', 2, 4, 1, 1, 0)`
      )
      .bind(fixture.quizId, JSON.stringify([qv2, qv4]))
      .run();
    await db
      .prepare(
        `INSERT INTO attempt_answers (id, attempt_id, question_version_id, answer_json, is_correct, awarded_marks, answered_at)
         VALUES ('aa_4', 'att_3', ?1, '{"type":"single_mcq","optionId":"z"}', 0, 0, '2026-12-01T10:15:00.000Z'),
                ('aa_5', 'att_3', ?2, '{"type":"single_mcq","optionId":"c"}', 1, 2, '2026-12-01T10:25:00.000Z')`
      )
      .bind(qv2, qv4)
      .run();

    // Attempt 4 (in_progress): MUST NOT pollute completed scores or servedCount denominator
    await db
      .prepare(
        `INSERT INTO attempts (id, quiz_id, guest_id, display_name, assigned_questions_json, started_at, status, score, max_score)
         VALUES ('att_4', ?1, 'gst_2', 'In Progress Dan', ?2, '2026-12-01T10:40:00.000Z', 'in_progress', NULL, 4)`
      )
      .bind(fixture.quizId, JSON.stringify([qv1, qv2]))
      .run();

    const res = await app.request(
      `http://localhost/api/analytics/quizzes/${fixture.quizId}`,
      { headers: { Cookie: `qp_session=${creator.cookie}` } },
      env
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      totalAttempts: number;
      completedAttempts: number;
      averageScore: number;
      medianScore: number;
      minScore: number;
      maxScore: number;
      averageDurationMs: number | null;
      scoreDistribution: Array<{ label: string; count: number }>;
      questionStats: Array<{
        questionVersionId: string;
        servedCount: number;
        answeredCount: number;
        correctCount: number;
        accuracyRate: number;
        isDifficult: boolean;
      }>;
      difficultQuestions: Array<{ questionVersionId: string }>;
      topicBreakdown: Array<{ topic: string | null; attempted: number; correct: number; accuracyRate: number }>;
    };

    expect(body.totalAttempts).toBe(4);
    expect(body.completedAttempts).toBe(3);
    // Scores: [4, 2, 2] -> avg = 2.67, median = 2, min = 2, max = 4
    expect(body.averageScore).toBe(2.67);
    expect(body.medianScore).toBe(2);
    expect(body.minScore).toBe(2);
    expect(body.maxScore).toBe(4);
    // Durations: 10m, 20m, 30m -> average 20m = 1,200,000 ms
    expect(body.averageDurationMs).toBe(1_200_000);

    // Score distribution: 2 attempts at 50% (40-59%), 1 attempt at 100% (80-100%)
    const bucket40 = body.scoreDistribution.find((b) => b.label === '40–59%');
    const bucket80 = body.scoreDistribution.find((b) => b.label === '80–100%');
    expect(bucket40?.count).toBe(2);
    expect(bucket80?.count).toBe(1);

    const byId = new Map(body.questionStats.map((q) => [q.questionVersionId, q]));
    // qv1: served 2 times, answered 2, correct 2 -> 1.0 (NOT 2/3!)
    expect(byId.get(qv1!)?.servedCount).toBe(2);
    expect(byId.get(qv1!)?.answeredCount).toBe(2);
    expect(byId.get(qv1!)?.correctCount).toBe(2);
    expect(byId.get(qv1!)?.accuracyRate).toBe(1);

    // qv2: served 2 times, answered 2, correct 1 -> 0.5
    expect(byId.get(qv2!)?.servedCount).toBe(2);
    expect(byId.get(qv2!)?.correctCount).toBe(1);
    expect(byId.get(qv2!)?.accuracyRate).toBe(0.5);

    // qv3: served 1 time, answered 0, correct 0 -> 0.0 and flagged difficult
    expect(byId.get(qv3!)?.servedCount).toBe(1);
    expect(byId.get(qv3!)?.answeredCount).toBe(0);
    expect(byId.get(qv3!)?.correctCount).toBe(0);
    expect(byId.get(qv3!)?.accuracyRate).toBe(0);
    expect(byId.get(qv3!)?.isDifficult).toBe(true);
    expect(body.difficultQuestions.map((q) => q.questionVersionId)).toContain(qv3);

    // qv4: served 1 time, answered 1, correct 1 -> 1.0
    expect(byId.get(qv4!)?.servedCount).toBe(1);
    expect(byId.get(qv4!)?.accuracyRate).toBe(1);

    // Topic breakdown: Calculus (qv1 x2 + qv3 x1 = 3 served, 2 correct), Algebra (qv2 x2 = 2 served, 1 correct), Mechanics (qv4 x1 = 1 served, 1 correct)
    const calculus = body.topicBreakdown.find((t) => t.topic === 'Calculus');
    const algebra = body.topicBreakdown.find((t) => t.topic === 'Algebra');
    expect(calculus?.attempted).toBe(3);
    expect(calculus?.correct).toBe(2);
    expect(algebra?.attempted).toBe(2);
    expect(algebra?.correct).toBe(1);
  });

  it('enforces multi-tenant isolation & RBAC across analytics endpoints and supports paginated attempts', async () => {
    const creatorA = await loginLocalUser(app, env, 'a@edu.org', 'creator', 'Creator A');
    const creatorB = await loginLocalUser(app, env, 'b@edu.org', 'creator', 'Creator B');
    const participant = await loginLocalUser(app, env, 'stu@edu.org', 'participant', 'Student');
    const admin = await loginLocalUser(app, env, 'admin@edu.org', 'admin', 'Admin');

    const fixture = await seedQuizFixture(db, creatorA.userId);
    const [qv1, qv2] = fixture.qvids;

    // Seed 3 attempts + activity log warning
    await db
      .prepare(
        `INSERT INTO attempts (id, quiz_id, user_id, display_name, assigned_questions_json, started_at, submitted_at, status, score, max_score, correct_count, incorrect_count, unanswered_count)
         VALUES ('a1', ?1, ?2, 'Zoe Alpha', ?3, '2026-12-01T10:00:00.000Z', '2026-12-01T10:05:00.000Z', 'submitted', 4, 4, 2, 0, 0),
                ('a2', ?1, NULL, 'Aaron Guest', ?3, '2026-12-01T10:01:00.000Z', '2026-12-01T10:06:00.000Z', 'submitted', 2, 4, 1, 1, 0),
                ('a3', ?1, NULL, 'Molly Pending', ?3, '2026-12-01T10:02:00.000Z', NULL, 'in_progress', NULL, 4, 0, 0, 2)`
      )
      .bind(fixture.quizId, participant.userId, JSON.stringify([qv1, qv2]))
      .run();

    await db
      .prepare(
        `INSERT INTO activity_logs (id, attempt_id, event_type, duration_ms, created_at)
         VALUES ('log_1', 'a1', 'visibility_hidden', 3500, '2026-12-01T10:02:00.000Z'),
                ('log_2', 'a1', 'fullscreen_exit', NULL, '2026-12-01T10:03:00.000Z')`
      )
      .run();

    // Unauthenticated -> 401
    expect((await app.request('http://localhost/api/analytics/overview', {}, env)).status).toBe(401);
    // Participant -> 403 on creator overview and creator quiz analytics
    expect(
      (
        await app.request(
          'http://localhost/api/analytics/overview',
          { headers: { Cookie: `qp_session=${participant.cookie}` } },
          env
        )
      ).status
    ).toBe(403);
    expect(
      (
        await app.request(
          `http://localhost/api/analytics/quizzes/${fixture.quizId}`,
          { headers: { Cookie: `qp_session=${participant.cookie}` } },
          env
        )
      ).status
    ).toBe(403);

    // Creator B -> 403 on Creator A's quiz
    expect(
      (
        await app.request(
          `http://localhost/api/analytics/quizzes/${fixture.quizId}/attempts`,
          { headers: { Cookie: `qp_session=${creatorB.cookie}` } },
          env
        )
      ).status
    ).toBe(403);

    // Admin -> 200 on Creator A's quiz
    expect(
      (
        await app.request(
          `http://localhost/api/analytics/quizzes/${fixture.quizId}`,
          { headers: { Cookie: `qp_session=${admin.cookie}` } },
          env
        )
      ).status
    ).toBe(200);

    // Creator A paginated attempts with pageSize=2, sort=score desc
    const page1Res = await app.request(
      `http://localhost/api/analytics/quizzes/${fixture.quizId}/attempts?page=1&pageSize=2&sort=score&order=desc`,
      { headers: { Cookie: `qp_session=${creatorA.cookie}` } },
      env
    );
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      attempts: Array<{ id: string; displayName: string; activityWarnings: number; participantEmail: string | null }>;
      pagination: { page: number; pageSize: number; total: number; totalPages: number };
    };
    expect(page1.pagination.total).toBe(3);
    expect(page1.pagination.totalPages).toBe(2);
    expect(page1.attempts).toHaveLength(2);
    expect(page1.attempts[0]?.id).toBe('a1');
    expect(page1.attempts[0]?.activityWarnings).toBe(2);
    expect(page1.attempts[0]?.participantEmail).toBe('stu@edu.org');

    // Search + status filter
    const filteredRes = await app.request(
      `http://localhost/api/analytics/quizzes/${fixture.quizId}/attempts?status=in_progress&q=molly`,
      { headers: { Cookie: `qp_session=${creatorA.cookie}` } },
      env
    );
    const filtered = (await filteredRes.json()) as { attempts: Array<{ id: string }> };
    expect(filtered.attempts.map((a) => a.id)).toEqual(['a3']);
  });

  it('streams CSV across batches with OWASP formula-injection neutralization and exports JSON', async () => {
    const creator = await loginLocalUser(app, env, 'csv@edu.org', 'creator', 'Prof CSV');
    const fixture = await seedQuizFixture(db, creator.userId, { quizId: 'qz_csv' });
    const [qv1, qv2] = fixture.qvids;

    // Insert 105 rows (spanning >100 streaming batch) with malicious formula payloads
    const dangerousNames = [
      '=SUM(A1:A2)',
      "+cmd|' /C calc'!A0",
      '-1+1',
      '@evil_macro',
      '\t=IMPORTXML("http://bad")',
      'Normal, "Quoted" Student',
    ];

    const stmts: D1PreparedStatement[] = [];
    for (let i = 0; i < 105; i++) {
      const displayName =
        i < dangerousNames.length ? dangerousNames[i]! : `Student ${i + 1}`;
      stmts.push(
        db
          .prepare(
            `INSERT INTO attempts (id, quiz_id, guest_id, display_name, assigned_questions_json, started_at, submitted_at, status, score, max_score, correct_count, incorrect_count, unanswered_count)
             VALUES (?1, ?2, ?3, ?4, ?5, '2026-12-01T10:00:00.000Z', '2026-12-01T10:05:00.000Z', 'submitted', 4, 4, 2, 0, 0)`
          )
          .bind(
            `att_csv_${String(i).padStart(3, '0')}`,
            fixture.quizId,
            `gst_${i}`,
            displayName,
            JSON.stringify([qv1, qv2])
          )
      );
    }
    await db.batch(stmts);

    const csvRes = await app.request(
      `http://localhost/api/analytics/quizzes/${fixture.quizId}/export?format=csv`,
      { headers: { Cookie: `qp_session=${creator.cookie}` } },
      env
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    expect(csvRes.headers.get('content-disposition')).toContain('.csv');

    const csvText = await csvRes.text();
    const lines = csvText.trim().split('\r\n');
    expect(lines).toHaveLength(106); // 1 header + 105 streamed rows
    expect(csvText).toContain("'=SUM(A1:A2)");
    expect(csvText).toContain("'+cmd|' /C calc'!A0");
    expect(csvText).toContain("'-1+1");
    expect(csvText).toContain("'@evil_macro");
    expect(csvText).toContain("'\t=IMPORTXML");
    expect(csvText).toContain('"Normal, ""Quoted"" Student"');

    const jsonRes = await app.request(
      `http://localhost/api/analytics/quizzes/${fixture.quizId}/export?format=json`,
      { headers: { Cookie: `qp_session=${creator.cookie}` } },
      env
    );
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get('content-type')).toContain('application/json');
    const jsonBody = (await jsonRes.json()) as {
      completedAttempts: number;
      attempts: Array<{ id: string }>;
    };
    expect(jsonBody.completedAttempts).toBe(105);
    expect(jsonBody.attempts).toHaveLength(105);

    const badFormat = await app.request(
      `http://localhost/api/analytics/quizzes/${fixture.quizId}/export?format=xml`,
      { headers: { Cookie: `qp_session=${creator.cookie}` } },
      env
    );
    expect(badFormat.status).toBe(400);
  });

  it('computes creator overview, student analytics (topics, trends, personal bests), and awards all badges idempotently', async () => {
    const creator = await loginLocalUser(app, env, 'creator-badges@edu.org', 'creator', 'Dr. Badge');
    const student = await loginLocalUser(app, env, 'student-badges@edu.org', 'participant', 'Scholar');
    const fixture = await seedQuizFixture(db, creator.userId, {
      quizId: 'qz_badges',
      durationSec: 1200,
    });
    const [qv1, qv2, qv3, qv4] = fixture.qvids;

    // Give student 50 questions in a bank + 10 closed live quizzes to verify bank_builder_50 and live_host_10 as well
    const now = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO question_banks (id, owner_id, title, is_public, created_at, updated_at)
         VALUES ('bnk_stu', ?1, 'My Study Bank', 0, ?2, ?2)`
      )
      .bind(student.userId, now)
      .run();

    const bankStmts: D1PreparedStatement[] = [];
    for (let i = 0; i < 50; i++) {
      bankStmts.push(
        db
          .prepare(
            `INSERT INTO questions (id, bank_id, created_at, updated_at)
             VALUES (?1, 'bnk_stu', ?2, ?2)`
          )
          .bind(`q_stu_${i}`, now)
      );
    }
    for (let i = 0; i < 10; i++) {
      bankStmts.push(
        db
          .prepare(
            `INSERT INTO quizzes (id, creator_id, title, mode, join_code, access_mode, config_json, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'live', ?4, 'open_guest', '{}', 'closed', ?5, ?5)`
          )
          .bind(`qz_live_${i}`, student.userId, `Live Session ${i}`, `LIV${100 + i}`, now)
      );
    }
    await db.batch(bankStmts);

    // Attempt 1 (earlier): 50% score, 1 correct (Algebra) + 1 wrong (Calculus)
    await db
      .prepare(
        `INSERT INTO attempts (id, quiz_id, user_id, display_name, assigned_questions_json, started_at, submitted_at, status, score, max_score, correct_count, incorrect_count, unanswered_count)
         VALUES ('stu_att_1', ?1, ?2, 'Scholar', ?3, '2026-12-01T08:00:00.000Z', '2026-12-01T08:15:00.000Z', 'submitted', 2, 4, 1, 1, 0)`
      )
      .bind(fixture.quizId, student.userId, JSON.stringify([qv2, qv3]))
      .run();
    await db
      .prepare(
        `INSERT INTO attempt_answers (id, attempt_id, question_version_id, answer_json, is_correct, awarded_marks, answered_at)
         VALUES ('saa_1', 'stu_att_1', ?1, '{"type":"single_mcq","optionId":"a"}', 0, 0, '2026-12-01T08:04:00.000Z'),
                ('saa_2', 'stu_att_1', ?2, '{"type":"single_mcq","optionId":"b"}', 1, 2, '2026-12-01T08:10:00.000Z')`
      )
      .bind(qv3, qv2)
      .run();

    // Attempt 2 (later, fast & perfect): 100% score in 3 minutes (<= 50% of 20 min) + 4 more consecutive correct answers -> 5-answer streak!
    await db
      .prepare(
        `INSERT INTO attempts (id, quiz_id, user_id, display_name, assigned_questions_json, started_at, submitted_at, status, score, max_score, correct_count, incorrect_count, unanswered_count)
         VALUES ('stu_att_2', ?1, ?2, 'Scholar', ?3, '2026-12-02T09:00:00.000Z', '2026-12-02T09:03:00.000Z', 'submitted', 8, 8, 4, 0, 0)`
      )
      .bind(fixture.quizId, student.userId, JSON.stringify([qv1, qv2, qv3, qv4]))
      .run();
    await db
      .prepare(
        `INSERT INTO attempt_answers (id, attempt_id, question_version_id, answer_json, is_correct, awarded_marks, answered_at)
         VALUES ('saa_3', 'stu_att_2', ?1, '{"type":"single_mcq","optionId":"a"}', 1, 2, '2026-12-02T09:00:30.000Z'),
                ('saa_4', 'stu_att_2', ?2, '{"type":"single_mcq","optionId":"b"}', 1, 2, '2026-12-02T09:01:10.000Z'),
                ('saa_5', 'stu_att_2', ?3, '{"type":"single_mcq","optionId":"c"}', 1, 2, '2026-12-02T09:02:00.000Z'),
                ('saa_6', 'stu_att_2', ?4, '{"type":"single_mcq","optionId":"d"}', 1, 2, '2026-12-02T09:02:50.000Z')`
      )
      .bind(qv1, qv2, qv3, qv4)
      .run();

    // Check creator overview
    const overviewRes = await app.request(
      'http://localhost/api/analytics/overview',
      { headers: { Cookie: `qp_session=${creator.cookie}` } },
      env
    );
    expect(overviewRes.status).toBe(200);
    const overview = (await overviewRes.json()) as {
      metrics: {
        totalBanks: number;
        totalQuestions: number;
        totalQuizzes: number;
        activeQuizzes: number;
        totalAttemptsReceived: number;
        completedAttemptsReceived: number;
        averageScorePct: number;
      };
      recentQuizzes: Array<{ id: string }>;
      recentBanks: Array<{ id: string }>;
    };
    expect(overview.metrics.totalBanks).toBe(1);
    expect(overview.metrics.totalQuestions).toBe(4);
    expect(overview.metrics.totalQuizzes).toBe(1);
    expect(overview.metrics.activeQuizzes).toBe(1);
    expect(overview.metrics.completedAttemptsReceived).toBe(2);
    expect(overview.metrics.averageScorePct).toBe(75);
    expect(overview.recentQuizzes).toHaveLength(1);
    expect(overview.recentBanks).toHaveLength(1);

    // Check student /me analytics & badges
    const meRes = await app.request(
      'http://localhost/api/analytics/me',
      { headers: { Cookie: `qp_session=${student.cookie}` } },
      env
    );
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as {
      summary: { completedAttempts: number; bestScorePct: number; averageScorePct: number };
      personalBests: {
        highestScorePct: number;
        longestCorrectStreak: number;
        fastestPerfectAttempt: { attemptId: string; durationMs: number } | null;
      };
      strongestTopics: Array<{ topic: string | null; accuracyRate: number }>;
      weakestTopics: Array<{ topic: string | null; accuracyRate: number }>;
      trends: Array<{ attemptId: string; percentage: number }>;
      trendDirection: string;
      badges: Array<{ badgeCode: string }>;
    };

    expect(me.summary.completedAttempts).toBe(2);
    expect(me.summary.bestScorePct).toBe(100);
    expect(me.summary.averageScorePct).toBe(75);
    expect(me.personalBests.longestCorrectStreak).toBe(5);
    expect(me.personalBests.fastestPerfectAttempt?.attemptId).toBe('stu_att_2');
    expect(me.personalBests.fastestPerfectAttempt?.durationMs).toBe(180_000);
    expect(me.trendDirection).toBe('improving');
    expect(me.trends.map((t) => t.percentage)).toEqual([50, 100]);

    // Strongest topics include Algebra & Mechanics (100%), weakest is Calculus (2/3 = 0.6667)
    expect(me.weakestTopics[0]?.topic).toBe('Calculus');
    expect(me.weakestTopics[0]?.accuracyRate).toBe(0.6667);

    const badgeCodes = new Set(me.badges.map((b) => b.badgeCode));
    expect(badgeCodes.has('first_quiz_completed')).toBe(true);
    expect(badgeCodes.has('perfect_score')).toBe(true);
    expect(badgeCodes.has('streak_5')).toBe(true);
    expect(badgeCodes.has('speed_master')).toBe(true);
    expect(badgeCodes.has('bank_builder_50')).toBe(true);
    expect(badgeCodes.has('live_host_10')).toBe(true);

    // Calling /me a second time remains idempotent
    const secondMeRes = await app.request(
      'http://localhost/api/analytics/me',
      { headers: { Cookie: `qp_session=${student.cookie}` } },
      env
    );
    expect(secondMeRes.status).toBe(200);
    const secondMe = (await secondMeRes.json()) as { badges: Array<{ badgeCode: string }> };
    expect(secondMe.badges).toHaveLength(6);
  });

  it('supports authenticated and guest abuse report submission, admin moderation, quota telemetry, and blob purge', async () => {
    const creator = await loginLocalUser(app, env, 'host@edu.org', 'creator', 'Host');
    const participant = await loginLocalUser(app, env, 'rep@edu.org', 'participant', 'Reporter');
    const admin = await loginLocalUser(app, env, 'mod@edu.org', 'admin', 'Moderator');

    const fixture = await seedQuizFixture(db, creator.userId, {
      quizId: 'qz_mod',
      joinCode: 'MOD999',
      mode: 'live',
      status: 'active',
    });

    // Guest joins quiz
    const guestJoinRes = await app.request(
      'http://localhost/api/auth/guest-join',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ joinCode: 'MOD999', displayName: 'Guest Reporter' }),
      },
      env
    );
    expect(guestJoinRes.status).toBe(200);
    const guestCookie = extractCookie(guestJoinRes, 'qp_guest')!;

    // Unauthenticated report -> 401
    expect(
      (
        await app.request(
          'http://localhost/api/admin/reports',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              targetType: 'quiz',
              targetId: fixture.quizId,
              reason: 'Spam',
            }),
          },
          env
        )
      ).status
    ).toBe(401);

    // Missing target -> 404
    expect(
      (
        await app.request(
          'http://localhost/api/admin/reports',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Cookie: `qp_session=${participant.cookie}`,
            },
            body: JSON.stringify({
              targetType: 'quiz',
              targetId: 'qz_does_not_exist',
              reason: 'Invalid',
            }),
          },
          env
        )
      ).status
    ).toBe(404);

    // Guest report via joinCode -> 201 (reporterUserId = null)
    const guestReportRes = await app.request(
      'http://localhost/api/admin/reports',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_guest=${guestCookie}`,
        },
        body: JSON.stringify({
          targetType: 'quiz',
          targetId: 'MOD999',
          reason: 'Inappropriate question wording',
        }),
      },
      env
    );
    expect(guestReportRes.status).toBe(201);
    const guestReportBody = (await guestReportRes.json()) as {
      report: { id: string; reporterUserId: string | null; targetId: string; status: string };
    };
    expect(guestReportBody.report.reporterUserId).toBeNull();
    expect(guestReportBody.report.targetId).toBe(fixture.quizId);
    expect(guestReportBody.report.status).toBe('open');

    // Authenticated user report on question bank -> 201
    const bankReportRes = await app.request(
      'http://localhost/api/admin/reports',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_session=${participant.cookie}`,
        },
        body: JSON.stringify({
          targetType: 'question_bank',
          targetId: fixture.bankId,
          reason: 'Leaked answer sheet',
          details: 'Public bank contains exam items',
        }),
      },
      env
    );
    expect(bankReportRes.status).toBe(201);

    // Non-admin blocked from admin moderation routes -> 403
    for (const path of ['/reports', '/users', '/quizzes', '/quota']) {
      const denied = await app.request(
        `http://localhost/api/admin${path}`,
        { headers: { Cookie: `qp_session=${creator.cookie}` } },
        env
      );
      expect(denied.status).toBe(403);
    }

    // Admin reads reports queue
    const reportsListRes = await app.request(
      'http://localhost/api/admin/reports?status=open',
      { headers: { Cookie: `qp_session=${admin.cookie}` } },
      env
    );
    expect(reportsListRes.status).toBe(200);
    const reportsList = (await reportsListRes.json()) as {
      reports: Array<{ id: string; targetType: string }>;
      countsByStatus: { open: number };
    };
    expect(reportsList.countsByStatus.open).toBe(2);
    expect(reportsList.reports).toHaveLength(2);

    // Admin resolves quiz report and archives quiz
    const resolveQuizReport = await app.request(
      `http://localhost/api/admin/reports/${guestReportBody.report.id}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_session=${admin.cookie}`,
        },
        body: JSON.stringify({ status: 'resolved', action: 'archive_quiz' }),
      },
      env
    );
    expect(resolveQuizReport.status).toBe(200);

    // Verify quiz is now archived via /api/admin/quizzes
    const adminQuizzesRes = await app.request(
      'http://localhost/api/admin/quizzes?status=archived',
      { headers: { Cookie: `qp_session=${admin.cookie}` } },
      env
    );
    expect(adminQuizzesRes.status).toBe(200);
    const adminQuizzes = (await adminQuizzesRes.json()) as {
      quizzes: Array<{ id: string; status: string }>;
    };
    expect(adminQuizzes.quizzes.map((q) => q.id)).toContain(fixture.quizId);

    // Admin updates quiz status directly
    const patchQuizStatus = await app.request(
      `http://localhost/api/admin/quizzes/${fixture.quizId}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_session=${admin.cookie}`,
        },
        body: JSON.stringify({ status: 'active' }),
      },
      env
    );
    expect(patchQuizStatus.status).toBe(200);

    // Admin lists users & promotes participant -> creator, prevents self-demotion
    const usersRes = await app.request(
      'http://localhost/api/admin/users?q=rep@edu.org',
      { headers: { Cookie: `qp_session=${admin.cookie}` } },
      env
    );
    expect(usersRes.status).toBe(200);
    const usersBody = (await usersRes.json()) as {
      users: Array<{ id: string; role: string }>;
    };
    expect(usersBody.users[0]?.id).toBe(participant.userId);

    const promoteRes = await app.request(
      `http://localhost/api/admin/users/${participant.userId}/role`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_session=${admin.cookie}`,
        },
        body: JSON.stringify({ role: 'creator' }),
      },
      env
    );
    expect(promoteRes.status).toBe(200);
    const promoted = (await promoteRes.json()) as { user: { role: string } };
    expect(promoted.user.role).toBe('creator');

    const selfDemoteRes = await app.request(
      `http://localhost/api/admin/users/${admin.userId}/role`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `qp_session=${admin.cookie}`,
        },
        body: JSON.stringify({ role: 'participant' }),
      },
      env
    );
    expect(selfDemoteRes.status).toBe(400);

    // Seed expired and active blobs to verify quota telemetry & purge
    const storage = new D1StorageAdapter(db);
    await storage.putObject('imports/expired.bin', new Uint8Array([1, 2, 3, 4]), {
      contentType: 'application/octet-stream',
      expiresAt: '2020-01-01T00:00:00.000Z',
    });
    await storage.putObject('crops/active.png', new Uint8Array([1, 2, 3, 4, 5, 6]), {
      contentType: 'image/png',
      expiresAt: '2099-01-01T00:00:00.000Z',
    });

    const quotaRes = await app.request(
      'http://localhost/api/admin/quota',
      { headers: { Cookie: `qp_session=${admin.cookie}` } },
      env
    );
    expect(quotaRes.status).toBe(200);
    const quotaBody = (await quotaRes.json()) as {
      d1RowsWrittenEstimate24h: number;
      d1DailyLimit: number;
      activeLiveRooms: number;
      activeQuizzes: number;
      storedBlobCount: number;
      storedBlobBytes: number;
      expiredBlobCount: number;
      r2Enabled: boolean;
      warningLevel: string;
      warnings: string[];
    };
    expect(quotaBody.d1DailyLimit).toBe(100_000);
    expect(quotaBody.d1RowsWrittenEstimate24h).toBeGreaterThan(0);
    expect(quotaBody.activeLiveRooms).toBe(1);
    expect(quotaBody.activeQuizzes).toBe(1);
    expect(quotaBody.storedBlobCount).toBe(2);
    expect(quotaBody.storedBlobBytes).toBe(10);
    expect(quotaBody.expiredBlobCount).toBe(1);
    expect(quotaBody.r2Enabled).toBe(false);
    expect(quotaBody.warningLevel).toBe('warning');
    expect(quotaBody.warnings.length).toBeGreaterThan(0);

    const purgeRes = await app.request(
      'http://localhost/api/admin/blobs/purge',
      {
        method: 'POST',
        headers: { Cookie: `qp_session=${admin.cookie}` },
      },
      env
    );
    expect(purgeRes.status).toBe(200);
    const purgeBody = (await purgeRes.json()) as { purgedCount: number };
    expect(purgeBody.purgedCount).toBe(1);
    expect(await storage.getObject('crops/active.png')).not.toBeNull();
  });
});
