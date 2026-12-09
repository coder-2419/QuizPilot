import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  answerKeySchema,
  createQuizSchema,
  questionOptionSchema,
  quizConfigSchema,
  resultsReleaseModeSchema,
  shortAnswerRulesSchema,
  updateQuizSchema,
  type AnswerKey,
  type QuestionGroup,
  type QuestionOption,
  type QuestionVersion,
  type Quiz,
  type QuizAccessMode,
  type QuizConfig,
  type QuizMode,
  type QuizQuestionSnapshot,
  type QuizRosterEntry,
  type QuizStatus,
  type ResultsReleaseMode,
  type SessionActor,
  type ShortAnswerRules,
  type SubmittedAnswerValue,
} from '@quizpilot/shared';
import { gradeAttempt } from '@quizpilot/shared/grading';
import type { AppEnv } from '../env.js';
import { randomId, sha256Hex } from '../lib/crypto.js';
import { parseJsonBody } from '../lib/validation.js';
import { requireRole } from '../middleware/auth.js';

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
  question_count?: number;
  attempt_count?: number;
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

interface DraftQuestionItem {
  questionId: string;
  poolGroup?: string | null;
  marksOverride?: number | null;
  negativeMarksOverride?: number | null;
}

interface StoredQuizConfigJson extends Partial<QuizConfig> {
  _draftQuestionItems?: DraftQuestionItem[];
  _resultsReleasedAt?: string | null;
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
  status: 'in_progress' | 'submitted' | 'timed_out' | 'regraded';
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

const JOIN_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

function generateUnambiguousJoinCode(length = 8): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += JOIN_CODE_ALPHABET[bytes[i]! % JOIN_CODE_ALPHABET.length]!;
  }
  return out;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function parsePartialJsonBody<T extends Record<string, unknown>>(
  c: Context<AppEnv>,
  schema: z.ZodType<T>
): Promise<{ ok: true; data: Partial<T> } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return {
      ok: false,
      response: c.json(
        { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
        400
      ),
    };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      response: c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Request body must be a JSON object.' } },
        400
      ),
    };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: c.json(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Request validation failed.',
            issues: parsed.error.issues.map((issue) => ({
              path: issue.path.join('.'),
              message: issue.message,
            })),
          },
        },
        400
      ),
    };
  }
  const rawRecord = raw as Record<string, unknown>;
  const filtered: Record<string, unknown> = {};
  for (const key of Object.keys(parsed.data)) {
    if (Object.prototype.hasOwnProperty.call(rawRecord, key)) {
      filtered[key] = parsed.data[key];
    }
  }
  return { ok: true, data: filtered as Partial<T> };
}

function parseStoredConfig(rawJson: string): {
  config: QuizConfig;
  draftQuestionItems: DraftQuestionItem[];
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
    draftQuestionItems: Array.isArray(parsed._draftQuestionItems)
      ? parsed._draftQuestionItems
      : [],
    resultsReleasedAt:
      typeof parsed._resultsReleasedAt === 'string' ? parsed._resultsReleasedAt : null,
  };
}

function serializeStoredConfig(
  config: QuizConfig,
  draftQuestionItems: DraftQuestionItem[],
  resultsReleasedAt: string | null
): string {
  return JSON.stringify({
    ...config,
    _draftQuestionItems: draftQuestionItems,
    _resultsReleasedAt: resultsReleasedAt,
  });
}

function mapQuizRow(row: QuizRow): Quiz & {
  questionCount?: number;
  attemptCount?: number;
  resultsReleasedAt: string | null;
} {
  const { config, resultsReleasedAt } = parseStoredConfig(row.config_json);
  return {
    id: row.id,
    creatorId: row.creator_id,
    title: row.title,
    description: row.description,
    mode: row.mode,
    joinCode: row.join_code,
    accessMode: row.access_mode,
    hasPasscode: Boolean(row.passcode_hash),
    config,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    durationSec: row.duration_sec,
    resultsReleaseMode: row.results_release_mode,
    status: row.status,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    questionCount: row.question_count,
    attemptCount: row.attempt_count,
    resultsReleasedAt,
  };
}

function mapQuizQuestionRow(row: QuizQuestionRow): QuizQuestionSnapshot {
  return {
    id: row.id,
    quizId: row.quiz_id,
    questionVersionId: row.question_version_id,
    orderIndex: row.order_index,
    poolGroup: row.pool_group,
    marksOverride: row.marks_override,
    negativeMarksOverride: row.negative_marks_override,
    snapshot: safeJsonParse<SnapshotPayload>(row.snapshot_json, {} as SnapshotPayload),
  };
}

function canAccessQuiz(row: QuizRow, actor: SessionActor): boolean {
  return actor.role === 'admin' || row.creator_id === actor.userId;
}

