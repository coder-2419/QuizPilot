import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  activityEventSchema,
  quizConfigSchema,
  saveAttemptAnswersSchema,
  submittedAnswerValueSchema,
  type ActivityLog,
  type AnswerKey,
  type Attempt,
  type AttemptAnswer,
  type AttemptStatus,
  type PublicQuizQuestion,
  type QuestionGroup,
  type QuestionOption,
  type QuestionVersion,
  type QuizAccessMode,
  type QuizConfig,
  type QuizMode,
  type QuizStatus,
  type ResultsReleaseMode,
  type SessionActor,
  type ShortAnswerRules,
  type SubmittedAnswerValue,
  type UserBadge,
} from '@quizpilot/shared';
import { gradeAttempt } from '@quizpilot/shared/grading';
import {
  applyOptionOrder,
  buildOptionOrders,
  sampleQuizQuestions,
} from '@quizpilot/shared/pools';
import { createStorageAdapter } from '../adapters/storage.js';
import type { AppEnv } from '../env.js';
import { randomId, sha256Hex } from '../lib/crypto.js';
import { parseJsonBody } from '../lib/validation.js';
import { requireActor } from '../middleware/auth.js';

interface QuizRow {
  id: string;
  creator_id: string;
  title: string;
  description: string | null;
  mode: QuizMode;
  join_code: string;
  passcode_hash: string | null;
  access_mode: QuizAccessMode;
  config_json: string;
  starts_at: string | null;
  ends_at: string | null;
  duration_sec: number | null;
  results_release_mode: ResultsReleaseMode;
  status: QuizStatus;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

interface QuizQuestionRow {
  id: string;
  quiz_id: string;
  question_version_id: string;
  order_index: number;
  pool_group: string | null;
  marks_override: number | null;
  negative_marks_override: number | null;
  snapshot_json: string;
}

interface SnapshotPayload extends QuestionVersion {
  stimulusMd?: string | null;
  mediaAssetKey?: string | null;
  group?: QuestionGroup | null;
}

interface AttemptRow {
  id: string;
  quiz_id: string;
  user_id: string | null;
  guest_id: string | null;
  display_name: string;
  assigned_questions_json: string;
  option_orders_json: string;
  started_at: string;
  server_deadline_at: string | null;
  submitted_at: string | null;
  status: AttemptStatus;
  score: number | null;
  max_score: number | null;
  correct_count: number;
  incorrect_count: number;
  unanswered_count: number;
  regraded_at: string | null;
}

interface AttemptAnswerRow {
  id: string;
  attempt_id: string;
  question_version_id: string;
  answer_json: string | null;
  is_correct: number | null;
  awarded_marks: number | null;
  manual_override: number | null;
  answered_at: string;
}

interface StoredQuizConfigJson extends Partial<QuizConfig> {
  _resultsReleasedAt?: string | null;
}

const startAttemptSchema = z.object({
  quizId: z.string().min(1).optional(),
  joinCode: z.string().trim().min(4).max(12).optional(),
  passcode: z.string().max(64).optional(),
  identifier: z.string().trim().max(120).optional(),
  displayName: z.string().trim().min(1).max(48).optional(),
});

const submitAttemptSchema = z.object({
  answers: z
    .array(
      z.object({
        questionVersionId: z.string().min(1),
        answer: submittedAnswerValueSchema.nullable(),
      })
    )
    .max(500)
    .optional(),
});

const manualOverrideSchema = z.object({
  manualOverride: z.number().finite().min(-1000).max(1000).nullable(),
});

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseQuizConfigAndRelease(rawJson: string): {
  config: QuizConfig;
  resultsReleasedAt: string | null;
} {
  const parsed = safeJsonParse<StoredQuizConfigJson>(rawJson, {});
  const config = quizConfigSchema.parse({
    shuffleQuestions: parsed.shuffleQuestions ?? false,
    shuffleOptions: parsed.shuffleOptions ?? false,
    allowNavigation: parsed.allowNavigation ?? true,
    allowMarkForReview: parsed.allowMarkForReview ?? true,
    showCalculator: parsed.showCalculator ?? false,
    requireFullscreen: parsed.requireFullscreen ?? false,
    negativeMarkingFloorZero: parsed.negativeMarkingFloorZero ?? true,
    partialCreditEnabled: parsed.partialCreditEnabled ?? true,
    lateJoinAllowed: parsed.lateJoinAllowed ?? true,
    profanityFilterEnabled: parsed.profanityFilterEnabled ?? true,
    pools: Array.isArray(parsed.pools) ? parsed.pools : [],
  });
  return {
    config,
    resultsReleasedAt:
      typeof parsed._resultsReleasedAt === 'string' ? parsed._resultsReleasedAt : null,
  };
}

function isResultsReleasedForQuiz(quiz: QuizRow, nowMs = Date.now()): boolean {
  if (quiz.results_release_mode === 'immediate') {
    return true;
  }
  if (quiz.results_release_mode === 'after_close') {
    if (quiz.status === 'closed' || quiz.status === 'archived') {
      return true;
    }
    if (quiz.ends_at && nowMs >= Date.parse(quiz.ends_at)) {
      return true;
    }
    return false;
  }
  // manual_release
  const { resultsReleasedAt } = parseQuizConfigAndRelease(quiz.config_json);
  return Boolean(resultsReleasedAt);
}

function mapAttemptRow(row: AttemptRow): Attempt {
  return {
    id: row.id,
    quizId: row.quiz_id,
    userId: row.user_id,
    guestId: row.guest_id,
    displayName: row.display_name,
    assignedQuestionIds: safeJsonParse<string[]>(row.assigned_questions_json, []),
    optionOrders: safeJsonParse<Record<string, string[]>>(row.option_orders_json, {}),
    startedAt: row.started_at,
    serverDeadlineAt: row.server_deadline_at,
    submittedAt: row.submitted_at,
    status: row.status,
    score: row.score,
    maxScore: row.max_score,
    correctCount: row.correct_count,
    incorrectCount: row.incorrect_count,
    unansweredCount: row.unanswered_count,
    regradedAt: row.regraded_at,
  };
}

function mapAttemptAnswerRow(row: AttemptAnswerRow): AttemptAnswer {
  return {
    id: row.id,
    attemptId: row.attempt_id,
    questionVersionId: row.question_version_id,
    answer: safeJsonParse<SubmittedAnswerValue | null>(row.answer_json, null),
    isCorrect: row.is_correct === null ? null : row.is_correct === 1,
    awardedMarks: row.awarded_marks,
    manualOverride: row.manual_override,
    answeredAt: row.answered_at,
  };
}

function toPublicQuestion(
  qq: QuizQuestionRow,
  snap: SnapshotPayload,
  orderIndex: number,
  optionOrder?: string[]
): PublicQuizQuestion {
  const orderedOptions = applyOptionOrder(snap.options ?? [], optionOrder);
  return {
    questionVersionId: qq.question_version_id,
    orderIndex,
    type: snap.type,
    stemMd: snap.stemMd,
    stimulusMd: snap.stimulusMd ?? snap.group?.stimulusMd ?? null,
    mediaAssetKey: snap.mediaAssetKey ?? snap.group?.mediaAssetKey ?? null,
    cropAssetKey: snap.cropAssetKey ?? null,
    options: orderedOptions,
    marks: qq.marks_override ?? snap.marks ?? 1,
    negativeMarks: qq.negative_marks_override ?? snap.negativeMarks ?? 0,
  };
}

function buildPublicQuestionsForAttempt(
  qqRows: QuizQuestionRow[],
  assignedIds: string[],
  optionOrders: Record<string, string[]>
): PublicQuizQuestion[] {
  const qqMap = new Map(qqRows.map((r) => [r.question_version_id, r]));
  const result: PublicQuizQuestion[] = [];
  for (let idx = 0; idx < assignedIds.length; idx++) {
    const qvid = assignedIds[idx]!;
    const qq = qqMap.get(qvid);
    if (!qq) continue;
    const snap = safeJsonParse<SnapshotPayload>(qq.snapshot_json, {} as SnapshotPayload);
    result.push(toPublicQuestion(qq, snap, idx, optionOrders[qvid]));
  }
  return result;
}

function isAttemptOwner(attempt: AttemptRow, actor: SessionActor): boolean {
  if (actor.isGuest) {
    return Boolean(actor.guestId && attempt.guest_id === actor.guestId);
  }
  return Boolean(actor.userId && attempt.user_id === actor.userId);
}

function isCreatorOrAdmin(quiz: QuizRow, actor: SessionActor): boolean {
  return !actor.isGuest && (actor.role === 'admin' || quiz.creator_id === actor.userId);
}

function redactGatedAttempt(attempt: Attempt): Attempt {
  return {
    ...attempt,
    score: null,
    maxScore: null,
    correctCount: 0,
    incorrectCount: 0,
    unansweredCount: 0,
  };
}

function buildPublicQuizInfo(quiz: QuizRow, totalSnapshots: number) {
  const { config } = parseQuizConfigAndRelease(quiz.config_json);
  const pooledExpected =
    config.pools.length > 0
      ? config.pools.reduce((acc, p) => acc + p.count, 0)
      : totalSnapshots;

  return {
    id: quiz.id,
    title: quiz.title,
    description: quiz.description,
    mode: quiz.mode,
    joinCode: quiz.join_code,
    accessMode: quiz.access_mode,
    hasPasscode: Boolean(quiz.passcode_hash),
    config,
    startsAt: quiz.starts_at,
    endsAt: quiz.ends_at,
    durationSec: quiz.duration_sec,
    resultsReleaseMode: quiz.results_release_mode,
    status: quiz.status,
    questionCount: Math.min(totalSnapshots, Math.max(pooledExpected, 0)) || totalSnapshots,
  };
}

async function awardAttemptBadges(
  db: D1Database,
  params: {
    userId: string;
    quizId: string;
    attemptId: string;
    score: number;
    maxScore: number;
    incorrectCount: number;
    unansweredCount: number;
    nowIso: string;
  }
): Promise<UserBadge[]> {
  const awarded: UserBadge[] = [];

  const firstId = randomId('bdg');
  const firstRes = await db
    .prepare(
      `INSERT OR IGNORE INTO user_badges (id, user_id, badge_code, title, description, metadata_json, awarded_at)
       VALUES (?1, ?2, 'first_quiz_completed', 'First Quiz Completed', 'Completed your first QuizPilot assessment.', ?3, ?4)`
    )
    .bind(
      firstId,
      params.userId,
      JSON.stringify({ quizId: params.quizId, attemptId: params.attemptId }),
      params.nowIso
    )
    .run();

  if ((firstRes.meta?.changes ?? 0) > 0) {
    awarded.push({
      id: firstId,
      userId: params.userId,
      badgeCode: 'first_quiz_completed',
      title: 'First Quiz Completed',
      description: 'Completed your first QuizPilot assessment.',
      awardedAt: params.nowIso,
      metadata: { quizId: params.quizId, attemptId: params.attemptId },
    });
  }

  if (
    params.maxScore > 0 &&
    Math.abs(params.score - params.maxScore) < 1e-9 &&
    params.incorrectCount === 0 &&
    params.unansweredCount === 0
  ) {
    const perfId = randomId('bdg');
    const perfRes = await db
      .prepare(
        `INSERT OR IGNORE INTO user_badges (id, user_id, badge_code, title, description, metadata_json, awarded_at)
         VALUES (?1, ?2, 'perfect_score', 'Perfect Score', 'Achieved 100% on a QuizPilot assessment.', ?3, ?4)`
      )
      .bind(
        perfId,
        params.userId,
        JSON.stringify({ quizId: params.quizId, attemptId: params.attemptId }),
        params.nowIso
      )
      .run();

    if ((perfRes.meta?.changes ?? 0) > 0) {
      awarded.push({
        id: perfId,
        userId: params.userId,
        badgeCode: 'perfect_score',
        title: 'Perfect Score',
        description: 'Achieved 100% on a QuizPilot assessment.',
        awardedAt: params.nowIso,
        metadata: { quizId: params.quizId, attemptId: params.attemptId },
      });
    }
  }

  return awarded;
}

async function finalizeAttemptSubmission(
  db: D1Database,
  quiz: QuizRow,
  attemptRow: AttemptRow,
  options: { isTimedOut?: boolean; nowMs?: number } = {}
): Promise<{
  attempt: Attempt;
  newlyAwardedBadges: UserBadge[];
}> {
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const [qqRes, ansRes] = await Promise.all([
    db
      .prepare('SELECT * FROM quiz_questions WHERE quiz_id = ?1 ORDER BY order_index ASC')
      .bind(quiz.id)
      .all<QuizQuestionRow>(),
    db
      .prepare('SELECT * FROM attempt_answers WHERE attempt_id = ?1')
      .bind(attemptRow.id)
      .all<AttemptAnswerRow>(),
  ]);

  const qqMap = new Map(qqRes.results.map((r) => [r.question_version_id, r]));
  const assignedIds = safeJsonParse<string[]>(attemptRow.assigned_questions_json, []);
  const { config } = parseQuizConfigAndRelease(quiz.config_json);

  const questionsToGrade = assignedIds
    .map((qvid) => {
      const qq = qqMap.get(qvid);
      if (!qq) return null;
      const snap = safeJsonParse<SnapshotPayload>(qq.snapshot_json, {} as SnapshotPayload);
      return {
        questionVersionId: qvid,
        type: snap.type,
        answerKey: snap.answerKey,
        shortAnswerRules: snap.shortAnswerRules,
        marks: qq.marks_override ?? snap.marks ?? 1,
        negativeMarks: qq.negative_marks_override ?? snap.negativeMarks ?? 0,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const ansMap = new Map(ansRes.results.map((r) => [r.question_version_id, r]));
  const answersInput = ansRes.results.map((r) => ({
    questionVersionId: r.question_version_id,
    answer: safeJsonParse<SubmittedAnswerValue | null>(r.answer_json, null),
    manualOverride: r.manual_override,
  }));

  const graded = gradeAttempt({
    questions: questionsToGrade,
    answers: answersInput,
    negativeMarkingFloorZero: config.negativeMarkingFloorZero,
    partialCreditEnabled: config.partialCreditEnabled,
  });

  const timedOut =
    options.isTimedOut ??
    (attemptRow.server_deadline_at !== null &&
      nowMs > Date.parse(attemptRow.server_deadline_at) + 5000);
  const nextStatus: AttemptStatus = timedOut ? 'timed_out' : 'submitted';

  const stmts: D1PreparedStatement[] = [];
  for (const resItem of graded.results) {
    const existing = ansMap.get(resItem.questionVersionId);
    if (existing) {
      stmts.push(
        db
          .prepare(
            `UPDATE attempt_answers
             SET is_correct = ?1, awarded_marks = ?2
             WHERE id = ?3`
          )
          .bind(resItem.isCorrect ? 1 : 0, resItem.awardedMarks, existing.id)
      );
    }
  }

  stmts.push(
    db
      .prepare(
        `UPDATE attempts
         SET submitted_at = ?1,
             status = ?2,
             score = ?3,
             max_score = ?4,
             correct_count = ?5,
             incorrect_count = ?6,
             unanswered_count = ?7
         WHERE id = ?8`
      )
      .bind(
        nowIso,
        nextStatus,
        graded.score,
        graded.maxScore,
        graded.correctCount,
        graded.incorrectCount,
        graded.unansweredCount,
        attemptRow.id
      )
  );

  for (let i = 0; i < stmts.length; i += 60) {
    await db.batch(stmts.slice(i, i + 60));
  }

  const newlyAwardedBadges = attemptRow.user_id
    ? await awardAttemptBadges(db, {
        userId: attemptRow.user_id,
        quizId: quiz.id,
        attemptId: attemptRow.id,
        score: graded.score,
        maxScore: graded.maxScore,
        incorrectCount: graded.incorrectCount,
        unansweredCount: graded.unansweredCount,
        nowIso,
      })
    : [];

  const updatedRow = await db
    .prepare('SELECT * FROM attempts WHERE id = ?1')
    .bind(attemptRow.id)
    .first<AttemptRow>();

  return {
    attempt: mapAttemptRow(updatedRow!),
    newlyAwardedBadges,
  };
}

export const attemptRoutes = new Hono<AppEnv>();

attemptRoutes.use('*', requireActor);

// Lookup safe quiz instructions by ID or join code
attemptRoutes.get('/lookup/:code', async (c) => {
  const actor = c.get('actor')!;
  const code = c.req.param('code').trim().toUpperCase();
  const quiz = await c.env.DB.prepare(
    `SELECT * FROM quizzes WHERE UPPER(join_code) = ?1`
  )
    .bind(code)
    .first<QuizRow>();

  if (!quiz || quiz.status === 'draft' || quiz.status === 'archived') {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found or not published.' } },
      404
    );
  }
  if (actor.isGuest && actor.scopedQuizId !== quiz.id) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Guest session is scoped to another quiz.' } },
      403
    );
  }

  const countRow = await c.env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM quiz_questions WHERE quiz_id = ?1'
  )
    .bind(quiz.id)
    .first<{ cnt: number }>();

  return c.json({
    quiz: buildPublicQuizInfo(quiz, Number(countRow?.cnt ?? 0)),
    serverNowMs: Date.now(),
  });
});

