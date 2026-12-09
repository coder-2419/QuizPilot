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
      return valueEnd === -1 ? cookie.slice(prefix.length) : cookie.slice(prefix.length, valueEnd);
    }
  }
  return null;
}

async function loginAs(
  app: ReturnType<typeof createApp>,
  env: Bindings,
  email: string,
  role: 'creator' | 'participant' | 'admin',
  name?: string
): Promise<string> {
  const res = await app.request(
    'http://localhost/api/auth/local-dev',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': `10.0.0.${Math.floor(Math.random() * 200) + 1}`,
      },
      body: JSON.stringify({ email, role, name }),
    },
    env
  );
  expect(res.status).toBe(200);
  const cookie = extractCookie(res, 'qp_session');
  expect(cookie).toBeTruthy();
  return `qp_session=${cookie}`;
}

describe('Milestone 2: Question Banks, Quizzes, Snapshots, Attempts & Grading', () => {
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

  it('supports bank CRUD, immutable question_versions, 320+ search/filter pagination, bulk actions, duplicates & CSV/JSON export', async () => {
    const creatorCookie = await loginAs(app, env, 'creator1@edu.org', 'creator', 'Prof. Gauss');
    const studentCookie = await loginAs(app, env, 'student1@edu.org', 'participant', 'Ada');

    // Participant blocked from banks
    const blocked = await app.request(
      'http://localhost/api/banks',
      { headers: { Cookie: studentCookie } },
      env
    );
    expect(blocked.status).toBe(403);

    // Create bank
    const createBankRes = await app.request(
      'http://localhost/api/banks',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          title: 'Calculus & Physics Master Bank',
          subject: 'Mathematics',
          description: 'Core university bank',
          isPublic: false,
        }),
      },
      env
    );
    expect(createBankRes.status).toBe(201);
    const { bank } = (await createBankRes.json()) as { bank: { id: string } };

    // Create question group (reading/diagram stimulus)
    const createGroupRes = await app.request(
      `http://localhost/api/banks/${bank.id}/groups`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          title: 'Passage A: Kinematics',
          stimulusMd: 'A projectile is launched at $v_0 = 20\\text{ m/s}$ and angle $30^\\circ$.',
        }),
      },
      env
    );
    expect(createGroupRes.status).toBe(201);
    const { group } = (await createGroupRes.json()) as { group: { id: string } };

    // Create question v1 and update to v2 (immutable version history)
    const createQRes = await app.request(
      `http://localhost/api/banks/${bank.id}/questions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          groupId: group.id,
          type: 'single_mcq',
          stemMd: '=SUM(1,2) What is horizontal velocity?',
          options: [
            { id: 'a', textMd: '10 m/s' },
            { id: 'b', textMd: '17.32 m/s' },
          ],
          answerKey: { type: 'single_mcq', correctOptionId: 'b' },
          difficulty: 'medium',
          subject: 'Physics',
          topic: 'Kinematics',
          marks: 4,
          negativeMarks: 1,
        }),
      },
      env
    );
    expect(createQRes.status).toBe(201);
    const { question: q1 } = (await createQRes.json()) as {
      question: { id: string; currentVersionId: string };
    };

    const patchQRes = await app.request(
      `http://localhost/api/banks/${bank.id}/questions/${q1.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          stemMd: '=SUM(1,2) What is the initial horizontal velocity component?',
          difficulty: 'hard',
        }),
      },
      env
    );
    expect(patchQRes.status).toBe(200);
    const { question: q1Updated } = (await patchQRes.json()) as {
      question: { currentVersionId: string; currentVersion: { versionNum: number } };
    };
    expect(q1Updated.currentVersionId).not.toBe(q1.currentVersionId);
    expect(q1Updated.currentVersion.versionNum).toBe(2);

    const historyRes = await app.request(
      `http://localhost/api/banks/${bank.id}/questions/${q1.id}/versions`,
      { headers: { Cookie: creatorCookie } },
      env
    );
    expect(historyRes.status).toBe(200);
    const historyBody = (await historyRes.json()) as {
      versions: Array<{ id: string; versionNum: number; difficulty: string }>;
    };
    expect(historyBody.versions.length).toBe(2);
    expect(historyBody.versions[0]!.versionNum).toBe(2);
    expect(historyBody.versions[1]!.difficulty).toBe('medium');

    // Restore v1 -> creates immutable v3
    const restoreRes = await app.request(
      `http://localhost/api/banks/${bank.id}/questions/${q1.id}/versions/${q1.currentVersionId}/restore`,
      { method: 'POST', headers: { Cookie: creatorCookie } },
      env
    );
    expect(restoreRes.status).toBe(200);
    const restoredJson = (await restoreRes.json()) as {
      question: { currentVersion: { versionNum: number; difficulty: string } };
    };
    expect(restoredJson.question.currentVersion.versionNum).toBe(3);
    expect(restoredJson.question.currentVersion.difficulty).toBe('medium');

    // Bulk import 320 questions via JSON import endpoint
    const bulkQuestions = Array.from({ length: 320 }, (_, idx) => ({
      type: idx % 2 === 0 ? 'single_mcq' : 'numeric',
      stemMd:
        idx === 0
          ? '=SUM(1,2) What is horizontal velocity?'
          : idx === 1
            ? 'Calculate kinetic energy of 4 kg mass moving at 5 m/s in Joules.'
            : idx === 2
              ? 'Calculate kinetic energy of 4kg mass moving at 5m/s in Joules!'
              : `Synthetic question #${idx} on ${idx % 3 === 0 ? 'Integrals' : 'Derivatives'}`,
      options:
        idx % 2 === 0
          ? [
              { id: 'a', textMd: '10 m/s' },
              { id: 'b', textMd: '17.32 m/s' },
            ]
          : [],
      answerKey:
        idx % 2 === 0
          ? { type: 'single_mcq', correctOptionId: 'b' }
          : { type: 'numeric', targetValue: 50, tolerance: 0.5 },
      difficulty: idx % 5 === 0 ? 'hard' : 'easy',
      subject: idx % 4 === 0 ? 'Physics' : 'Mathematics',
      topic: idx % 3 === 0 ? 'Integrals' : 'Derivatives',
      marks: 2,
      negativeMarks: 0,
    }));

    const importRes = await app.request(
      `http://localhost/api/banks/${bank.id}/import`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({ format: 'json', questions: bulkQuestions }),
      },
      env
    );
    expect(importRes.status).toBe(201);
    const importJson = (await importRes.json()) as {
      importedCount: number;
      questionIds: string[];
    };
    expect(importJson.importedCount).toBe(320);

    // Search & pagination across 321 questions
    const searchRes = await app.request(
      `http://localhost/api/banks/${bank.id}/questions?subject=Physics&difficulty=hard&type=single_mcq&q=Integrals&page=1&pageSize=25`,
      { headers: { Cookie: creatorCookie } },
      env
    );
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as {
      items: Array<{ id: string }>;
      total: number;
      pageSize: number;
      totalPages: number;
    };
    expect(searchJson.total).toBeGreaterThan(0);
    expect(searchJson.items.length).toBeLessThanOrEqual(25);

    const page2Res = await app.request(
      `http://localhost/api/banks/${bank.id}/questions?page=2&pageSize=100`,
      { headers: { Cookie: creatorCookie } },
      env
    );
    const page2Json = (await page2Res.json()) as {
      items: Array<{ id: string }>;
      total: number;
      totalPages: number;
    };
    expect(page2Json.total).toBe(321);
    expect(page2Json.totalPages).toBe(4);
    expect(page2Json.items.length).toBe(100);

    // Bulk metadata update + delete
    const targetIds = importJson.questionIds.slice(10, 13);
    const bulkUpdateRes = await app.request(
      `http://localhost/api/banks/${bank.id}/questions/bulk`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          action: 'update_metadata',
          questionIds: targetIds,
          patch: { topic: 'Vector Calculus', marks: 5 },
        }),
      },
      env
    );
    expect(bulkUpdateRes.status).toBe(200);
    expect(((await bulkUpdateRes.json()) as { affectedCount: number }).affectedCount).toBe(3);

    // Duplicate scan detects both exact hash and near-duplicate n-gram match
    const dupRes = await app.request(
      `http://localhost/api/banks/${bank.id}/duplicates`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({ similarityThreshold: 0.72 }),
      },
      env
    );
    expect(dupRes.status).toBe(200);
    const dupJson = (await dupRes.json()) as {
      totalScanned: number;
      exactCount: number;
      nearCount: number;
      matches: Array<{ reason: string; similarity: number }>;
    };
    expect(dupJson.totalScanned).toBe(321);
    expect(dupJson.exactCount).toBeGreaterThanOrEqual(1);
    expect(dupJson.matches.some((m) => m.reason === 'ngram_similarity')).toBe(true);

    // CSV export neutralizes formula injection (=SUM...)
    const csvExportRes = await app.request(
      `http://localhost/api/banks/${bank.id}/export?format=csv`,
      { headers: { Cookie: creatorCookie } },
      env
    );
    expect(csvExportRes.status).toBe(200);
    const csvText = await csvExportRes.text();
    expect(csvText).toContain("'=SUM(1,2)");

    // CSV import roundtrip into a second bank
    const bank2Res = await app.request(
      'http://localhost/api/banks',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({ title: 'CSV Import Bank' }),
      },
      env
    );
    const { bank: bank2 } = (await bank2Res.json()) as { bank: { id: string } };
    const csvImportRes = await app.request(
      `http://localhost/api/banks/${bank2.id}/import`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          format: 'csv',
          csv: [
            'type,stemMd,optionA,optionB,correctAnswer,difficulty,topic,marks,negativeMarks',
            'single_mcq,"What is 2+2?",3,4,b,easy,Arithmetic,2,0.5',
            'true_false,"Earth orbits the Sun.",,,true,easy,Astronomy,1,0',
          ].join('\n'),
        }),
      },
      env
    );
    expect(csvImportRes.status).toBe(201);
    expect(((await csvImportRes.json()) as { importedCount: number }).importedCount).toBe(2);
  });

  it('publishes immutable quiz snapshots, runs stratified pools, protects answer keys during attempts, awards badges, and supports errata regrade + manual override', async () => {
    const creatorCookie = await loginAs(app, env, 'prof@edu.org', 'creator', 'Prof. Euler');
    const studentCookie = await loginAs(app, env, 'alice@edu.org', 'participant', 'Alice');

    // Seed storage asset for cropAssetKey retrieval check
    const storage = new D1StorageAdapter(db);
    await storage.putObject('imports/diagram-q1.png', new Uint8Array([137, 80, 78, 71]), {
      contentType: 'image/png',
    });

    // Create bank & 4 questions (2 in pool 'algebra', 1 fixed short_answer, 1 fixed numeric)
    const bankRes = await app.request(
      'http://localhost/api/banks',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({ title: 'Midterm Bank', subject: 'Math' }),
      },
      env
    );
    const { bank } = (await bankRes.json()) as { bank: { id: string } };

    const createQ = async (payload: Record<string, unknown>) => {
      const r = await app.request(
        `http://localhost/api/banks/${bank.id}/questions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
          body: JSON.stringify(payload),
        },
        env
      );
      expect(r.status).toBe(201);
      return ((await r.json()) as { question: { id: string; currentVersionId: string } }).question;
    };

    const qAlg1 = await createQ({
      type: 'single_mcq',
      stemMd: 'Solve $x + 2 = 5$',
      options: [
        { id: 'a', textMd: '2' },
        { id: 'b', textMd: '3' },
        { id: 'c', textMd: '4' },
      ],
      answerKey: { type: 'single_mcq', correctOptionId: 'b' },
      cropAssetKey: 'imports/diagram-q1.png',
      marks: 4,
      negativeMarks: 1,
    });
    const qAlg2 = await createQ({
      type: 'single_mcq',
      stemMd: 'Solve $2x = 10$',
      options: [
        { id: 'a', textMd: '4' },
        { id: 'b', textMd: '5' },
      ],
      answerKey: { type: 'single_mcq', correctOptionId: 'b' },
      marks: 4,
      negativeMarks: 1,
    });
    const qShort = await createQ({
      type: 'short_answer',
      stemMd: 'Name the theorem connecting differentiation and integration.',
      answerKey: {
        type: 'short_answer',
        acceptedAnswers: ['Fundamental Theorem of Calculus'],
      },
      shortAnswerRules: {
        acceptedAnswers: ['Fundamental Theorem of Calculus'],
        caseSensitive: false,
        trimWhitespace: true,
        normalizeWhitespace: true,
      },
      explanationMd: 'See Stewart Chapter 5.',
      marks: 4,
      negativeMarks: 0,
    });

    // Create quiz with stratified pool (pick 1 of 2 algebra) + 1 fixed short answer, after_close release
    const createQuizRes = await app.request(
      'http://localhost/api/quizzes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          title: 'Midterm Assessment',
          mode: 'scheduled',
          accessMode: 'roster_verified',
          durationSec: 1800,
          resultsReleaseMode: 'after_close',
          config: {
            shuffleQuestions: true,
            shuffleOptions: true,
            allowNavigation: true,
            allowMarkForReview: true,
            showCalculator: true,
            requireFullscreen: false,
            negativeMarkingFloorZero: true,
            partialCreditEnabled: true,
            lateJoinAllowed: true,
            profanityFilterEnabled: true,
            pools: [{ poolGroup: 'algebra', label: 'Algebra Pool', count: 1 }],
          },
          questionItems: [
            { questionId: qAlg1.id, poolGroup: 'algebra' },
            { questionId: qAlg2.id, poolGroup: 'algebra' },
            { questionId: qShort.id, poolGroup: null },
          ],
        }),
      },
      env
    );
    expect(createQuizRes.status).toBe(201);
    const { quiz } = (await createQuizRes.json()) as {
      quiz: { id: string; joinCode: string; status: string };
    };
    expect(quiz.joinCode).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    expect(quiz.status).toBe('draft');

    // Upload roster CSV
    const rosterRes = await app.request(
      `http://localhost/api/quizzes/${quiz.id}/roster`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          csv: 'identifier,displayName,maxAttempts\nalice@edu.org,Alice,1\nbob@edu.org,Bob,2',
        }),
      },
      env
    );
    expect(rosterRes.status).toBe(200);

    // Publish quiz (pins snapshots)
    const pubRes = await app.request(
      `http://localhost/api/quizzes/${quiz.id}/publish`,
      { method: 'POST', headers: { Cookie: creatorCookie } },
      env
    );
    expect(pubRes.status).toBe(200);
    const pubJson = (await pubRes.json()) as {
      quiz: { status: string };
      snapshots: Array<{ questionVersionId: string; snapshot: { stemMd: string } }>;
    };
    expect(pubJson.quiz.status).toBe('published');
    expect(pubJson.snapshots.length).toBe(3);

    // Edit qShort in the bank AFTER publish -> published snapshot MUST remain immutable!
    await app.request(
      `http://localhost/api/banks/${bank.id}/questions/${qShort.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({ stemMd: 'MUTATED BANK STEM SHOULD NOT APPEAR IN QUIZ' }),
      },
      env
    );

    // Non-roster student cannot start
    const intruderCookie = await loginAs(app, env, 'mallory@edu.org', 'participant', 'Mallory');
    const intruderStart = await app.request(
      'http://localhost/api/attempts/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: intruderCookie },
        body: JSON.stringify({ quizId: quiz.id }),
      },
      env
    );
    expect(intruderStart.status).toBe(403);

    // Alice starts attempt
    const startRes = await app.request(
      'http://localhost/api/attempts/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: studentCookie },
        body: JSON.stringify({ quizId: quiz.id }),
      },
      env
    );
    expect(startRes.status).toBe(201);
    const startJson = (await startRes.json()) as {
      attempt: {
        id: string;
        assignedQuestionIds: string[];
        optionOrders: Record<string, string[]>;
        serverDeadlineAt: string;
      };
      questions: Array<Record<string, unknown>>;
      serverNowMs: number;
      serverDeadlineAt: string;
    };

    expect(startJson.serverNowMs).toBeGreaterThan(0);
    expect(startJson.serverDeadlineAt).toBeTruthy();
    // 1 from algebra pool + 1 fixed short answer = 2 assigned questions
    expect(startJson.attempt.assignedQuestionIds.length).toBe(2);
    expect(startJson.questions.length).toBe(2);

    // STRICT CHECK: NO answerKey, shortAnswerRules, or explanationMd leaked!
    for (const pq of startJson.questions) {
      expect(pq.answerKey).toBeUndefined();
      expect(pq.shortAnswerRules).toBeUndefined();
      expect(pq.explanationMd).toBeUndefined();
      expect(String(pq.stemMd)).not.toContain('MUTATED BANK STEM');
    }

    // Resuming returns same attempt and same assigned questions
    const resumeRes = await app.request(
      'http://localhost/api/attempts/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: studentCookie },
        body: JSON.stringify({ quizId: quiz.id }),
      },
      env
    );
    expect(resumeRes.status).toBe(200);
    const resumeJson = (await resumeRes.json()) as {
      resumed: boolean;
      attempt: { id: string; assignedQuestionIds: string[] };
    };
    expect(resumeJson.resumed).toBe(true);
    expect(resumeJson.attempt.id).toBe(startJson.attempt.id);
    expect(resumeJson.attempt.assignedQuestionIds).toEqual(
      startJson.attempt.assignedQuestionIds
    );

    // Check asset retrieval for cropAssetKey if qAlg1 was sampled, or test direct
    if (startJson.questions.some((q) => q.cropAssetKey === 'imports/diagram-q1.png')) {
      const assetRes = await app.request(
        `http://localhost/api/attempts/${startJson.attempt.id}/assets?key=${encodeURIComponent('imports/diagram-q1.png')}`,
        { headers: { Cookie: studentCookie } },
        env
      );
      expect(assetRes.status).toBe(200);
      expect(assetRes.headers.get('content-type')).toBe('image/png');
    }

    // Log advisory activity telemetry
    const actRes = await app.request(
      `http://localhost/api/attempts/${startJson.attempt.id}/activity`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: studentCookie },
        body: JSON.stringify({ eventType: 'visibility_hidden', durationMs: 1200 }),
      },
      env
    );
    expect(actRes.status).toBe(201);

    // Upsert answers idempotently (right algebra answer, wrong short answer initially)
    const algQid = startJson.attempt.assignedQuestionIds.find(
      (id) => id !== qShort.currentVersionId
    )!;
    const upsert1 = await app.request(
      `http://localhost/api/attempts/${startJson.attempt.id}/answers`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: studentCookie },
        body: JSON.stringify({
          answers: [
            { questionVersionId: algQid, answer: { type: 'single_mcq', optionId: 'a' } },
          ],
        }),
      },
      env
    );
    expect(upsert1.status).toBe(200);

    // Overwrite same question answer idempotently with correct option 'b' and partial short answer
    const upsert2 = await app.request(
      `http://localhost/api/attempts/${startJson.attempt.id}/answers`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: studentCookie },
        body: JSON.stringify({
          answers: [
            { questionVersionId: algQid, answer: { type: 'single_mcq', optionId: 'b' } },
            {
              questionVersionId: qShort.currentVersionId,
              answer: { type: 'short_answer', text: 'FTC' },
            },
          ],
        }),
      },
      env
    );
    expect(upsert2.status).toBe(200);

    // Submit attempt
    const submitRes = await app.request(
      `http://localhost/api/attempts/${startJson.attempt.id}/submit`,
      { method: 'POST', headers: { Cookie: studentCookie } },
      env
    );
    expect(submitRes.status).toBe(200);
    const submitJson = (await submitRes.json()) as {
      resultsReleased: boolean;
      attempt: { score: number | null; status: string };
      newlyAwardedBadges: Array<{ badgeCode: string }>;
    };
    // after_close gating hides score while quiz is still published
    expect(submitJson.resultsReleased).toBe(false);
    expect(submitJson.attempt.score).toBeNull();
    expect(submitJson.attempt.status).toBe('submitted');
    expect(submitJson.newlyAwardedBadges.some((b) => b.badgeCode === 'first_quiz_completed')).toBe(
      true
    );

    // Gated /results endpoint hides breakdown and score until closed
    const gatedResultsRes = await app.request(
      `http://localhost/api/attempts/${startJson.attempt.id}/results`,
      { headers: { Cookie: studentCookie } },
      env
    );
    expect(gatedResultsRes.status).toBe(200);
    const gatedJson = (await gatedResultsRes.json()) as {
      resultsReleased: boolean;
      attempt: { score: number | null };
      breakdown: unknown;
    };
    expect(gatedJson.resultsReleased).toBe(false);
    expect(gatedJson.attempt.score).toBeNull();
    expect(gatedJson.breakdown).toBeNull();

    // Alice cannot start a second attempt (roster maxAttempts = 1)
    const secondAttempt = await app.request(
      'http://localhost/api/attempts/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: studentCookie },
        body: JSON.stringify({ quizId: quiz.id }),
      },
      env
    );
    expect(secondAttempt.status).toBe(403);

    // Creator performs Manual Short-Answer Override for Alice's 'FTC' answer -> full 4 marks (8/8 total -> perfect_score!)
    const overrideRes = await app.request(
      `http://localhost/api/attempts/${startJson.attempt.id}/answers/${qShort.currentVersionId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({ manualOverride: 4 }),
      },
      env
    );
    expect(overrideRes.status).toBe(200);
    const overrideJson = (await overrideRes.json()) as {
      attempt: { score: number; maxScore: number; correctCount: number };
    };
    expect(overrideJson.attempt.score).toBe(8);
    expect(overrideJson.attempt.maxScore).toBe(8);
    expect(overrideJson.attempt.correctCount).toBe(2);

    // Errata Regrade: creator changes algebra question marks from 4 -> 5, regrades all submitted attempts (preserving manual override 4!)
    const regradeRes = await app.request(
      `http://localhost/api/quizzes/${quiz.id}/regrade`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          patches: [{ questionVersionId: algQid, marks: 5 }],
        }),
      },
      env
    );
    expect(regradeRes.status).toBe(200);
    const regradeJson = (await regradeRes.json()) as {
      regradedAttempts: number;
      attempts: Array<{ score: number; maxScore: number }>;
    };
    expect(regradeJson.regradedAttempts).toBe(1);
    expect(regradeJson.attempts[0]!.score).toBe(9);
    expect(regradeJson.attempts[0]!.maxScore).toBe(9);

    // Close quiz -> unlocks gated results & explanations for Alice!
    const closeRes = await app.request(
      `http://localhost/api/quizzes/${quiz.id}/close`,
      { method: 'POST', headers: { Cookie: creatorCookie } },
      env
    );
    expect(closeRes.status).toBe(200);

    const unlockedRes = await app.request(
      `http://localhost/api/attempts/${startJson.attempt.id}/results`,
      { headers: { Cookie: studentCookie } },
      env
    );
    expect(unlockedRes.status).toBe(200);
    const unlockedJson = (await unlockedRes.json()) as {
      resultsReleased: boolean;
      attempt: { score: number; maxScore: number };
      breakdown: Array<{ explanationMd: string | null; answerKey: unknown }>;
      badges: Array<{ badgeCode: string }>;
    };
    expect(unlockedJson.resultsReleased).toBe(true);
    expect(unlockedJson.attempt.score).toBe(9);
    expect(unlockedJson.breakdown.length).toBe(2);
    expect(unlockedJson.badges.some((b) => b.badgeCode === 'perfect_score')).toBe(true);
  });

  it('enforces schedule windows, passcodes, and guest scopedQuizId rules on attempts', async () => {
    const creatorCookie = await loginAs(app, env, 'host2@edu.org', 'creator');

    const bankRes = await app.request(
      'http://localhost/api/banks',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({ title: 'Window Bank' }),
      },
      env
    );
    const { bank } = (await bankRes.json()) as { bank: { id: string } };

    const qRes = await app.request(
      `http://localhost/api/banks/${bank.id}/questions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          type: 'true_false',
          stemMd: 'Water boils at 100C at 1 atm.',
          answerKey: { type: 'true_false', correctBoolean: true },
        }),
      },
      env
    );
    const { question } = (await qRes.json()) as { question: { id: string } };

    const futureStart = new Date(Date.now() + 3600_000).toISOString();
    const futureEnd = new Date(Date.now() + 7200_000).toISOString();

    const qzRes = await app.request(
      'http://localhost/api/quizzes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          title: 'Future Exam',
          mode: 'scheduled',
          accessMode: 'passcode',
          passcode: 'OPEN42',
          startsAt: futureStart,
          endsAt: futureEnd,
          questionItems: [{ questionId: question.id }],
        }),
      },
      env
    );
    const { quiz } = (await qzRes.json()) as { quiz: { id: string; joinCode: string } };
    await app.request(
      `http://localhost/api/quizzes/${quiz.id}/publish`,
      { method: 'POST', headers: { Cookie: creatorCookie } },
      env
    );

    const userCookie = await loginAs(app, env, 'bob@edu.org', 'participant');
    const tooEarly = await app.request(
      'http://localhost/api/attempts/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userCookie },
        body: JSON.stringify({ quizId: quiz.id, passcode: 'OPEN42' }),
      },
      env
    );
    expect(tooEarly.status).toBe(403);
    expect(((await tooEarly.json()) as { error: { code: string } }).error.code).toBe(
      'QUIZ_NOT_STARTED'
    );

    // Open window now, test wrong passcode vs guest join
    await app.request(
      `http://localhost/api/quizzes/${quiz.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          startsAt: new Date(Date.now() - 60_000).toISOString(),
        }),
      },
      env
    );

    const wrongPass = await app.request(
      'http://localhost/api/attempts/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userCookie },
        body: JSON.stringify({ quizId: quiz.id, passcode: 'NOPE' }),
      },
      env
    );
    expect(wrongPass.status).toBe(403);

    const guestJoinRes = await app.request(
      'http://localhost/api/auth/guest-join',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          joinCode: quiz.joinCode,
          displayName: 'Guest Bob',
          passcode: 'OPEN42',
        }),
      },
      env
    );
    expect(guestJoinRes.status).toBe(200);
    const guestCookie = `qp_guest=${extractCookie(guestJoinRes, 'qp_guest')}`;

    const guestStart = await app.request(
      'http://localhost/api/attempts/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: guestCookie },
        body: JSON.stringify({ quizId: quiz.id }),
      },
      env
    );
    expect(guestStart.status).toBe(201);
  });

  it('supports manual_release gating, cross-quiz guest scoping denial, and server deadline timeout auto-submit', async () => {
    const creatorCookie = await loginAs(app, env, 'host3@edu.org', 'creator');

    const bankRes = await app.request(
      'http://localhost/api/banks',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({ title: 'Practice Bank' }),
      },
      env
    );
    const { bank } = (await bankRes.json()) as { bank: { id: string } };

    const qRes = await app.request(
      `http://localhost/api/banks/${bank.id}/questions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          type: 'multi_mcq',
          stemMd: 'Select prime numbers:',
          options: [
            { id: 'a', textMd: '2' },
            { id: 'b', textMd: '3' },
            { id: 'c', textMd: '4' },
          ],
          answerKey: {
            type: 'multi_mcq',
            correctOptionIds: ['a', 'b'],
            partialCreditMode: 'proportional_no_penalty',
          },
          explanationMd: '2 and 3 are prime.',
          marks: 4,
          negativeMarks: 1,
        }),
      },
      env
    );
    const { question } = (await qRes.json()) as { question: { id: string } };

    // Quiz 1: manual_release practice
    const qz1Res = await app.request(
      'http://localhost/api/quizzes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          title: 'Manual Release Quiz',
          mode: 'practice',
          accessMode: 'open_guest',
          durationSec: 600,
          resultsReleaseMode: 'manual_release',
          questionItems: [{ questionId: question.id }],
        }),
      },
      env
    );
    const { quiz: qz1 } = (await qz1Res.json()) as { quiz: { id: string; joinCode: string } };
    await app.request(
      `http://localhost/api/quizzes/${qz1.id}/publish`,
      { method: 'POST', headers: { Cookie: creatorCookie } },
      env
    );

    // Quiz 2: different quiz to verify guest cross-quiz isolation
    const qz2Res = await app.request(
      'http://localhost/api/quizzes',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: creatorCookie },
        body: JSON.stringify({
          title: 'Other Quiz',
          mode: 'practice',
          accessMode: 'open_guest',
          questionItems: [{ questionId: question.id }],
        }),
      },
      env
    );
    const { quiz: qz2 } = (await qz2Res.json()) as { quiz: { id: string } };
    await app.request(
      `http://localhost/api/quizzes/${qz2.id}/publish`,
      { method: 'POST', headers: { Cookie: creatorCookie } },
      env
    );

    // Guest joins qz1
    const guestJoinRes = await app.request(
      'http://localhost/api/auth/guest-join',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ joinCode: qz1.joinCode, displayName: 'Guest Eve' }),
      },
      env
    );
    const guestCookie = `qp_guest=${extractCookie(guestJoinRes, 'qp_guest')}`;

    // Guest cannot start qz2
    const crossStart = await app.request(
      'http://localhost/api/attempts/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: guestCookie },
        body: JSON.stringify({ quizId: qz2.id }),
      },
      env
    );
    expect(crossStart.status).toBe(403);

    // Guest starts qz1, submits partial answer (1 of 2 correct)
    const startRes = await app.request(
      'http://localhost/api/attempts/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: guestCookie },
        body: JSON.stringify({ quizId: qz1.id }),
      },
      env
    );
    expect(startRes.status).toBe(201);
    const startJson = (await startRes.json()) as {
      attempt: { id: string; assignedQuestionIds: string[] };
    };
    const qvid = startJson.attempt.assignedQuestionIds[0]!;

    // Simulate expired deadline -> GET /attempts/:id auto-finalizes as timed_out
    await db
      .prepare('UPDATE attempts SET server_deadline_at = ?1 WHERE id = ?2')
      .bind(new Date(Date.now() - 10_000).toISOString(), startJson.attempt.id)
      .run();

    // Save answer failed because expired (>10s), or test direct submit/get:
    await db
      .prepare(
        `INSERT INTO attempt_answers (id, attempt_id, question_version_id, answer_json, answered_at)
         VALUES ('ans_partial', ?1, ?2, ?3, ?4)`
      )
      .bind(
        startJson.attempt.id,
        qvid,
        JSON.stringify({ type: 'multi_mcq', optionIds: ['a'] }),
        new Date().toISOString()
      )
      .run();

    const getExpired = await app.request(
      `http://localhost/api/attempts/${startJson.attempt.id}`,
      { headers: { Cookie: guestCookie } },
      env
    );
    expect(getExpired.status).toBe(200);
    const expiredJson = (await getExpired.json()) as {
      attempt: { status: string; score: number | null };
      resultsReleased: boolean;
    };
    expect(expiredJson.attempt.status).toBe('timed_out');
    expect(expiredJson.resultsReleased).toBe(false);
    expect(expiredJson.attempt.score).toBeNull();

    // Creator manually releases results
    const releaseRes = await app.request(
      `http://localhost/api/quizzes/${qz1.id}/release-results`,
      { method: 'POST', headers: { Cookie: creatorCookie } },
      env
    );
    expect(releaseRes.status).toBe(200);

    const unlockedRes = await app.request(
      `http://localhost/api/attempts/${startJson.attempt.id}/results`,
      { headers: { Cookie: guestCookie } },
      env
    );
    expect(unlockedRes.status).toBe(200);
    const unlockedJson = (await unlockedRes.json()) as {
      resultsReleased: boolean;
      attempt: { score: number; maxScore: number };
      breakdown: Array<{ awardedMarks: number; explanationMd: string | null }>;
    };
    expect(unlockedJson.resultsReleased).toBe(true);
    expect(unlockedJson.attempt.score).toBe(2); // 1/2 * 4 marks proportional_no_penalty
    expect(unlockedJson.breakdown[0]!.explanationMd).toBe('2 and 3 are prime.');
  });
});