async function loadQuizAndCheck(
  c: Context<AppEnv>,
  quizId: string
): Promise<{ ok: true; quiz: QuizRow } | { ok: false; response: Response }> {
  const actor = c.get('actor')!;
  const quiz = await c.env.DB.prepare('SELECT * FROM quizzes WHERE id = ?1')
    .bind(quizId)
    .first<QuizRow>();

  if (!quiz) {
    return {
      ok: false,
      response: c.json(
        { error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found.' } },
        404
      ),
    };
  }

  if (!canAccessQuiz(quiz, actor)) {
    return {
      ok: false,
      response: c.json(
        { error: { code: 'FORBIDDEN', message: 'You do not own this quiz.' } },
        403
      ),
    };
  }

  return { ok: true, quiz };
}

const patchQuizExtendedSchema = updateQuizSchema.extend({
  status: z.enum(['draft', 'published', 'active', 'closed', 'archived']).optional(),
  resultsReleaseMode: resultsReleaseModeSchema.optional(),
});

const publishQuizSchema = z.object({
  questionItems: z
    .array(
      z.object({
        questionId: z.string().min(1),
        poolGroup: z.string().max(64).nullable().optional(),
        marksOverride: z.number().min(0).max(1000).nullable().optional(),
        negativeMarksOverride: z.number().min(0).max(1000).nullable().optional(),
      })
    )
    .max(500)
    .optional(),
});

const rosterUploadSchema = z.object({
  csv: z.string().max(1_000_000).optional(),
  entries: z
    .array(
      z.object({
        identifier: z.string().trim().min(1).max(120),
        displayName: z.string().trim().min(1).max(80),
        maxAttempts: z.number().int().min(1).max(100).default(1),
      })
    )
    .max(2000)
    .optional(),
  replaceAll: z.boolean().default(false),
});

const regradeQuizSchema = z.object({
  patches: z
    .array(
      z.object({
        questionVersionId: z.string().min(1),
        answerKey: answerKeySchema.nullable().optional(),
        shortAnswerRules: shortAnswerRulesSchema.nullable().optional(),
        marks: z.number().min(0).max(1000).optional(),
        negativeMarks: z.number().min(0).max(1000).optional(),
        explanationMd: z.string().max(10000).nullable().optional(),
        stemMd: z.string().trim().min(1).max(20000).optional(),
        options: z.array(questionOptionSchema).max(12).optional(),
      })
    )
    .max(500)
    .default([]),
});

function parseRosterCsv(csvText: string): Array<{
  identifier: string;
  displayName: string;
  maxAttempts: number;
}> {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const entries: Array<{ identifier: string; displayName: string; maxAttempts: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i]!.split(',').map((p) => p.trim().replace(/^"|"$/g, ''));
    if (
      i === 0 &&
      parts[0]?.toLowerCase() === 'identifier' &&
      (parts[1]?.toLowerCase().includes('name') ?? false)
    ) {
      continue;
    }
    const identifier = parts[0] ?? '';
    if (!identifier) continue;
    const displayName = parts[1] || identifier;
    const rawMax = parts[2] ? Number(parts[2]) : 1;
    const maxAttempts =
      Number.isInteger(rawMax) && rawMax >= 1 && rawMax <= 100 ? rawMax : 1;
    entries.push({ identifier, displayName, maxAttempts });
  }
  return entries;
}

async function resolveDraftPreviews(
  db: D1Database,
  items: DraftQuestionItem[]
): Promise<
  Array<
    DraftQuestionItem & {
      questionVersionId: string | null;
      stemMd: string;
      type: string;
      marks: number;
      negativeMarks: number;
      difficulty: string;
      topic: string | null;
    }
  >
> {
  if (items.length === 0) return [];
  const ids = Array.from(new Set(items.map((i) => i.questionId)));
  const placeholders = ids.map((_, idx) => `?${idx + 1}`).join(',');
  const rows = await db
    .prepare(
      `SELECT q.id AS question_id, q.current_version_id,
              qv.type, qv.stem_md, qv.marks, qv.negative_marks, qv.difficulty, qv.topic
       FROM questions q
       JOIN question_versions qv ON qv.id = q.current_version_id
       WHERE q.deleted_at IS NULL AND q.id IN (${placeholders})`
    )
    .bind(...ids)
    .all<{
      question_id: string;
      current_version_id: string;
      type: string;
      stem_md: string;
      marks: number;
      negative_marks: number;
      difficulty: string;
      topic: string | null;
    }>();

  const map = new Map(rows.results.map((r) => [r.question_id, r]));
  return items.map((item) => {
    const row = map.get(item.questionId);
    return {
      ...item,
      questionVersionId: row?.current_version_id ?? null,
      stemMd: row?.stem_md ?? '(Missing or deleted question)',
      type: row?.type ?? 'single_mcq',
      marks: item.marksOverride ?? row?.marks ?? 1,
      negativeMarks: item.negativeMarksOverride ?? row?.negative_marks ?? 0,
      difficulty: row?.difficulty ?? 'medium',
      topic: row?.topic ?? null,
    };
  });
}

export const quizRoutes = new Hono<AppEnv>();

quizRoutes.use('*', requireRole('creator', 'admin'));