attemptRoutes.get('/quiz/:quizId', async (c) => {
  const actor = c.get('actor')!;
  const quizId = c.req.param('quizId');

  const quiz = await c.env.DB.prepare('SELECT * FROM quizzes WHERE id = ?1')
    .bind(quizId)
    .first<QuizRow>();

  if (!quiz || quiz.status === 'draft' || quiz.status === 'archived') {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found or not published.' } },
      404
    );
  }

  if (actor.isGuest && actor.scopedQuizId !== quiz.id) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Guest session is scoped to another quiz.' } },
      403
    );
  }

  const ownerFilter = actor.isGuest ? 'guest_id = ?2' : 'user_id = ?2';
  const ownerId = actor.isGuest ? actor.guestId : actor.userId;

  const [countRow, existingAttemptsRes] = await Promise.all([
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM quiz_questions WHERE quiz_id = ?1')
      .bind(quiz.id)
      .first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT * FROM attempts WHERE quiz_id = ?1 AND ${ownerFilter} ORDER BY started_at DESC`
    )
      .bind(quiz.id, ownerId)
      .all<AttemptRow>(),
  ]);

  const nowMs = Date.now();
  const released = isResultsReleasedForQuiz(quiz, nowMs) || isCreatorOrAdmin(quiz, actor);
  const attempts = existingAttemptsRes.results.map((r) => {
    const mapped = mapAttemptRow(r);
    if (mapped.status !== 'in_progress' && !released) {
      return redactGatedAttempt(mapped);
    }
    return mapped;
  });

  const activeAttempt = attempts.find((a) => a.status === 'in_progress') ?? null;

  return c.json({
    quiz: buildPublicQuizInfo(quiz, Number(countRow?.cnt ?? 0)),
    activeAttempt,
    previousAttempts: attempts.filter((a) => a.status !== 'in_progress'),
    resultsReleased: released,
    serverNowMs: nowMs,
  });
});

async function handleStartAttempt(
  c: Context<AppEnv>,
  paramQuizId?: string
): Promise<Response> {
  const actor = c.get('actor')!;
  let bodyData: z.infer<typeof startAttemptSchema> = {};

  const rawBody = await c.req.text();
  if (rawBody.trim().length > 0) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      return c.json(
        { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
        400
      );
    }
    const parsed = startAttemptSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid start attempt payload.' } },
        400
      );
    }
    bodyData = parsed.data;
  }

  const targetQuizId = paramQuizId ?? bodyData.quizId;
  let quiz: QuizRow | null = null;
  if (targetQuizId) {
    quiz = await c.env.DB.prepare('SELECT * FROM quizzes WHERE id = ?1')
      .bind(targetQuizId)
      .first<QuizRow>();
  } else if (bodyData.joinCode) {
    quiz = await c.env.DB.prepare(
      'SELECT * FROM quizzes WHERE UPPER(join_code) = ?1'
    )
      .bind(bodyData.joinCode.toUpperCase())
      .first<QuizRow>();
  } else {
    return c.json(
      { error: { code: 'VALIDATION_ERROR', message: 'quizId or joinCode is required.' } },
      400
    );
  }

  if (!quiz || quiz.status === 'draft' || quiz.status === 'archived') {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found or not published.' } },
      404
    );
  }

  if (actor.isGuest && actor.scopedQuizId !== quiz.id) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Guest session is scoped to another quiz.' } },
      403
    );
  }

  if (quiz.status === 'closed') {
    return c.json(
      { error: { code: 'QUIZ_CLOSED', message: 'This quiz is closed.' } },
      403
    );
  }

  const nowMs = Date.now();
  if (quiz.starts_at && nowMs < Date.parse(quiz.starts_at)) {
    return c.json(
      {
        error: {
          code: 'QUIZ_NOT_STARTED',
          message: `This assessment opens at ${quiz.starts_at}.`,
        },
        startsAt: quiz.starts_at,
        serverNowMs: nowMs,
      },
      403
    );
  }

  if (quiz.ends_at && nowMs >= Date.parse(quiz.ends_at)) {
    return c.json(
      {
        error: {
          code: 'QUIZ_WINDOW_ENDED',
          message: 'The scheduled examination window has ended.',
        },
        endsAt: quiz.ends_at,
        serverNowMs: nowMs,
      },
      403
    );
  }

  const ownerFilter = actor.isGuest ? 'guest_id = ?2' : 'user_id = ?2';
  const ownerId = actor.isGuest ? actor.guestId : actor.userId;

  const existingRes = await c.env.DB.prepare(
    `SELECT * FROM attempts WHERE quiz_id = ?1 AND ${ownerFilter} ORDER BY started_at DESC`
  )
    .bind(quiz.id, ownerId)
    .all<AttemptRow>();

  const qqRes = await c.env.DB.prepare(
    'SELECT * FROM quiz_questions WHERE quiz_id = ?1 ORDER BY order_index ASC'
  )
    .bind(quiz.id)
    .all<QuizQuestionRow>();

  if (qqRes.results.length === 0) {
    return c.json(
      { error: { code: 'NO_QUESTIONS', message: 'Quiz has no snapshotted questions.' } },
      400
    );
  }

  // Check if there is an existing in_progress attempt to resume
  const activeRow = existingRes.results.find((a) => a.status === 'in_progress');
  if (activeRow) {
    if (
      activeRow.server_deadline_at &&
      nowMs > Date.parse(activeRow.server_deadline_at) + 5000
    ) {
      await finalizeAttemptSubmission(c.env.DB, quiz, activeRow, {
        isTimedOut: true,
        nowMs,
      });
    } else {
      const mapped = mapAttemptRow(activeRow);
      const ansRes = await c.env.DB.prepare(
        'SELECT * FROM attempt_answers WHERE attempt_id = ?1'
      )
        .bind(activeRow.id)
        .all<AttemptAnswerRow>();

      const publicQuestions = buildPublicQuestionsForAttempt(
        qqRes.results,
        mapped.assignedQuestionIds,
        mapped.optionOrders
      );

      return c.json({
        attempt: mapped,
        questions: publicQuestions,
        answers: ansRes.results.map(mapAttemptAnswerRow),
        serverNowMs: nowMs,
        serverDeadlineAt: mapped.serverDeadlineAt,
        quiz: buildPublicQuizInfo(quiz, qqRes.results.length),
        resumed: true,
      });
    }
  }

  // Reload attempt count after potential timeout finalization
  const countAfter = await c.env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM attempts WHERE quiz_id = ?1 AND ${ownerFilter}`
  )
    .bind(quiz.id, ownerId)
    .first<{ cnt: number }>();
  const priorCount = Number(countAfter?.cnt ?? 0);

  // Enforce access mode & attempt limits
  if (!actor.isGuest && quiz.access_mode === 'passcode' && !isCreatorOrAdmin(quiz, actor)) {
    if (!bodyData.passcode) {
      return c.json(
        { error: { code: 'PASSCODE_REQUIRED', message: 'A quiz passcode is required.' } },
        403
      );
    }
    const providedHash = await sha256Hex(bodyData.passcode);
    if (!quiz.passcode_hash || providedHash !== quiz.passcode_hash) {
      return c.json(
        { error: { code: 'INVALID_PASSCODE', message: 'Incorrect quiz passcode.' } },
        403
      );
    }
  }

  let maxAttemptsAllowed: number | null =
    quiz.mode === 'scheduled' ? 1 : null;

  if (quiz.access_mode === 'roster_verified' && !isCreatorOrAdmin(quiz, actor)) {
    const candidateIdentifiers = [
      bodyData.identifier,
      actor.email ?? undefined,
      actor.isGuest ? actor.name : undefined,
    ].filter((v): v is string => Boolean(v && v.trim().length > 0));

    let rosterRow: { id: string; display_name: string; max_attempts: number } | null =
      null;
    for (const ident of candidateIdentifiers) {
      rosterRow = await c.env.DB.prepare(
        `SELECT id, display_name, max_attempts
         FROM quiz_roster
         WHERE quiz_id = ?1 AND (LOWER(identifier) = LOWER(?2) OR LOWER(display_name) = LOWER(?2))
         LIMIT 1`
      )
        .bind(quiz.id, ident.trim())
        .first<{ id: string; display_name: string; max_attempts: number }>();
      if (rosterRow) break;
    }

    if (!rosterRow) {
      return c.json(
        {
          error: {
            code: 'NOT_ON_ROSTER',
            message: 'You are not listed on the verified roster for this quiz.',
          },
        },
        403
      );
    }
    maxAttemptsAllowed = rosterRow.max_attempts;
  }

  if (
    maxAttemptsAllowed !== null &&
    priorCount >= maxAttemptsAllowed &&
    !isCreatorOrAdmin(quiz, actor)
  ) {
    return c.json(
      {
        error: {
          code: 'MAX_ATTEMPTS_REACHED',
          message: `Maximum attempts (${maxAttemptsAllowed}) reached for this quiz.`,
        },
      },
      403
    );
  }

  // Sample questions & permute option orders deterministically
  const { config } = parseQuizConfigAndRelease(quiz.config_json);
  const attemptId = randomId('att');

  const sampled = sampleQuizQuestions(
    qqRes.results.map((r) => ({
      questionVersionId: r.question_version_id,
      orderIndex: r.order_index,
      poolGroup: r.pool_group,
      marksOverride: r.marks_override,
      negativeMarksOverride: r.negative_marks_override,
    })),
    {
      pools: config.pools,
      shuffleQuestions: config.shuffleQuestions,
      seed: `${quiz.id}:${attemptId}`,
    }
  );

  const assignedIds = sampled.map((s) => s.questionVersionId);
  const qqMap = new Map(qqRes.results.map((r) => [r.question_version_id, r]));

  const optionOrders = buildOptionOrders(
    assignedIds
      .map((qvid) => {
        const qq = qqMap.get(qvid);
        if (!qq) return null;
        const snap = safeJsonParse<SnapshotPayload>(qq.snapshot_json, {} as SnapshotPayload);
        return {
          questionVersionId: qvid,
          type: snap.type,
          options: snap.options ?? [],
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null),
    {
      shuffleOptions: config.shuffleOptions,
      seed: `${quiz.id}:${attemptId}:opts`,
    }
  );

  let deadlineMs: number | null = null;
  if (quiz.duration_sec !== null && quiz.duration_sec > 0) {
    deadlineMs = nowMs + quiz.duration_sec * 1000;
  }
  if (quiz.ends_at !== null) {
    const endsMs = Date.parse(quiz.ends_at);
    deadlineMs = deadlineMs !== null ? Math.min(deadlineMs, endsMs) : endsMs;
  }

  const startedAt = new Date(nowMs).toISOString();
  const serverDeadlineAt =
    deadlineMs !== null ? new Date(deadlineMs).toISOString() : null;
  const displayName = bodyData.displayName?.trim() || actor.name;

  await c.env.DB.prepare(
    `INSERT INTO attempts (
      id, quiz_id, user_id, guest_id, display_name,
      assigned_questions_json, option_orders_json,
      started_at, server_deadline_at, submitted_at, status,
      score, max_score, correct_count, incorrect_count, unanswered_count, regraded_at
    ) VALUES (
      ?1, ?2, ?3, ?4, ?5,
      ?6, ?7,
      ?8, ?9, NULL, 'in_progress',
      NULL, NULL, 0, 0, 0, NULL
    )`
  )
    .bind(
      attemptId,
      quiz.id,
      actor.isGuest ? null : actor.userId,
      actor.isGuest ? actor.guestId : null,
      displayName,
      JSON.stringify(assignedIds),
      JSON.stringify(optionOrders),
      startedAt,
      serverDeadlineAt
    )
    .run();

  const createdRow = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?1')
    .bind(attemptId)
    .first<AttemptRow>();

  const publicQuestions = buildPublicQuestionsForAttempt(
    qqRes.results,
    assignedIds,
    optionOrders
  );

  return c.json(
    {
      attempt: mapAttemptRow(createdRow!),
      questions: publicQuestions,
      answers: [],
      serverNowMs: nowMs,
      serverDeadlineAt,
      quiz: buildPublicQuizInfo(quiz, qqRes.results.length),
      resumed: false,
    },
    201
  );
}

attemptRoutes.post('/start', (c) => handleStartAttempt(c));
attemptRoutes.post('/quizzes/:quizId/start', (c) =>
  handleStartAttempt(c, c.req.param('quizId'))
);

// Get attempt state (never leaks answerKey/explanationMd while active or gated)
attemptRoutes.get('/:attemptId', async (c) => {
  const actor = c.get('actor')!;
  const attemptId = c.req.param('attemptId');

  const attemptRow = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?1')
    .bind(attemptId)
    .first<AttemptRow>();

  if (!attemptRow) {
    return c.json(
      { error: { code: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found.' } },
      404
    );
  }

  const quiz = await c.env.DB.prepare('SELECT * FROM quizzes WHERE id = ?1')
    .bind(attemptRow.quiz_id)
    .first<QuizRow>();

  if (!quiz) {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found.' } },
      404
    );
  }

  if (actor.isGuest && actor.scopedQuizId !== quiz.id) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Guest session is scoped to another quiz.' } },
      403
    );
  }

  if (!isAttemptOwner(attemptRow, actor) && !isCreatorOrAdmin(quiz, actor)) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'You do not have access to this attempt.' } },
      403
    );
  }

  const nowMs = Date.now();
  let effectiveRow = attemptRow;

  if (
    effectiveRow.status === 'in_progress' &&
    effectiveRow.server_deadline_at &&
    nowMs > Date.parse(effectiveRow.server_deadline_at) + 5000
  ) {
    await finalizeAttemptSubmission(c.env.DB, quiz, effectiveRow, {
      isTimedOut: true,
      nowMs,
    });
    effectiveRow = (await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?1')
      .bind(attemptId)
      .first<AttemptRow>())!;
  }

  const [qqRes, ansRes] = await Promise.all([
    c.env.DB.prepare(
      'SELECT * FROM quiz_questions WHERE quiz_id = ?1 ORDER BY order_index ASC'
    )
      .bind(quiz.id)
      .all<QuizQuestionRow>(),
    c.env.DB.prepare('SELECT * FROM attempt_answers WHERE attempt_id = ?1')
      .bind(attemptId)
      .all<AttemptAnswerRow>(),
  ]);

  const mapped = mapAttemptRow(effectiveRow);
  const publicQuestions = buildPublicQuestionsForAttempt(
    qqRes.results,
    mapped.assignedQuestionIds,
    mapped.optionOrders
  );

  const released = isResultsReleasedForQuiz(quiz, nowMs) || isCreatorOrAdmin(quiz, actor);
  const safeAttempt =
    mapped.status !== 'in_progress' && !released ? redactGatedAttempt(mapped) : mapped;

  return c.json({
    attempt: safeAttempt,
    questions: publicQuestions,
    answers: ansRes.results.map((r) => {
      const a = mapAttemptAnswerRow(r);
      if (mapped.status === 'in_progress' || !released) {
        return {
          ...a,
          isCorrect: null,
          awardedMarks: null,
          manualOverride: null,
        };
      }
      return a;
    }),
    resultsReleased: mapped.status !== 'in_progress' && released,
    serverNowMs: nowMs,
    serverDeadlineAt: mapped.serverDeadlineAt,
    quiz: buildPublicQuizInfo(quiz, qqRes.results.length),
  });
});