// List creator's quizzes
quizRoutes.get('/', async (c) => {
  const actor = c.get('actor')!;
  const whereSql = actor.role === 'admin' ? '' : 'WHERE qz.creator_id = ?1';
  const stmt = c.env.DB.prepare(
    `SELECT qz.*,
       (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = qz.id) AS question_count,
       (SELECT COUNT(*) FROM attempts a WHERE a.quiz_id = qz.id) AS attempt_count
     FROM quizzes qz
     ${whereSql}
     ORDER BY qz.updated_at DESC`
  );
  const res =
    actor.role === 'admin'
      ? await stmt.all<QuizRow>()
      : await stmt.bind(actor.userId).all<QuizRow>();

  return c.json({
    quizzes: res.results.map((row) => {
      const mapped = mapQuizRow(row);
      const { draftQuestionItems } = parseStoredConfig(row.config_json);
      return {
        ...mapped,
        questionCount:
          (mapped.questionCount ?? 0) > 0
            ? mapped.questionCount
            : draftQuestionItems.length,
      };
    }),
  });
});

// Create draft quiz
quizRoutes.post('/', async (c) => {
  const actor = c.get('actor')!;
  const parsed = await parseJsonBody(c, createQuizSchema);
  if (!parsed.ok) return parsed.response;

  const data = parsed.data;
  if (data.startsAt && data.endsAt && Date.parse(data.startsAt) >= Date.parse(data.endsAt)) {
    return c.json(
      {
        error: {
          code: 'INVALID_SCHEDULE',
          message: 'startsAt must be earlier than endsAt.',
        },
      },
      400
    );
  }

  if (data.accessMode === 'passcode' && (!data.passcode || data.passcode.trim().length < 2)) {
    return c.json(
      {
        error: {
          code: 'PASSCODE_REQUIRED',
          message: 'Passcode-protected quizzes require a passcode of at least 2 characters.',
        },
      },
      400
    );
  }

  const passcodeHash = data.passcode ? await sha256Hex(data.passcode) : null;
  const id = randomId('qz');
  const now = new Date().toISOString();

  let joinCode = generateUnambiguousJoinCode(8);
  for (let attempt = 0; attempt < 10; attempt++) {
    const existingCode = await c.env.DB.prepare(
      'SELECT id FROM quizzes WHERE join_code = ?1'
    )
      .bind(joinCode)
      .first<{ id: string }>();
    if (!existingCode) break;
    joinCode = generateUnambiguousJoinCode(8);
  }

  const configJson = serializeStoredConfig(data.config, data.questionItems, null);

  await c.env.DB.prepare(
    `INSERT INTO quizzes (
      id, creator_id, title, description, mode, join_code, passcode_hash,
      access_mode, config_json, starts_at, ends_at, duration_sec,
      results_release_mode, status, published_at, created_at, updated_at
    ) VALUES (
      ?1, ?2, ?3, ?4, ?5, ?6, ?7,
      ?8, ?9, ?10, ?11, ?12,
      ?13, 'draft', NULL, ?14, ?15
    )`
  )
    .bind(
      id,
      actor.userId,
      data.title,
      data.description ?? null,
      data.mode,
      joinCode,
      passcodeHash,
      data.accessMode,
      configJson,
      data.startsAt ?? null,
      data.endsAt ?? null,
      data.durationSec ?? null,
      data.resultsReleaseMode,
      now,
      now
    )
    .run();

  const created = await c.env.DB.prepare('SELECT * FROM quizzes WHERE id = ?1')
    .bind(id)
    .first<QuizRow>();

  return c.json(
    {
      quiz: mapQuizRow(created!),
      questionItems: data.questionItems,
    },
    201
  );
});

// Get single quiz details (snapshots or draft items)
quizRoutes.get('/:id', async (c) => {
  const quizId = c.req.param('id');
  const access = await loadQuizAndCheck(c, quizId);
  if (!access.ok) return access.response;

  const { draftQuestionItems } = parseStoredConfig(access.quiz.config_json);
  const [snapshotsRes, rosterCountRow, draftPreviews] = await Promise.all([
    c.env.DB.prepare(
      'SELECT * FROM quiz_questions WHERE quiz_id = ?1 ORDER BY order_index ASC'
    )
      .bind(quizId)
      .all<QuizQuestionRow>(),
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM quiz_roster WHERE quiz_id = ?1')
      .bind(quizId)
      .first<{ cnt: number }>(),
    access.quiz.status === 'draft'
      ? resolveDraftPreviews(c.env.DB, draftQuestionItems)
      : Promise.resolve([]),
  ]);

  return c.json({
    quiz: mapQuizRow(access.quiz),
    questionItems: draftQuestionItems,
    draftPreviews,
    snapshots: snapshotsRes.results.map(mapQuizQuestionRow),
    rosterCount: Number(rosterCountRow?.cnt ?? 0),
  });
});