// Idempotent answer upsert
async function handleUpsertAnswers(c: Context<AppEnv>): Promise<Response> {
  const actor = c.get('actor')!;
  const attemptId = c.req.param('attemptId');

  const attemptRow = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?1')
    .bind(attemptId)
    .first<AttemptRow>();

  if (!attemptRow) {
    return c.json(
      { error: { code: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found.' } },
      404
    );
  }

  if (actor.isGuest && actor.scopedQuizId !== attemptRow.quiz_id) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Guest session is scoped to another quiz.' } },
      403
    );
  }

  if (!isAttemptOwner(attemptRow, actor)) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'You do not own this attempt.' } },
      403
    );
  }

  if (attemptRow.status !== 'in_progress') {
    return c.json(
      {
        error: {
          code: 'ATTEMPT_NOT_ACTIVE',
          message: `Cannot update answers on a '${attemptRow.status}' attempt.`,
        },
      },
      409
    );
  }

  const nowMs = Date.now();
  if (
    attemptRow.server_deadline_at &&
    nowMs > Date.parse(attemptRow.server_deadline_at) + 10_000
  ) {
    return c.json(
      {
        error: {
          code: 'ATTEMPT_EXPIRED',
          message: 'Server deadline has passed; please submit your attempt.',
        },
      },
      409
    );
  }

  const parsed = await parseJsonBody(c, saveAttemptAnswersSchema);
  if (!parsed.ok) return parsed.response;

  const assignedSet = new Set(
    safeJsonParse<string[]>(attemptRow.assigned_questions_json, [])
  );

  for (const item of parsed.data.answers) {
    if (!assignedSet.has(item.questionVersionId)) {
      return c.json(
        {
          error: {
            code: 'INVALID_QUESTION',
            message: `Question version '${item.questionVersionId}' is not assigned to this attempt.`,
          },
        },
        400
      );
    }
  }

  const nowIso = new Date(nowMs).toISOString();
  const stmts = parsed.data.answers.map((item) =>
    c.env.DB.prepare(
      `INSERT INTO attempt_answers (
         id, attempt_id, question_version_id, answer_json, is_correct, awarded_marks, manual_override, answered_at
       ) VALUES (?1, ?2, ?3, ?4, NULL, NULL, NULL, ?5)
       ON CONFLICT(attempt_id, question_version_id) DO UPDATE SET
         answer_json = excluded.answer_json,
         answered_at = excluded.answered_at`
    ).bind(
      randomId('ans'),
      attemptId,
      item.questionVersionId,
      item.answer === null ? null : JSON.stringify(item.answer),
      nowIso
    )
  );

  for (let i = 0; i < stmts.length; i += 60) {
    await c.env.DB.batch(stmts.slice(i, i + 60));
  }

  return c.json({
    ok: true,
    savedCount: parsed.data.answers.length,
    serverNowMs: nowMs,
  });
}

attemptRoutes.put('/:attemptId/answers', handleUpsertAnswers);
attemptRoutes.post('/:attemptId/answers', handleUpsertAnswers);

// Submit attempt & grade deterministically
attemptRoutes.post('/:attemptId/submit', async (c) => {
  const actor = c.get('actor')!;
  const attemptId = c.req.param('attemptId');

  const attemptRow = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?1')
    .bind(attemptId)
    .first<AttemptRow>();

  if (!attemptRow) {
    return c.json(
      { error: { code: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found.' } },
      404
    );
  }

  if (actor.isGuest && actor.scopedQuizId !== attemptRow.quiz_id) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Guest session is scoped to another quiz.' } },
      403
    );
  }

  if (!isAttemptOwner(attemptRow, actor)) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'You do not own this attempt.' } },
      403
    );
  }

  const quiz = await c.env.DB.prepare('SELECT * FROM quizzes WHERE id = ?1')
    .bind(attemptRow.quiz_id)
    .first<QuizRow>();

  if (!quiz) {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found.' } },
      404
    );
  }

  const nowMs = Date.now();
  const released = isResultsReleasedForQuiz(quiz, nowMs);

  // Idempotent return if already finalized
  if (attemptRow.status !== 'in_progress') {
    const mapped = mapAttemptRow(attemptRow);
    return c.json({
      attempt: released ? mapped : redactGatedAttempt(mapped),
      resultsReleased: released,
      newlyAwardedBadges: [],
      alreadySubmitted: true,
    });
  }

  // Optional final answers batch in submit payload
  const rawBody = await c.req.text();
  if (rawBody.trim().length > 0) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      return c.json(
        { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
        400
      );
    }
    const parsed = submitAttemptSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid submit payload.' } },
        400
      );
    }

    if (parsed.data.answers && parsed.data.answers.length > 0) {
      const assignedSet = new Set(
        safeJsonParse<string[]>(attemptRow.assigned_questions_json, [])
      );
      const nowIso = new Date(nowMs).toISOString();
      const validAnswers = parsed.data.answers.filter((item) =>
        assignedSet.has(item.questionVersionId)
      );
      const stmts = validAnswers.map((item) =>
        c.env.DB.prepare(
          `INSERT INTO attempt_answers (
             id, attempt_id, question_version_id, answer_json, is_correct, awarded_marks, manual_override, answered_at
           ) VALUES (?1, ?2, ?3, ?4, NULL, NULL, NULL, ?5)
           ON CONFLICT(attempt_id, question_version_id) DO UPDATE SET
             answer_json = excluded.answer_json,
             answered_at = excluded.answered_at`
        ).bind(
          randomId('ans'),
          attemptId,
          item.questionVersionId,
          item.answer === null ? null : JSON.stringify(item.answer),
          nowIso
        )
      );
      for (let i = 0; i < stmts.length; i += 60) {
        await c.env.DB.batch(stmts.slice(i, i + 60));
      }
    }
  }

  const finalized = await finalizeAttemptSubmission(c.env.DB, quiz, attemptRow, {
    nowMs,
  });

  return c.json({
    attempt: released ? finalized.attempt : redactGatedAttempt(finalized.attempt),
    resultsReleased: released,
    newlyAwardedBadges: finalized.newlyAwardedBadges,
    alreadySubmitted: false,
  });
});