// Update quiz
quizRoutes.patch('/:id', async (c) => {
  const quizId = c.req.param('id');
  const access = await loadQuizAndCheck(c, quizId);
  if (!access.ok) return access.response;

  const parsed = await parsePartialJsonBody(c, patchQuizExtendedSchema);
  if (!parsed.ok) return parsed.response;

  const data = parsed.data;
  const currentStored = parseStoredConfig(access.quiz.config_json);

  if (data.questionItems !== undefined && access.quiz.status !== 'draft') {
    return c.json(
      {
        error: {
          code: 'QUIZ_ALREADY_PUBLISHED',
          message:
            'Published quiz questions are immutable snapshots. Create a new quiz or use Errata Regrade.',
        },
      },
      409
    );
  }

  const nextStartsAt =
    data.startsAt !== undefined ? data.startsAt : access.quiz.starts_at;
  const nextEndsAt = data.endsAt !== undefined ? data.endsAt : access.quiz.ends_at;
  if (nextStartsAt && nextEndsAt && Date.parse(nextStartsAt) >= Date.parse(nextEndsAt)) {
    return c.json(
      {
        error: {
          code: 'INVALID_SCHEDULE',
          message: 'startsAt must be earlier than endsAt.',
        },
      },
      400
    );
  }

  const nextAccessMode = data.accessMode ?? access.quiz.access_mode;
  let nextPasscodeHash = access.quiz.passcode_hash;
  if (data.passcode !== undefined) {
    nextPasscodeHash = data.passcode ? await sha256Hex(data.passcode) : null;
  }

  if (nextAccessMode === 'passcode' && !nextPasscodeHash) {
    return c.json(
      {
        error: {
          code: 'PASSCODE_REQUIRED',
          message: 'Passcode-protected quizzes require a passcode.',
        },
      },
      400
    );
  }

  const nextConfig = data.config ?? currentStored.config;
  const nextDraftItems = data.questionItems ?? currentStored.draftQuestionItems;
  const nextReleaseMode =
    data.resultsReleaseMode ?? access.quiz.results_release_mode;
  const nextStatus = data.status ?? access.quiz.status;
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    `UPDATE quizzes
     SET title = ?1,
         description = ?2,
         mode = ?3,
         access_mode = ?4,
         passcode_hash = ?5,
         config_json = ?6,
         starts_at = ?7,
         ends_at = ?8,
         duration_sec = ?9,
         results_release_mode = ?10,
         status = ?11,
         updated_at = ?12
     WHERE id = ?13`
  )
    .bind(
      data.title ?? access.quiz.title,
      data.description !== undefined ? data.description : access.quiz.description,
      data.mode ?? access.quiz.mode,
      nextAccessMode,
      nextPasscodeHash,
      serializeStoredConfig(
        nextConfig,
        nextDraftItems,
        currentStored.resultsReleasedAt
      ),
      nextStartsAt,
      nextEndsAt,
      data.durationSec !== undefined ? data.durationSec : access.quiz.duration_sec,
      nextReleaseMode,
      nextStatus,
      now,
      quizId
    )
    .run();

  const updated = await c.env.DB.prepare('SELECT * FROM quizzes WHERE id = ?1')
    .bind(quizId)
    .first<QuizRow>();

  return c.json({
    quiz: mapQuizRow(updated!),
    questionItems: nextDraftItems,
  });
});

// Delete quiz
quizRoutes.delete('/:id', async (c) => {
  const quizId = c.req.param('id');
  const access = await loadQuizAndCheck(c, quizId);
  if (!access.ok) return access.response;

  await c.env.DB.prepare('DELETE FROM quizzes WHERE id = ?1').bind(quizId).run();
  return c.json({ ok: true });
});