// Gated results endpoint
attemptRoutes.get('/:attemptId/results', async (c) => {
  const actor = c.get('actor')!;
  const attemptId = c.req.param('attemptId');

  const attemptRow = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?1')
    .bind(attemptId)
    .first<AttemptRow>();

  if (!attemptRow) {
    return c.json(
      { error: { code: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found.' } },
      404
    );
  }

  const quiz = await c.env.DB.prepare('SELECT * FROM quizzes WHERE id = ?1')
    .bind(attemptRow.quiz_id)
    .first<QuizRow>();

  if (!quiz) {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found.' } },
      404
    );
  }

  if (actor.isGuest && actor.scopedQuizId !== quiz.id) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Guest session is scoped to another quiz.' } },
      403
    );
  }

  const creatorView = isCreatorOrAdmin(quiz, actor);
  if (!isAttemptOwner(attemptRow, actor) && !creatorView) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'You do not have access to these results.' } },
      403
    );
  }

  if (attemptRow.status === 'in_progress') {
    return c.json(
      {
        error: {
          code: 'ATTEMPT_IN_PROGRESS',
          message: 'Results are not available until the attempt is submitted.',
        },
      },
      403
    );
  }

  const nowMs = Date.now();
  const released = creatorView || isResultsReleasedForQuiz(quiz, nowMs);
  const mappedAttempt = mapAttemptRow(attemptRow);

  if (!released) {
    return c.json({
      attempt: redactGatedAttempt(mappedAttempt),
      resultsReleased: false,
      releaseMode: quiz.results_release_mode,
      endsAt: quiz.ends_at,
      quizTitle: quiz.title,
      quizMode: quiz.mode,
      breakdown: null,
      badges: [],
      serverNowMs: nowMs,
    });
  }

  const [qqRes, ansRes, badgesRes] = await Promise.all([
    c.env.DB.prepare(
      'SELECT * FROM quiz_questions WHERE quiz_id = ?1 ORDER BY order_index ASC'
    )
      .bind(quiz.id)
      .all<QuizQuestionRow>(),
    c.env.DB.prepare('SELECT * FROM attempt_answers WHERE attempt_id = ?1')
      .bind(attemptId)
      .all<AttemptAnswerRow>(),
    attemptRow.user_id
      ? c.env.DB.prepare(
          'SELECT id, user_id, badge_code, title, description, metadata_json, awarded_at FROM user_badges WHERE user_id = ?1'
        )
          .bind(attemptRow.user_id)
          .all<{
            id: string;
            user_id: string;
            badge_code: UserBadge['badgeCode'];
            title: string;
            description: string;
            metadata_json: string | null;
            awarded_at: string;
          }>()
      : Promise.resolve({ results: [] }),
  ]);

  const qqMap = new Map(qqRes.results.map((r) => [r.question_version_id, r]));
  const ansMap = new Map(ansRes.results.map((r) => [r.question_version_id, r]));

  const breakdown = mappedAttempt.assignedQuestionIds
    .map((qvid, idx) => {
      const qq = qqMap.get(qvid);
      if (!qq) return null;
      const snap = safeJsonParse<SnapshotPayload>(qq.snapshot_json, {} as SnapshotPayload);
      const ansRow = ansMap.get(qvid);
      const ans = ansRow ? mapAttemptAnswerRow(ansRow) : null;
      const orderedOptions = applyOptionOrder(
        snap.options ?? [],
        mappedAttempt.optionOrders[qvid]
      );

      return {
        questionVersionId: qvid,
        orderIndex: idx,
        type: snap.type,
        stemMd: snap.stemMd,
        stimulusMd: snap.stimulusMd ?? snap.group?.stimulusMd ?? null,
        mediaAssetKey: snap.mediaAssetKey ?? snap.group?.mediaAssetKey ?? null,
        cropAssetKey: snap.cropAssetKey ?? null,
        options: orderedOptions,
        marks: qq.marks_override ?? snap.marks ?? 1,
        negativeMarks: qq.negative_marks_override ?? snap.negativeMarks ?? 0,
        submittedAnswer: ans?.answer ?? null,
        answerKey: snap.answerKey ?? null,
        shortAnswerRules: snap.shortAnswerRules ?? null,
        explanationMd: snap.explanationMd ?? null,
        isCorrect: ans?.isCorrect ?? false,
        awardedMarks: ans?.awardedMarks ?? 0,
        manualOverride: ans?.manualOverride ?? null,
        effectiveMarks: ans?.manualOverride ?? ans?.awardedMarks ?? 0,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  return c.json({
    attempt: mappedAttempt,
    resultsReleased: true,
    releaseMode: quiz.results_release_mode,
    endsAt: quiz.ends_at,
    quizTitle: quiz.title,
    quizMode: quiz.mode,
    breakdown,
    badges: badgesRes.results.map((b) => ({
      id: b.id,
      userId: b.user_id,
      badgeCode: b.badge_code,
      title: b.title,
      description: b.description,
      awardedAt: b.awarded_at,
      metadata: safeJsonParse<Record<string, unknown> | null>(b.metadata_json, null),
    })),
    serverNowMs: nowMs,
  });
});

// Manual short-answer (or any question) override by quiz creator/admin
attemptRoutes.patch('/:attemptId/answers/:qvid', async (c) => {
  const actor = c.get('actor')!;
  const attemptId = c.req.param('attemptId');
  const qvid = c.req.param('qvid');

  const attemptRow = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?1')
    .bind(attemptId)
    .first<AttemptRow>();

  if (!attemptRow) {
    return c.json(
      { error: { code: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found.' } },
      404
    );
  }

  const quiz = await c.env.DB.prepare('SELECT * FROM quizzes WHERE id = ?1')
    .bind(attemptRow.quiz_id)
    .first<QuizRow>();

  if (!quiz) {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found.' } },
      404
    );
  }

  if (!isCreatorOrAdmin(quiz, actor)) {
    return c.json(
      {
        error: {
          code: 'FORBIDDEN',
          message: 'Only the quiz creator or an admin can apply manual score overrides.',
        },
      },
      403
    );
  }

  const assignedIds = safeJsonParse<string[]>(attemptRow.assigned_questions_json, []);
  if (!assignedIds.includes(qvid)) {
    return c.json(
      {
        error: {
          code: 'QUESTION_NOT_ASSIGNED',
          message: 'Question version is not part of this attempt.',
        },
      },
      404
    );
  }

  const parsed = await parseJsonBody(c, manualOverrideSchema);
  if (!parsed.ok) return parsed.response;

  const nowIso = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO attempt_answers (
       id, attempt_id, question_version_id, answer_json, is_correct, awarded_marks, manual_override, answered_at
     ) VALUES (?1, ?2, ?3, NULL, NULL, 0, ?4, ?5)
     ON CONFLICT(attempt_id, question_version_id) DO UPDATE SET
       manual_override = excluded.manual_override`
  )
    .bind(randomId('ans'), attemptId, qvid, parsed.data.manualOverride, nowIso)
    .run();

  const [qqRes, ansRes] = await Promise.all([
    c.env.DB.prepare(
      'SELECT * FROM quiz_questions WHERE quiz_id = ?1 ORDER BY order_index ASC'
    )
      .bind(quiz.id)
      .all<QuizQuestionRow>(),
    c.env.DB.prepare('SELECT * FROM attempt_answers WHERE attempt_id = ?1')
      .bind(attemptId)
      .all<AttemptAnswerRow>(),
  ]);

  const qqMap = new Map(qqRes.results.map((r) => [r.question_version_id, r]));
  const { config } = parseQuizConfigAndRelease(quiz.config_json);

  const questionsToGrade = assignedIds
    .map((id) => {
      const qq = qqMap.get(id);
      if (!qq) return null;
      const snap = safeJsonParse<SnapshotPayload>(qq.snapshot_json, {} as SnapshotPayload);
      return {
        questionVersionId: id,
        type: snap.type,
        answerKey: snap.answerKey,
        shortAnswerRules: snap.shortAnswerRules,
        marks: qq.marks_override ?? snap.marks ?? 1,
        negativeMarks: qq.negative_marks_override ?? snap.negativeMarks ?? 0,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const graded = gradeAttempt({
    questions: questionsToGrade,
    answers: ansRes.results.map((r) => ({
      questionVersionId: r.question_version_id,
      answer: safeJsonParse<SubmittedAnswerValue | null>(r.answer_json, null),
      manualOverride: r.manual_override,
    })),
    negativeMarkingFloorZero: config.negativeMarkingFloorZero,
    partialCreditEnabled: config.partialCreditEnabled,
  });

  const targetResult = graded.results.find((r) => r.questionVersionId === qvid);
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE attempt_answers
       SET is_correct = ?1, awarded_marks = ?2
       WHERE attempt_id = ?3 AND question_version_id = ?4`
    ).bind(
      targetResult?.isCorrect ? 1 : 0,
      targetResult?.awardedMarks ?? 0,
      attemptId,
      qvid
    ),
    c.env.DB.prepare(
      `UPDATE attempts
       SET score = ?1,
           max_score = ?2,
           correct_count = ?3,
           incorrect_count = ?4,
           unanswered_count = ?5,
           regraded_at = ?6
       WHERE id = ?7`
    ).bind(
      graded.score,
      graded.maxScore,
      graded.correctCount,
      graded.incorrectCount,
      graded.unansweredCount,
      nowIso,
      attemptId
    ),
  ];

  await c.env.DB.batch(stmts);

  if (attemptRow.user_id) {
    await awardAttemptBadges(c.env.DB, {
      userId: attemptRow.user_id,
      quizId: quiz.id,
      attemptId,
      score: graded.score,
      maxScore: graded.maxScore,
      incorrectCount: graded.incorrectCount,
      unansweredCount: graded.unansweredCount,
      nowIso,
    });
  }

  const [updatedAttempt, updatedAns] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?1')
      .bind(attemptId)
      .first<AttemptRow>(),
    c.env.DB.prepare(
      'SELECT * FROM attempt_answers WHERE attempt_id = ?1 AND question_version_id = ?2'
    )
      .bind(attemptId, qvid)
      .first<AttemptAnswerRow>(),
  ]);

  return c.json({
    attempt: mapAttemptRow(updatedAttempt!),
    updatedAnswer: updatedAns ? mapAttemptAnswerRow(updatedAns) : null,
  });
});

// Advisory activity telemetry logging (never blocks or terminates exam)
attemptRoutes.post('/:attemptId/activity', async (c) => {
  const actor = c.get('actor')!;
  const attemptId = c.req.param('attemptId');

  const attemptRow = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?1')
    .bind(attemptId)
    .first<AttemptRow>();

  if (!attemptRow) {
    return c.json(
      { error: { code: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found.' } },
      404
    );
  }

  if (actor.isGuest && actor.scopedQuizId !== attemptRow.quiz_id) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Guest session is scoped to another quiz.' } },
      403
    );
  }

  if (!isAttemptOwner(attemptRow, actor)) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'You do not own this attempt.' } },
      403
    );
  }

  const parsed = await parseJsonBody(c, activityEventSchema);
  if (!parsed.ok) return parsed.response;

  const id = randomId('act');
  const createdAt = new Date().toISOString();

  await c.env.DB.prepare(
    `INSERT INTO activity_logs (id, attempt_id, event_type, duration_ms, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5)`
  )
    .bind(
      id,
      attemptId,
      parsed.data.eventType,
      parsed.data.durationMs ?? null,
      createdAt
    )
    .run();

  const log: ActivityLog = {
    id,
    attemptId,
    eventType: parsed.data.eventType,
    durationMs: parsed.data.durationMs ?? null,
    createdAt,
  };

  return c.json({ ok: true, log }, 201);
});