// Publish quiz & snapshot immutable question versions into quiz_questions
quizRoutes.post('/:id/publish', async (c) => {
  const actor = c.get('actor')!;
  const quizId = c.req.param('id');
  const access = await loadQuizAndCheck(c, quizId);
  if (!access.ok) return access.response;

  if (access.quiz.status !== 'draft') {
    return c.json(
      {
        error: {
          code: 'ALREADY_PUBLISHED',
          message: `Quiz is already '${access.quiz.status}'.`,
        },
      },
      409
    );
  }

  let overrideItems: DraftQuestionItem[] | undefined;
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
    const parsed = publishQuizSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid publish payload.' } },
        400
      );
    }
    overrideItems = parsed.data.questionItems;
  }

  const stored = parseStoredConfig(access.quiz.config_json);
  const itemsToPin = overrideItems ?? stored.draftQuestionItems;
  if (itemsToPin.length === 0) {
    return c.json(
      {
        error: {
          code: 'NO_QUESTIONS',
          message: 'Add at least one question before publishing a quiz.',
        },
      },
      400
    );
  }

  // Validate pool availability if pools are configured
  for (const pool of stored.config.pools) {
    const poolCount = itemsToPin.filter((i) => i.poolGroup === pool.poolGroup).length;
    if (poolCount === 0) {
      return c.json(
        {
          error: {
            code: 'EMPTY_POOL',
            message: `Configured pool '${pool.poolGroup}' has no matching questions assigned.`,
          },
        },
        400
      );
    }
  }

  const questionIds = Array.from(new Set(itemsToPin.map((i) => i.questionId)));
  const placeholders = questionIds.map((_, idx) => `?${idx + 1}`).join(',');

  const versionRows = await c.env.DB.prepare(
    `SELECT
       q.id AS q_id,
       q.bank_id AS q_bank_id,
       q.group_id AS q_group_id,
       qb.owner_id AS bank_owner_id,
       qb.is_public AS bank_is_public,
       qv.*,
       qg.id AS g_id,
       qg.title AS g_title,
       qg.stimulus_md AS g_stimulus_md,
       qg.media_asset_key AS g_media_asset_key,
       qg.created_at AS g_created_at
     FROM questions q
     JOIN question_banks qb ON qb.id = q.bank_id
     JOIN question_versions qv ON qv.id = q.current_version_id
     LEFT JOIN question_groups qg ON qg.id = q.group_id
     WHERE q.deleted_at IS NULL AND q.id IN (${placeholders})`
  )
    .bind(...questionIds)
    .all<{
      q_id: string;
      q_bank_id: string;
      q_group_id: string | null;
      bank_owner_id: string;
      bank_is_public: number;
      id: string;
      question_id: string;
      version_num: number;
      type: QuestionVersion['type'];
      stem_md: string;
      options_json: string;
      answer_key_json: string | null;
      short_answer_rules_json: string | null;
      explanation_md: string | null;
      difficulty: QuestionVersion['difficulty'];
      subject: string | null;
      topic: string | null;
      tags_json: string;
      marks: number;
      negative_marks: number;
      source_file_id: string | null;
      source_page: number | null;
      crop_asset_key: string | null;
      extraction_mode: QuestionVersion['extractionMode'];
      review_status: QuestionVersion['reviewStatus'];
      confidence: number | null;
      warnings_json: string;
      content_hash: string;
      created_by: string | null;
      created_at: string;
      g_id: string | null;
      g_title: string | null;
      g_stimulus_md: string | null;
      g_media_asset_key: string | null;
      g_created_at: string | null;
    }>();

  const rowMap = new Map(versionRows.results.map((r) => [r.q_id, r]));

  for (const item of itemsToPin) {
    const found = rowMap.get(item.questionId);
    if (!found) {
      return c.json(
        {
          error: {
            code: 'QUESTION_NOT_FOUND',
            message: `Question '${item.questionId}' was not found or was deleted.`,
          },
        },
        400
      );
    }
    if (
      actor.role !== 'admin' &&
      found.bank_owner_id !== actor.userId &&
      found.bank_is_public !== 1
    ) {
      return c.json(
        {
          error: {
            code: 'FORBIDDEN',
            message: `You do not have access to question '${item.questionId}'.`,
          },
        },
        403
      );
    }
  }

  const now = new Date().toISOString();
  const batchStmts: D1PreparedStatement[] = [
    c.env.DB.prepare('DELETE FROM quiz_questions WHERE quiz_id = ?1').bind(quizId),
  ];

  const seenVersionIds = new Set<string>();
  for (let idx = 0; idx < itemsToPin.length; idx++) {
    const item = itemsToPin[idx]!;
    const row = rowMap.get(item.questionId)!;
    if (seenVersionIds.has(row.id)) {
      continue;
    }
    seenVersionIds.add(row.id);

    const group: QuestionGroup | null = row.g_id
      ? {
          id: row.g_id,
          bankId: row.q_bank_id,
          title: row.g_title,
          stimulusMd: row.g_stimulus_md ?? '',
          mediaAssetKey: row.g_media_asset_key,
          createdAt: row.g_created_at ?? now,
        }
      : null;

    const snapshot: SnapshotPayload = {
      id: row.id,
      questionId: row.question_id,
      versionNum: row.version_num,
      type: row.type,
      stemMd: row.stem_md,
      options: safeJsonParse<QuestionOption[]>(row.options_json, []),
      answerKey: safeJsonParse<AnswerKey | null>(row.answer_key_json, null),
      shortAnswerRules: safeJsonParse<ShortAnswerRules | null>(
        row.short_answer_rules_json,
        null
      ),
      explanationMd: row.explanation_md,
      difficulty: row.difficulty,
      subject: row.subject,
      topic: row.topic,
      tags: safeJsonParse<string[]>(row.tags_json, []),
      marks: item.marksOverride ?? row.marks,
      negativeMarks: item.negativeMarksOverride ?? row.negative_marks,
      sourceFileId: row.source_file_id,
      sourcePage: row.source_page,
      cropAssetKey: row.crop_asset_key,
      extractionMode: row.extraction_mode,
      reviewStatus: row.review_status,
      confidence: row.confidence,
      warnings: safeJsonParse<string[]>(row.warnings_json, []),
      contentHash: row.content_hash,
      createdBy: row.created_by,
      createdAt: row.created_at,
      stimulusMd: group?.stimulusMd ?? null,
      mediaAssetKey: group?.mediaAssetKey ?? null,
      group,
    };

    batchStmts.push(
      c.env.DB.prepare(
        `INSERT INTO quiz_questions (
          id, quiz_id, question_version_id, order_index, pool_group,
          marks_override, negative_marks_override, snapshot_json
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
      ).bind(
        randomId('qq'),
        quizId,
        row.id,
        idx,
        item.poolGroup ?? null,
        item.marksOverride ?? null,
        item.negativeMarksOverride ?? null,
        JSON.stringify(snapshot)
      )
    );
  }

  batchStmts.push(
    c.env.DB.prepare(
      `UPDATE quizzes
       SET status = 'published',
           published_at = ?1,
           updated_at = ?1,
           config_json = ?2
       WHERE id = ?3`
    ).bind(
      now,
      serializeStoredConfig(stored.config, itemsToPin, stored.resultsReleasedAt),
      quizId
    )
  );

  for (let i = 0; i < batchStmts.length; i += 60) {
    await c.env.DB.batch(batchStmts.slice(i, i + 60));
  }

  const [updatedQuiz, snapshotsRes] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM quizzes WHERE id = ?1').bind(quizId).first<QuizRow>(),
    c.env.DB.prepare(
      'SELECT * FROM quiz_questions WHERE quiz_id = ?1 ORDER BY order_index ASC'
    )
      .bind(quizId)
      .all<QuizQuestionRow>(),
  ]);

  return c.json({
    quiz: mapQuizRow(updatedQuiz!),
    snapshots: snapshotsRes.results.map(mapQuizQuestionRow),
  });
});

// Close quiz
quizRoutes.post('/:id/close', async (c) => {
  const quizId = c.req.param('id');
  const access = await loadQuizAndCheck(c, quizId);
  if (!access.ok) return access.response;

  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `UPDATE quizzes SET status = 'closed', updated_at = ?1 WHERE id = ?2`
  )
    .bind(now, quizId)
    .run();

  const updated = await c.env.DB.prepare('SELECT * FROM quizzes WHERE id = ?1')
    .bind(quizId)
    .first<QuizRow>();
  return c.json({ quiz: mapQuizRow(updated!) });
});

// Release results for manual_release quizzes
quizRoutes.post('/:id/release-results', async (c) => {
  const quizId = c.req.param('id');
  const access = await loadQuizAndCheck(c, quizId);
  if (!access.ok) return access.response;

  const stored = parseStoredConfig(access.quiz.config_json);
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    `UPDATE quizzes SET config_json = ?1, updated_at = ?2 WHERE id = ?3`
  )
    .bind(
      serializeStoredConfig(stored.config, stored.draftQuestionItems, now),
      now,
      quizId
    )
    .run();

  const updated = await c.env.DB.prepare('SELECT * FROM quizzes WHERE id = ?1')
    .bind(quizId)
    .first<QuizRow>();
  return c.json({ quiz: mapQuizRow(updated!), resultsReleasedAt: now });
});

// Roster GET
quizRoutes.get('/:id/roster', async (c) => {
  const quizId = c.req.param('id');
  const access = await loadQuizAndCheck(c, quizId);
  if (!access.ok) return access.response;

  const res = await c.env.DB.prepare(
    'SELECT id, quiz_id, identifier, display_name, max_attempts FROM quiz_roster WHERE quiz_id = ?1 ORDER BY identifier ASC'
  )
    .bind(quizId)
    .all<{
      id: string;
      quiz_id: string;
      identifier: string;
      display_name: string;
      max_attempts: number;
    }>();

  const entries: QuizRosterEntry[] = res.results.map((r) => ({
    id: r.id,
    quizId: r.quiz_id,
    identifier: r.identifier,
    displayName: r.display_name,
    maxAttempts: r.max_attempts,
  }));

  return c.json({ entries });
});

// Roster upload (CSV or JSON)
quizRoutes.post('/:id/roster', async (c) => {
  const quizId = c.req.param('id');
  const access = await loadQuizAndCheck(c, quizId);
  if (!access.ok) return access.response;

  const parsed = await parseJsonBody(c, rosterUploadSchema);
  if (!parsed.ok) return parsed.response;

  const entries = parsed.data.csv
    ? parseRosterCsv(parsed.data.csv)
    : (parsed.data.entries ?? []);

  if (entries.length === 0) {
    return c.json(
      { error: { code: 'VALIDATION_ERROR', message: 'No valid roster entries found.' } },
      400
    );
  }

  const stmts: D1PreparedStatement[] = [];
  if (parsed.data.replaceAll) {
    stmts.push(
      c.env.DB.prepare('DELETE FROM quiz_roster WHERE quiz_id = ?1').bind(quizId)
    );
  }

  for (const entry of entries) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO quiz_roster (id, quiz_id, identifier, display_name, max_attempts)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(quiz_id, identifier) DO UPDATE SET
           display_name = excluded.display_name,
           max_attempts = excluded.max_attempts`
      ).bind(
        randomId('rst'),
        quizId,
        entry.identifier.trim(),
        entry.displayName.trim(),
        entry.maxAttempts
      )
    );
  }

  for (let i = 0; i < stmts.length; i += 60) {
    await c.env.DB.batch(stmts.slice(i, i + 60));
  }

  const res = await c.env.DB.prepare(
    'SELECT id, quiz_id, identifier, display_name, max_attempts FROM quiz_roster WHERE quiz_id = ?1 ORDER BY identifier ASC'
  )
    .bind(quizId)
    .all<{
      id: string;
      quiz_id: string;
      identifier: string;
      display_name: string;
      max_attempts: number;
    }>();

  return c.json({
    upsertedCount: entries.length,
    entries: res.results.map((r) => ({
      id: r.id,
      quizId: r.quiz_id,
      identifier: r.identifier,
      displayName: r.display_name,
      maxAttempts: r.max_attempts,
    })),
  });
});