attemptRoutes.get('/:attemptId/activity', async (c) => {
  const actor = c.get('actor')!;
  const attemptId = c.req.param('attemptId');

  const attemptRow = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?1')
    .bind(attemptId)
    .first<AttemptRow>();
  if (!attemptRow) {
    return c.json(
      { error: { code: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found.' } },
      404
    );
  }

  const quiz = await c.env.DB.prepare('SELECT * FROM quizzes WHERE id = ?1')
    .bind(attemptRow.quiz_id)
    .first<QuizRow>();
  if (!quiz) {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found.' } },
      404
    );
  }

  if (!isAttemptOwner(attemptRow, actor) && !isCreatorOrAdmin(quiz, actor)) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'You do not have access to activity logs.' } },
      403
    );
  }

  const rows = await c.env.DB.prepare(
    'SELECT * FROM activity_logs WHERE attempt_id = ?1 ORDER BY created_at ASC'
  )
    .bind(attemptId)
    .all<{
      id: string;
      attempt_id: string;
      event_type: ActivityLog['eventType'];
      duration_ms: number | null;
      created_at: string;
    }>();

  return c.json({
    logs: rows.results.map((r) => ({
      id: r.id,
      attemptId: r.attempt_id,
      eventType: r.event_type,
      durationMs: r.duration_ms,
      createdAt: r.created_at,
    })),
  });
});

// Scoped asset retrieval for diagrams/crops belonging to this attempt's assigned questions
attemptRoutes.get('/:attemptId/assets', async (c) => {
  const actor = c.get('actor')!;
  const attemptId = c.req.param('attemptId');
  const key = c.req.query('key')?.trim();

  if (!key || key.includes('..') || key.startsWith('/')) {
    return c.json(
      { error: { code: 'INVALID_ASSET_KEY', message: 'Valid asset key is required.' } },
      400
    );
  }

  const attemptRow = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?1')
    .bind(attemptId)
    .first<AttemptRow>();

  if (!attemptRow) {
    return c.json(
      { error: { code: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found.' } },
      404
    );
  }

  const quiz = await c.env.DB.prepare('SELECT * FROM quizzes WHERE id = ?1')
    .bind(attemptRow.quiz_id)
    .first<QuizRow>();
  if (!quiz) {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found.' } },
      404
    );
  }

  if (actor.isGuest && actor.scopedQuizId !== quiz.id) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Guest session is scoped to another quiz.' } },
      403
    );
  }

  if (!isAttemptOwner(attemptRow, actor) && !isCreatorOrAdmin(quiz, actor)) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'You do not have access to this attempt.' } },
      403
    );
  }

  const assignedSet = new Set(
    safeJsonParse<string[]>(attemptRow.assigned_questions_json, [])
  );
  const qqRes = await c.env.DB.prepare(
    'SELECT question_version_id, snapshot_json FROM quiz_questions WHERE quiz_id = ?1'
  )
    .bind(quiz.id)
    .all<{ question_version_id: string; snapshot_json: string }>();

  let keyAllowed = false;
  for (const row of qqRes.results) {
    if (!assignedSet.has(row.question_version_id)) continue;
    const snap = safeJsonParse<SnapshotPayload>(row.snapshot_json, {} as SnapshotPayload);
    if (
      snap.cropAssetKey === key ||
      snap.mediaAssetKey === key ||
      snap.group?.mediaAssetKey === key ||
      (snap.options ?? []).some((o) => o.mediaAssetKey === key)
    ) {
      keyAllowed = true;
      break;
    }
  }

  if (!keyAllowed) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Asset does not belong to this attempt.' } },
      403
    );
  }

  const storage = createStorageAdapter(c.env);
  const obj = await storage.getObject(key);
  if (!obj) {
    return c.json(
      { error: { code: 'ASSET_NOT_FOUND', message: 'Asset not found.' } },
      404
    );
  }

  return new Response(obj.data as unknown as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': obj.metadata.contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600',
    },
  });
});