quizRoutes.delete('/:id/roster/:entryId', async (c) => {
  const quizId = c.req.param('id');
  const entryId = c.req.param('entryId');
  const access = await loadQuizAndCheck(c, quizId);
  if (!access.ok) return access.response;

  await c.env.DB.prepare('DELETE FROM quiz_roster WHERE id = ?1 AND quiz_id = ?2')
    .bind(entryId, quizId)
    .run();

  return c.json({ ok: true });
});

// List attempts for a quiz (for creator inspection & manual short-answer overrides)
quizRoutes.get('/:id/attempts', async (c) => {
  const quizId = c.req.param('id');
  const access = await loadQuizAndCheck(c, quizId);
  if (!access.ok) return access.response;

  const includeAnswers = c.req.query('includeAnswers') === '1';

  const attemptsRes = await c.env.DB.prepare(
    'SELECT * FROM attempts WHERE quiz_id = ?1 ORDER BY started_at DESC'
  )
    .bind(quizId)
    .all<AttemptRow>();

  const answersByAttempt = new Map<string, AttemptAnswerRow[]>();
  if (includeAnswers && attemptsRes.results.length > 0) {
    const ansRes = await c.env.DB.prepare(
      `SELECT aa.*
       FROM attempt_answers aa
       JOIN attempts a ON a.id = aa.attempt_id
       WHERE a.quiz_id = ?1`
    )
      .bind(quizId)
      .all<AttemptAnswerRow>();
    for (const row of ansRes.results) {
      const list = answersByAttempt.get(row.attempt_id) ?? [];
      list.push(row);
      answersByAttempt.set(row.attempt_id, list);
    }
  }

  return c.json({
    attempts: attemptsRes.results.map((a) => ({
      id: a.id,
      quizId: a.quiz_id,
      userId: a.user_id,
      guestId: a.guest_id,
      displayName: a.display_name,
      assignedQuestionIds: safeJsonParse<string[]>(a.assigned_questions_json, []),
      startedAt: a.started_at,
      serverDeadlineAt: a.server_deadline_at,
      submittedAt: a.submitted_at,
      status: a.status,
      score: a.score,
      maxScore: a.max_score,
      correctCount: a.correct_count,
      incorrectCount: a.incorrect_count,
      unansweredCount: a.unanswered_count,
      regradedAt: a.regraded_at,
      answers: includeAnswers
        ? (answersByAttempt.get(a.id) ?? []).map((ans) => ({
            id: ans.id,
            attemptId: ans.attempt_id,
            questionVersionId: ans.question_version_id,
            answer: safeJsonParse<SubmittedAnswerValue | null>(ans.answer_json, null),
            isCorrect: ans.is_correct === null ? null : ans.is_correct === 1,
            awardedMarks: ans.awarded_marks,
            manualOverride: ans.manual_override,
            answeredAt: ans.answered_at,
          }))
        : undefined,
    })),
  });
});

// Post-exam Errata Regrade
quizRoutes.post('/:id/regrade', async (c) => {
  const quizId = c.req.param('id');
  const access = await loadQuizAndCheck(c, quizId);
  if (!access.ok) return access.response;

  let patches: z.infer<typeof regradeQuizSchema>['patches'] = [];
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
    const parsed = regradeQuizSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid regrade payload.' } },
        400
      );
    }
    patches = parsed.data.patches;
  }

  const qqRes = await c.env.DB.prepare(
    'SELECT * FROM quiz_questions WHERE quiz_id = ?1 ORDER BY order_index ASC'
  )
    .bind(quizId)
    .all<QuizQuestionRow>();

  if (qqRes.results.length === 0) {
    return c.json(
      {
        error: {
          code: 'NO_SNAPSHOTS',
          message: 'This quiz has no published question snapshots to regrade.',
        },
      },
      400
    );
  }

  const qqByVersionId = new Map<string, QuizQuestionRow>();
  for (const row of qqRes.results) {
    qqByVersionId.set(row.question_version_id, row);
  }

  let updatedQuestions = 0;
  const snapshotMap = new Map<string, SnapshotPayload>();
  const marksMap = new Map<string, { marks: number; negativeMarks: number }>();

  for (const row of qqRes.results) {
    const snap = safeJsonParse<SnapshotPayload>(row.snapshot_json, {} as SnapshotPayload);
    snapshotMap.set(row.question_version_id, snap);
    marksMap.set(row.question_version_id, {
      marks: row.marks_override ?? snap.marks ?? 1,
      negativeMarks: row.negative_marks_override ?? snap.negativeMarks ?? 0,
    });
  }

  const patchStmts: D1PreparedStatement[] = [];
  for (const patch of patches) {
    const row = qqByVersionId.get(patch.questionVersionId);
    if (!row) {
      return c.json(
        {
          error: {
            code: 'SNAPSHOT_NOT_FOUND',
            message: `Question version '${patch.questionVersionId}' is not in this quiz.`,
          },
        },
        404
      );
    }
    const currentSnap = snapshotMap.get(patch.questionVersionId)!;
    const nextMarks = patch.marks ?? row.marks_override ?? currentSnap.marks;
    const nextNegative =
      patch.negativeMarks ?? row.negative_marks_override ?? currentSnap.negativeMarks;

    const updatedSnap: SnapshotPayload = {
      ...currentSnap,
      stemMd: patch.stemMd ?? currentSnap.stemMd,
      options: patch.options ?? currentSnap.options,
      answerKey:
        patch.answerKey !== undefined ? patch.answerKey : currentSnap.answerKey,
      shortAnswerRules:
        patch.shortAnswerRules !== undefined
          ? patch.shortAnswerRules
          : currentSnap.shortAnswerRules,
      explanationMd:
        patch.explanationMd !== undefined
          ? patch.explanationMd
          : currentSnap.explanationMd,
      marks: nextMarks,
      negativeMarks: nextNegative,
    };

    snapshotMap.set(patch.questionVersionId, updatedSnap);
    marksMap.set(patch.questionVersionId, {
      marks: nextMarks,
      negativeMarks: nextNegative,
    });

    patchStmts.push(
      c.env.DB.prepare(
        `UPDATE quiz_questions
         SET snapshot_json = ?1, marks_override = ?2, negative_marks_override = ?3
         WHERE id = ?4`
      ).bind(
        JSON.stringify(updatedSnap),
        patch.marks !== undefined ? patch.marks : row.marks_override,
        patch.negativeMarks !== undefined
          ? patch.negativeMarks
          : row.negative_marks_override,
        row.id
      )
    );
    updatedQuestions++;
  }

  for (let i = 0; i < patchStmts.length; i += 50) {
    await c.env.DB.batch(patchStmts.slice(i, i + 50));
  }

  const { config } = parseStoredConfig(access.quiz.config_json);
  const attemptsRes = await c.env.DB.prepare(
    `SELECT * FROM attempts
     WHERE quiz_id = ?1 AND status IN ('submitted', 'timed_out', 'regraded')`
  )
    .bind(quizId)
    .all<AttemptRow>();

  const now = new Date().toISOString();
  const regradeStmts: D1PreparedStatement[] = [];
  const updatedAttemptSummaries: Array<{
    attemptId: string;
    score: number;
    maxScore: number;
    correctCount: number;
    incorrectCount: number;
    unansweredCount: number;
  }> = [];

  for (const att of attemptsRes.results) {
    const assignedIds = safeJsonParse<string[]>(att.assigned_questions_json, []);
    const ansRes = await c.env.DB.prepare(
      'SELECT * FROM attempt_answers WHERE attempt_id = ?1'
    )
      .bind(att.id)
      .all<AttemptAnswerRow>();

    const existingAnsMap = new Map(
      ansRes.results.map((r) => [r.question_version_id, r])
    );

    const questionsToGrade = assignedIds
      .map((qvid) => {
        const snap = snapshotMap.get(qvid);
        if (!snap) return null;
        const m = marksMap.get(qvid)!;
        return {
          questionVersionId: qvid,
          type: snap.type,
          answerKey: snap.answerKey,
          shortAnswerRules: snap.shortAnswerRules,
          marks: m.marks,
          negativeMarks: m.negativeMarks,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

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

    for (const resItem of graded.results) {
      const existingAns = existingAnsMap.get(resItem.questionVersionId);
      if (existingAns) {
        regradeStmts.push(
          c.env.DB.prepare(
            `UPDATE attempt_answers
             SET is_correct = ?1, awarded_marks = ?2
             WHERE id = ?3`
          ).bind(
            resItem.isCorrect ? 1 : 0,
            resItem.awardedMarks,
            existingAns.id
          )
        );
      }
    }

    regradeStmts.push(
      c.env.DB.prepare(
        `UPDATE attempts
         SET status = 'regraded',
             score = ?1,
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
        now,
        att.id
      )
    );

    if (
      att.user_id &&
      graded.maxScore > 0 &&
      Math.abs(graded.score - graded.maxScore) < 1e-9 &&
      graded.incorrectCount === 0 &&
      graded.unansweredCount === 0
    ) {
      regradeStmts.push(
        c.env.DB.prepare(
          `INSERT OR IGNORE INTO user_badges (id, user_id, badge_code, title, description, metadata_json, awarded_at)
           VALUES (?1, ?2, 'perfect_score', 'Perfect Score', 'Achieved 100% on a QuizPilot assessment.', ?3, ?4)`
        ).bind(
          randomId('bdg'),
          att.user_id,
          JSON.stringify({ quizId, attemptId: att.id }),
          now
        )
      );
    }

    updatedAttemptSummaries.push({
      attemptId: att.id,
      score: graded.score,
      maxScore: graded.maxScore,
      correctCount: graded.correctCount,
      incorrectCount: graded.incorrectCount,
      unansweredCount: graded.unansweredCount,
    });
  }

  for (let i = 0; i < regradeStmts.length; i += 60) {
    await c.env.DB.batch(regradeStmts.slice(i, i + 60));
  }

  return c.json({
    updatedQuestions,
    regradedAttempts: attemptsRes.results.length,
    attempts: updatedAttemptSummaries,
    regradedAt: now,
  });
});
