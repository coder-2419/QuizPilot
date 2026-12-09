import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  answerKeySchema,
  createQuestionBankSchema,
  createQuestionGroupSchema,
  createQuestionSchema,
  difficultyLevelSchema,
  questionOptionSchema,
  questionTypeSchema,
  reviewStatusSchema,
  shortAnswerRulesSchema,
  updateQuestionBankSchema,
  updateQuestionSchema,
  type AnswerKey,
  type DifficultyLevel,
  type ExtractionMode,
  type Question,
  type QuestionBank,
  type QuestionGroup,
  type QuestionOption,
  type QuestionType,
  type QuestionVersion,
  type ReviewStatus,
  type SessionActor,
  type ShortAnswerRules,
} from '@quizpilot/shared';
import {
  computeQuestionContentHash,
  scanQuestionDuplicates,
} from '@quizpilot/shared/duplicates';
import { createStorageAdapter } from '../adapters/storage.js';
import type { AppEnv } from '../env.js';
import { randomId } from '../lib/crypto.js';
import { parseJsonBody } from '../lib/validation.js';
import { requireRole } from '../middleware/auth.js';

interface BankRow {
  id: string;
  owner_id: string;
  title: string;
  description: string | null;
  subject: string | null;
  is_public: number;
  created_at: string;
  updated_at: string;
  question_count?: number;
}

interface GroupRow {
  id: string;
  bank_id: string;
  title: string | null;
  stimulus_md: string;
  media_asset_key: string | null;
  created_at: string;
}

interface QuestionJoinRow {
  q_id: string;
  q_bank_id: string;
  q_group_id: string | null;
  q_current_version_id: string | null;
  q_deleted_at: string | null;
  q_created_at: string;
  q_updated_at: string;
  qv_id: string | null;
  qv_version_num: number | null;
  qv_type: QuestionType | null;
  qv_stem_md: string | null;
  qv_options_json: string | null;
  qv_answer_key_json: string | null;
  qv_short_answer_rules_json: string | null;
  qv_explanation_md: string | null;
  qv_difficulty: DifficultyLevel | null;
  qv_subject: string | null;
  qv_topic: string | null;
  qv_tags_json: string | null;
  qv_marks: number | null;
  qv_negative_marks: number | null;
  qv_source_file_id: string | null;
  qv_source_page: number | null;
  qv_crop_asset_key: string | null;
  qv_extraction_mode: ExtractionMode | null;
  qv_review_status: ReviewStatus | null;
  qv_confidence: number | null;
  qv_warnings_json: string | null;
  qv_content_hash: string | null;
  qv_created_by: string | null;
  qv_created_at: string | null;
  qg_id: string | null;
  qg_title: string | null;
  qg_stimulus_md: string | null;
  qg_media_asset_key: string | null;
  qg_created_at: string | null;
}

interface VersionRow {
  id: string;
  question_id: string;
  version_num: number;
  type: QuestionType;
  stem_md: string;
  options_json: string;
  answer_key_json: string | null;
  short_answer_rules_json: string | null;
  explanation_md: string | null;
  difficulty: DifficultyLevel;
  subject: string | null;
  topic: string | null;
  tags_json: string;
  marks: number;
  negative_marks: number;
  source_file_id: string | null;
  source_page: number | null;
  crop_asset_key: string | null;
  extraction_mode: ExtractionMode;
  review_status: ReviewStatus;
  confidence: number | null;
  warnings_json: string;
  content_hash: string;
  created_by: string | null;
  created_at: string;
}

const updateQuestionGroupSchema = createQuestionGroupSchema.partial();

const bulkQuestionsSchema = z.object({
  action: z.enum(['delete', 'update_metadata', 'assign_group']),
  questionIds: z.array(z.string().min(1)).min(1).max(500),
  groupId: z.string().min(1).nullable().optional(),
  patch: z
    .object({
      difficulty: difficultyLevelSchema.optional(),
      subject: z.string().trim().max(100).nullable().optional(),
      topic: z.string().trim().max(120).nullable().optional(),
      tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
      marks: z.number().min(0).max(1000).optional(),
      negativeMarks: z.number().min(0).max(1000).optional(),
      reviewStatus: reviewStatusSchema.optional(),
    })
    .optional(),
});

const duplicateScanRequestSchema = z.object({
  similarityThreshold: z.number().min(0.3).max(1).optional(),
  ngramSize: z.number().int().min(2).max(6).optional(),
});

const bankImportSchema = z.object({
  format: z.enum(['json', 'csv']).default('json'),
  csv: z.string().max(5_000_000).optional(),
  questions: z.array(z.unknown()).max(1000).optional(),
});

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

function mapBankRow(row: BankRow): QuestionBank {
  return {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    description: row.description,
    subject: row.subject,
    isPublic: row.is_public === 1,
    questionCount: row.question_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapGroupRow(row: GroupRow): QuestionGroup {
  return {
    id: row.id,
    bankId: row.bank_id,
    title: row.title,
    stimulusMd: row.stimulus_md,
    mediaAssetKey: row.media_asset_key,
    createdAt: row.created_at,
  };
}

function mapVersionRow(row: VersionRow): QuestionVersion {
  return {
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
    marks: row.marks,
    negativeMarks: row.negative_marks,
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
  };
}

function mapQuestionJoinRow(row: QuestionJoinRow): Question {
  const currentVersion: QuestionVersion | null = row.qv_id
    ? {
        id: row.qv_id,
        questionId: row.q_id,
        versionNum: row.qv_version_num ?? 1,
        type: row.qv_type ?? 'single_mcq',
        stemMd: row.qv_stem_md ?? '',
        options: safeJsonParse<QuestionOption[]>(row.qv_options_json, []),
        answerKey: safeJsonParse<AnswerKey | null>(row.qv_answer_key_json, null),
        shortAnswerRules: safeJsonParse<ShortAnswerRules | null>(
          row.qv_short_answer_rules_json,
          null
        ),
        explanationMd: row.qv_explanation_md,
        difficulty: row.qv_difficulty ?? 'medium',
        subject: row.qv_subject,
        topic: row.qv_topic,
        tags: safeJsonParse<string[]>(row.qv_tags_json, []),
        marks: row.qv_marks ?? 1,
        negativeMarks: row.qv_negative_marks ?? 0,
        sourceFileId: row.qv_source_file_id,
        sourcePage: row.qv_source_page,
        cropAssetKey: row.qv_crop_asset_key,
        extractionMode: row.qv_extraction_mode ?? 'manual',
        reviewStatus: row.qv_review_status ?? 'approved',
        confidence: row.qv_confidence,
        warnings: safeJsonParse<string[]>(row.qv_warnings_json, []),
        contentHash: row.qv_content_hash ?? '',
        createdBy: row.qv_created_by,
        createdAt: row.qv_created_at ?? row.q_created_at,
      }
    : null;

  const group: QuestionGroup | null = row.qg_id
    ? {
        id: row.qg_id,
        bankId: row.q_bank_id,
        title: row.qg_title,
        stimulusMd: row.qg_stimulus_md ?? '',
        mediaAssetKey: row.qg_media_asset_key,
        createdAt: row.qg_created_at ?? row.q_created_at,
      }
    : null;

  return {
    id: row.q_id,
    bankId: row.q_bank_id,
    groupId: row.q_group_id,
    currentVersionId: row.q_current_version_id,
    currentVersion,
    group,
    deletedAt: row.q_deleted_at,
    createdAt: row.q_created_at,
    updatedAt: row.q_updated_at,
  };
}

function canReadBank(bank: BankRow, actor: SessionActor): boolean {
  return actor.role === 'admin' || bank.owner_id === actor.userId || bank.is_public === 1;
}

function canEditBank(bank: BankRow, actor: SessionActor): boolean {
  return actor.role === 'admin' || bank.owner_id === actor.userId;
}

async function loadBankAndCheck(
  c: Context<AppEnv>,
  bankId: string,
  mode: 'read' | 'write'
): Promise<{ ok: true; bank: BankRow } | { ok: false; response: Response }> {
  const actor = c.get('actor')!;
  const bank = await c.env.DB.prepare('SELECT * FROM question_banks WHERE id = ?1')
    .bind(bankId)
    .first<BankRow>();

  if (!bank) {
    return {
      ok: false,
      response: c.json(
        { error: { code: 'BANK_NOT_FOUND', message: 'Question bank not found.' } },
        404
      ),
    };
  }

  const allowed = mode === 'write' ? canEditBank(bank, actor) : canReadBank(bank, actor);
  if (!allowed) {
    return {
      ok: false,
      response: c.json(
        { error: { code: 'FORBIDDEN', message: 'You do not have access to this bank.' } },
        403
      ),
    };
  }

  return { ok: true, bank };
}

function validateQuestionCoherence(input: {
  type: QuestionType;
  options: QuestionOption[];
  answerKey: AnswerKey | null | undefined;
}): string | null {
  if (input.answerKey && input.answerKey.type !== input.type) {
    return `answerKey.type (${input.answerKey.type}) must match question type (${input.type}).`;
  }

  if (input.type === 'single_mcq') {
    if (input.options.length < 2) {
      return 'Single MCQ questions require at least 2 options.';
    }
    if (input.answerKey?.type === 'single_mcq') {
      const ids = new Set(input.options.map((o) => o.id));
      if (!ids.has(input.answerKey.correctOptionId)) {
        return 'correctOptionId must match one of the option IDs.';
      }
    }
  }

  if (input.type === 'multi_mcq') {
    if (input.options.length < 2) {
      return 'Multi MCQ questions require at least 2 options.';
    }
    if (input.answerKey?.type === 'multi_mcq') {
      const ids = new Set(input.options.map((o) => o.id));
      for (const cid of input.answerKey.correctOptionIds) {
        if (!ids.has(cid)) {
          return `correctOptionIds contains unknown option ID '${cid}'.`;
        }
      }
    }
  }

  return null;
}

const QUESTION_SELECT_SQL = `
  SELECT
    q.id AS q_id,
    q.bank_id AS q_bank_id,
    q.group_id AS q_group_id,
    q.current_version_id AS q_current_version_id,
    q.deleted_at AS q_deleted_at,
    q.created_at AS q_created_at,
    q.updated_at AS q_updated_at,
    qv.id AS qv_id,
    qv.version_num AS qv_version_num,
    qv.type AS qv_type,
    qv.stem_md AS qv_stem_md,
    qv.options_json AS qv_options_json,
    qv.answer_key_json AS qv_answer_key_json,
    qv.short_answer_rules_json AS qv_short_answer_rules_json,
    qv.explanation_md AS qv_explanation_md,
    qv.difficulty AS qv_difficulty,
    qv.subject AS qv_subject,
    qv.topic AS qv_topic,
    qv.tags_json AS qv_tags_json,
    qv.marks AS qv_marks,
    qv.negative_marks AS qv_negative_marks,
    qv.source_file_id AS qv_source_file_id,
    qv.source_page AS qv_source_page,
    qv.crop_asset_key AS qv_crop_asset_key,
    qv.extraction_mode AS qv_extraction_mode,
    qv.review_status AS qv_review_status,
    qv.confidence AS qv_confidence,
    qv.warnings_json AS qv_warnings_json,
    qv.content_hash AS qv_content_hash,
    qv.created_by AS qv_created_by,
    qv.created_at AS qv_created_at,
    qg.id AS qg_id,
    qg.title AS qg_title,
    qg.stimulus_md AS qg_stimulus_md,
    qg.media_asset_key AS qg_media_asset_key,
    qg.created_at AS qg_created_at
  FROM questions q
  LEFT JOIN question_versions qv ON qv.id = q.current_version_id
  LEFT JOIN question_groups qg ON qg.id = q.group_id
`;

async function fetchSingleQuestion(
  db: D1Database,
  bankId: string,
  questionId: string
): Promise<Question | null> {
  const row = await db
    .prepare(
      `${QUESTION_SELECT_SQL}
       WHERE q.bank_id = ?1 AND q.id = ?2 AND q.deleted_at IS NULL`
    )
    .bind(bankId, questionId)
    .first<QuestionJoinRow>();
  return row ? mapQuestionJoinRow(row) : null;
}

function sanitizeCsvCell(value: unknown, neutralizeFormula = true): string {
  const str = value === null || value === undefined ? '' : String(value);
  const neutralized =
    neutralizeFormula && /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  const input = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') {
        i++;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
}

function serializeAnswerKeyForCsv(version: QuestionVersion): string {
  const key = version.answerKey;
  if (!key) return '';
  switch (key.type) {
    case 'single_mcq':
      return key.correctOptionId;
    case 'multi_mcq':
      return key.correctOptionIds.join('|');
    case 'true_false':
      return key.correctBoolean ? 'true' : 'false';
    case 'short_answer':
      return key.acceptedAnswers.join('|');
    case 'numeric':
      return `${key.targetValue}±${key.tolerance}${key.unit ? ` ${key.unit}` : ''}`;
  }
}

function parseCsvQuestionRow(
  rowObj: Record<string, string>
): z.infer<typeof createQuestionSchema> {
  const rawType = (rowObj.type || 'single_mcq').trim().toLowerCase();
  const type = questionTypeSchema.parse(rawType);
  const stemMd = (rowObj.stemMd || rowObj.stem || rowObj.question || '').trim();
  const difficulty = difficultyLevelSchema.parse(
    (rowObj.difficulty || 'medium').trim().toLowerCase()
  );
  const marks = rowObj.marks ? Number(rowObj.marks) : 1;
  const negativeMarks = rowObj.negativeMarks ? Number(rowObj.negativeMarks) : 0;
  const tags = rowObj.tags
    ? rowObj.tags
        .split(/[|;,]/)
        .map((t) => t.trim())
        .filter(Boolean)
    : [];

  let options: QuestionOption[] = [];
  if (rowObj.optionsJson) {
    options = z.array(questionOptionSchema).parse(JSON.parse(rowObj.optionsJson));
  } else {
    const keys = ['optionA', 'optionB', 'optionC', 'optionD', 'optionE', 'optionF'];
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    for (let i = 0; i < keys.length; i++) {
      const val = rowObj[keys[i]!]?.trim();
      if (val) {
        options.push({ id: ids[i]!, textMd: val });
      }
    }
  }

  let answerKey: AnswerKey | null = null;
  if (rowObj.answerKeyJson) {
    answerKey = answerKeySchema.parse(JSON.parse(rowObj.answerKeyJson));
  } else if (rowObj.correctAnswer?.trim()) {
    const rawAns = rowObj.correctAnswer.trim();
    if (type === 'single_mcq') {
      const normalizedId = rawAns.toLowerCase();
      const matchedOpt =
        options.find((o) => o.id.toLowerCase() === normalizedId) ??
        options.find((o) => o.textMd.toLowerCase() === normalizedId);
      answerKey = {
        type: 'single_mcq',
        correctOptionId: matchedOpt ? matchedOpt.id : rawAns,
      };
    } else if (type === 'multi_mcq') {
      const parts = rawAns
        .split(/[|;,]/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => {
          const matched = options.find((o) => o.id.toLowerCase() === p.toLowerCase());
          return matched ? matched.id : p;
        });
      answerKey = {
        type: 'multi_mcq',
        correctOptionIds: parts,
        partialCreditMode: 'proportional_no_penalty',
      };
    } else if (type === 'true_false') {
      answerKey = {
        type: 'true_false',
        correctBoolean: ['true', '1', 'yes', 't'].includes(rawAns.toLowerCase()),
      };
    } else if (type === 'short_answer') {
      answerKey = {
        type: 'short_answer',
        acceptedAnswers: rawAns
          .split(/[|;]/)
          .map((s) => s.trim())
          .filter(Boolean),
      };
    } else if (type === 'numeric') {
      const numMatch = /^([+-]?\d+(?:\.\d+)?)(?:\s*(?:±|\+\/-)\s*(\d+(?:\.\d+)?))?(?:\s+(.*))?$/.exec(
        rawAns
      );
      if (numMatch) {
        answerKey = {
          type: 'numeric',
          targetValue: Number(numMatch[1]),
          tolerance: numMatch[2] ? Number(numMatch[2]) : 0,
          unit: numMatch[3]?.trim() || null,
        };
      }
    }
  }

  const shortAnswerRules = rowObj.shortAnswerRulesJson
    ? shortAnswerRulesSchema.parse(JSON.parse(rowObj.shortAnswerRulesJson))
    : answerKey?.type === 'short_answer'
      ? {
          acceptedAnswers: answerKey.acceptedAnswers,
          caseSensitive: false,
          trimWhitespace: true,
          normalizeWhitespace: true,
        }
      : null;

  return createQuestionSchema.parse({
    type,
    stemMd,
    options,
    answerKey,
    shortAnswerRules,
    explanationMd: rowObj.explanationMd?.trim() || null,
    difficulty,
    subject: rowObj.subject?.trim() || null,
    topic: rowObj.topic?.trim() || null,
    tags,
    marks: Number.isFinite(marks) ? marks : 1,
    negativeMarks: Number.isFinite(negativeMarks) ? negativeMarks : 0,
    extractionMode: 'manual',
    reviewStatus: 'approved',
  });
}

export const bankRoutes = new Hono<AppEnv>();

bankRoutes.use('*', requireRole('creator', 'admin'));

// Serve stored diagram/crop assets to creators/admins
bankRoutes.get('/assets', async (c) => {
  const key = c.req.query('key')?.trim();
  if (!key || key.includes('..') || key.startsWith('/')) {
    return c.json(
      { error: { code: 'INVALID_ASSET_KEY', message: 'Valid asset key is required.' } },
      400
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

// List banks
bankRoutes.get('/', async (c) => {
  const actor = c.get('actor')!;
  const q = c.req.query('q')?.trim();
  const subject = c.req.query('subject')?.trim();
  const includePublic = c.req.query('includePublic') === '1';

  const clauses: string[] = [];
  const params: unknown[] = [];

  if (actor.role !== 'admin') {
    if (includePublic) {
      params.push(actor.userId);
      clauses.push(`(b.owner_id = ?${params.length} OR b.is_public = 1)`);
    } else {
      params.push(actor.userId);
      clauses.push(`b.owner_id = ?${params.length}`);
    }
  }

  if (subject) {
    params.push(subject);
    clauses.push(`LOWER(COALESCE(b.subject, '')) = LOWER(?${params.length})`);
  }

  if (q) {
    params.push(`%${q.toLowerCase()}%`);
    clauses.push(
      `(LOWER(b.title) LIKE ?${params.length} OR LOWER(COALESCE(b.description, '')) LIKE ?${params.length} OR LOWER(COALESCE(b.subject, '')) LIKE ?${params.length})`
    );
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const sql = `
    SELECT b.*,
      (SELECT COUNT(*) FROM questions q WHERE q.bank_id = b.id AND q.deleted_at IS NULL) AS question_count
    FROM question_banks b
    ${whereSql}
    ORDER BY b.updated_at DESC
  `;

  const result = await c.env.DB.prepare(sql)
    .bind(...params)
    .all<BankRow>();

  return c.json({
    banks: result.results.map(mapBankRow),
  });
});

// Create bank
bankRoutes.post('/', async (c) => {
  const actor = c.get('actor')!;
  const parsed = await parseJsonBody(c, createQuestionBankSchema);
  if (!parsed.ok) return parsed.response;

  const id = randomId('bank');
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    `INSERT INTO question_banks (id, owner_id, title, description, subject, is_public, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
  )
    .bind(
      id,
      actor.userId,
      parsed.data.title,
      parsed.data.description ?? null,
      parsed.data.subject ?? null,
      parsed.data.isPublic ? 1 : 0,
      now,
      now
    )
    .run();

  const bank: QuestionBank = {
    id,
    ownerId: actor.userId!,
    title: parsed.data.title,
    description: parsed.data.description ?? null,
    subject: parsed.data.subject ?? null,
    isPublic: parsed.data.isPublic,
    questionCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  return c.json({ bank }, 201);
});

// Get single bank + groups + facets
bankRoutes.get('/:bankId', async (c) => {
  const bankId = c.req.param('bankId');
  const access = await loadBankAndCheck(c, bankId, 'read');
  if (!access.ok) return access.response;

  const [countRow, groupsRes, facetsRes] = await Promise.all([
    c.env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM questions WHERE bank_id = ?1 AND deleted_at IS NULL'
    )
      .bind(bankId)
      .first<{ cnt: number }>(),
    c.env.DB.prepare(
      'SELECT * FROM question_groups WHERE bank_id = ?1 ORDER BY created_at DESC'
    )
      .bind(bankId)
      .all<GroupRow>(),
    c.env.DB.prepare(
      `SELECT DISTINCT qv.subject, qv.topic
       FROM questions q
       JOIN question_versions qv ON qv.id = q.current_version_id
       WHERE q.bank_id = ?1 AND q.deleted_at IS NULL`
    )
      .bind(bankId)
      .all<{ subject: string | null; topic: string | null }>(),
  ]);

  const subjects = new Set<string>();
  const topics = new Set<string>();
  for (const row of facetsRes.results) {
    if (row.subject) subjects.add(row.subject);
    if (row.topic) topics.add(row.topic);
  }

  return c.json({
    bank: {
      ...mapBankRow(access.bank),
      questionCount: Number(countRow?.cnt ?? 0),
    },
    groups: groupsRes.results.map(mapGroupRow),
    facets: {
      subjects: Array.from(subjects).sort(),
      topics: Array.from(topics).sort(),
    },
  });
});

// Update bank
bankRoutes.patch('/:bankId', async (c) => {
  const bankId = c.req.param('bankId');
  const access = await loadBankAndCheck(c, bankId, 'write');
  if (!access.ok) return access.response;

  const parsed = await parsePartialJsonBody(c, updateQuestionBankSchema);
  if (!parsed.ok) return parsed.response;

  const now = new Date().toISOString();
  const nextTitle = parsed.data.title ?? access.bank.title;
  const nextDescription =
    parsed.data.description !== undefined
      ? parsed.data.description
      : access.bank.description;
  const nextSubject =
    parsed.data.subject !== undefined ? parsed.data.subject : access.bank.subject;
  const nextPublic =
    parsed.data.isPublic !== undefined
      ? parsed.data.isPublic
        ? 1
        : 0
      : access.bank.is_public;

  await c.env.DB.prepare(
    `UPDATE question_banks
     SET title = ?1, description = ?2, subject = ?3, is_public = ?4, updated_at = ?5
     WHERE id = ?6`
  )
    .bind(nextTitle, nextDescription, nextSubject, nextPublic, now, bankId)
    .run();

  return c.json({
    bank: {
      ...mapBankRow(access.bank),
      title: nextTitle,
      description: nextDescription,
      subject: nextSubject,
      isPublic: nextPublic === 1,
      updatedAt: now,
    },
  });
});

// Delete bank
bankRoutes.delete('/:bankId', async (c) => {
  const bankId = c.req.param('bankId');
  const access = await loadBankAndCheck(c, bankId, 'write');
  if (!access.ok) return access.response;

  const refCheck = await c.env.DB.prepare(
    `SELECT qq.id
     FROM quiz_questions qq
     JOIN question_versions qv ON qv.id = qq.question_version_id
     JOIN questions q ON q.id = qv.question_id
     WHERE q.bank_id = ?1
     LIMIT 1`
  )
    .bind(bankId)
    .first<{ id: string }>();

  if (refCheck) {
    return c.json(
      {
        error: {
          code: 'BANK_IN_USE',
          message:
            'Cannot delete this bank because one or more of its question versions are snapshotted in a published quiz.',
        },
      },
      409
    );
  }

  await c.env.DB.prepare('DELETE FROM question_banks WHERE id = ?1').bind(bankId).run();
  return c.json({ ok: true });
});

// List question groups
bankRoutes.get('/:bankId/groups', async (c) => {
  const bankId = c.req.param('bankId');
  const access = await loadBankAndCheck(c, bankId, 'read');
  if (!access.ok) return access.response;

  const res = await c.env.DB.prepare(
    'SELECT * FROM question_groups WHERE bank_id = ?1 ORDER BY created_at DESC'
  )
    .bind(bankId)
    .all<GroupRow>();

  return c.json({ groups: res.results.map(mapGroupRow) });
});

// Create question group
bankRoutes.post('/:bankId/groups', async (c) => {
  const bankId = c.req.param('bankId');
  const access = await loadBankAndCheck(c, bankId, 'write');
  if (!access.ok) return access.response;

  const parsed = await parseJsonBody(c, createQuestionGroupSchema);
  if (!parsed.ok) return parsed.response;

  const id = randomId('grp');
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    `INSERT INTO question_groups (id, bank_id, title, stimulus_md, media_asset_key, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
  )
    .bind(
      id,
      bankId,
      parsed.data.title ?? null,
      parsed.data.stimulusMd,
      parsed.data.mediaAssetKey ?? null,
      now
    )
    .run();

  return c.json(
    {
      group: {
        id,
        bankId,
        title: parsed.data.title ?? null,
        stimulusMd: parsed.data.stimulusMd,
        mediaAssetKey: parsed.data.mediaAssetKey ?? null,
        createdAt: now,
      },
    },
    201
  );
});

// Update question group
bankRoutes.patch('/:bankId/groups/:groupId', async (c) => {
  const bankId = c.req.param('bankId');
  const groupId = c.req.param('groupId');
  const access = await loadBankAndCheck(c, bankId, 'write');
  if (!access.ok) return access.response;

  const existing = await c.env.DB.prepare(
    'SELECT * FROM question_groups WHERE id = ?1 AND bank_id = ?2'
  )
    .bind(groupId, bankId)
    .first<GroupRow>();
  if (!existing) {
    return c.json(
      { error: { code: 'GROUP_NOT_FOUND', message: 'Question group not found.' } },
      404
    );
  }

  const parsed = await parsePartialJsonBody(c, updateQuestionGroupSchema);
  if (!parsed.ok) return parsed.response;

  const nextTitle =
    parsed.data.title !== undefined ? parsed.data.title : existing.title;
  const nextStimulus = parsed.data.stimulusMd ?? existing.stimulus_md;
  const nextMedia =
    parsed.data.mediaAssetKey !== undefined
      ? parsed.data.mediaAssetKey
      : existing.media_asset_key;

  await c.env.DB.prepare(
    `UPDATE question_groups
     SET title = ?1, stimulus_md = ?2, media_asset_key = ?3
     WHERE id = ?4 AND bank_id = ?5`
  )
    .bind(nextTitle, nextStimulus, nextMedia, groupId, bankId)
    .run();

  return c.json({
    group: {
      id: existing.id,
      bankId,
      title: nextTitle,
      stimulusMd: nextStimulus,
      mediaAssetKey: nextMedia,
      createdAt: existing.created_at,
    },
  });
});

// Delete question group
bankRoutes.delete('/:bankId/groups/:groupId', async (c) => {
  const bankId = c.req.param('bankId');
  const groupId = c.req.param('groupId');
  const access = await loadBankAndCheck(c, bankId, 'write');
  if (!access.ok) return access.response;

  const res = await c.env.DB.prepare(
    'DELETE FROM question_groups WHERE id = ?1 AND bank_id = ?2'
  )
    .bind(groupId, bankId)
    .run();

  if ((res.meta?.changes ?? 0) === 0) {
    return c.json(
      { error: { code: 'GROUP_NOT_FOUND', message: 'Question group not found.' } },
      404
    );
  }
  return c.json({ ok: true });
});

// Paginated question list & search (supports 300+ questions)
bankRoutes.get('/:bankId/questions', async (c) => {
  const bankId = c.req.param('bankId');
  const access = await loadBankAndCheck(c, bankId, 'read');
  if (!access.ok) return access.response;

  const page = Math.max(1, Number(c.req.query('page') || 1) || 1);
  const rawPageSize = Number(c.req.query('pageSize') || c.req.query('limit') || 25) || 25;
  const pageSize = Math.min(100, Math.max(1, rawPageSize));
  const offset = (page - 1) * pageSize;

  const subject = c.req.query('subject')?.trim();
  const topic = c.req.query('topic')?.trim();
  const difficulty = c.req.query('difficulty')?.trim();
  const type = c.req.query('type')?.trim();
  const reviewStatus = c.req.query('reviewStatus')?.trim();
  const groupId = c.req.query('groupId')?.trim();
  const tag = c.req.query('tag')?.trim();
  const qText = c.req.query('q')?.trim();

  const clauses: string[] = ['q.bank_id = ?1', 'q.deleted_at IS NULL'];
  const params: unknown[] = [bankId];

  if (subject) {
    params.push(subject);
    clauses.push(`LOWER(COALESCE(qv.subject, '')) = LOWER(?${params.length})`);
  }
  if (topic) {
    params.push(topic);
    clauses.push(`LOWER(COALESCE(qv.topic, '')) = LOWER(?${params.length})`);
  }
  if (difficulty && difficultyLevelSchema.safeParse(difficulty).success) {
    params.push(difficulty);
    clauses.push(`qv.difficulty = ?${params.length}`);
  }
  if (type && questionTypeSchema.safeParse(type).success) {
    params.push(type);
    clauses.push(`qv.type = ?${params.length}`);
  }
  if (reviewStatus && reviewStatusSchema.safeParse(reviewStatus).success) {
    params.push(reviewStatus);
    clauses.push(`qv.review_status = ?${params.length}`);
  }
  if (groupId) {
    params.push(groupId);
    clauses.push(`q.group_id = ?${params.length}`);
  }
  if (tag) {
    params.push(`%"${tag.toLowerCase()}"%`);
    clauses.push(`LOWER(COALESCE(qv.tags_json, '[]')) LIKE ?${params.length}`);
  }
  if (qText) {
    params.push(`%${qText.toLowerCase()}%`);
    const p = `?${params.length}`;
    clauses.push(
      `(LOWER(COALESCE(qv.stem_md, '')) LIKE ${p}
        OR LOWER(COALESCE(qv.topic, '')) LIKE ${p}
        OR LOWER(COALESCE(qv.subject, '')) LIKE ${p}
        OR LOWER(COALESCE(qv.tags_json, '')) LIKE ${p}
        OR LOWER(COALESCE(qv.explanation_md, '')) LIKE ${p}
        OR LOWER(COALESCE(qv.options_json, '')) LIKE ${p})`
    );
  }

  const whereSql = `WHERE ${clauses.join(' AND ')}`;

  const countSql = `
    SELECT COUNT(*) AS total
    FROM questions q
    LEFT JOIN question_versions qv ON qv.id = q.current_version_id
    ${whereSql}
  `;
  const countRow = await c.env.DB.prepare(countSql)
    .bind(...params)
    .first<{ total: number }>();
  const total = Number(countRow?.total ?? 0);

  const listParams = [...params, pageSize, offset];
  const limitParam = `?${params.length + 1}`;
  const offsetParam = `?${params.length + 2}`;

  const listSql = `
    ${QUESTION_SELECT_SQL}
    ${whereSql}
    ORDER BY q.created_at DESC, q.id ASC
    LIMIT ${limitParam} OFFSET ${offsetParam}
  `;
  const rows = await c.env.DB.prepare(listSql)
    .bind(...listParams)
    .all<QuestionJoinRow>();

  return c.json({
    items: rows.results.map(mapQuestionJoinRow),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  });
});

// Create question (v1 immutable version)
bankRoutes.post('/:bankId/questions', async (c) => {
  const actor = c.get('actor')!;
  const bankId = c.req.param('bankId');
  const access = await loadBankAndCheck(c, bankId, 'write');
  if (!access.ok) return access.response;

  const parsed = await parseJsonBody(c, createQuestionSchema);
  if (!parsed.ok) return parsed.response;

  const coherenceError = validateQuestionCoherence({
    type: parsed.data.type,
    options: parsed.data.options,
    answerKey: parsed.data.answerKey,
  });
  if (coherenceError) {
    return c.json(
      { error: { code: 'VALIDATION_ERROR', message: coherenceError } },
      400
    );
  }

  if (parsed.data.groupId) {
    const grp = await c.env.DB.prepare(
      'SELECT id FROM question_groups WHERE id = ?1 AND bank_id = ?2'
    )
      .bind(parsed.data.groupId, bankId)
      .first<{ id: string }>();
    if (!grp) {
      return c.json(
        { error: { code: 'GROUP_NOT_FOUND', message: 'Question group not found in this bank.' } },
        400
      );
    }
  }

  const questionId = randomId('q');
  const versionId = randomId('qv');
  const now = new Date().toISOString();
  const contentHash = await computeQuestionContentHash({
    type: parsed.data.type,
    stemMd: parsed.data.stemMd,
    options: parsed.data.options,
  });

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO questions (id, bank_id, group_id, current_version_id, deleted_at, created_at, updated_at)
       VALUES (?1, ?2, ?3, NULL, NULL, ?4, ?5)`
    ).bind(questionId, bankId, parsed.data.groupId ?? null, now, now),
    c.env.DB.prepare(
      `INSERT INTO question_versions (
        id, question_id, version_num, type, stem_md, options_json, answer_key_json,
        short_answer_rules_json, explanation_md, difficulty, subject, topic, tags_json,
        marks, negative_marks, source_file_id, source_page, crop_asset_key,
        extraction_mode, review_status, confidence, warnings_json, content_hash,
        created_by, created_at
      ) VALUES (
        ?1, ?2, 1, ?3, ?4, ?5, ?6,
        ?7, ?8, ?9, ?10, ?11, ?12,
        ?13, ?14, ?15, ?16, ?17,
        ?18, ?19, ?20, ?21, ?22,
        ?23, ?24
      )`
    ).bind(
      versionId,
      questionId,
      parsed.data.type,
      parsed.data.stemMd,
      JSON.stringify(parsed.data.options),
      parsed.data.answerKey ? JSON.stringify(parsed.data.answerKey) : null,
      parsed.data.shortAnswerRules ? JSON.stringify(parsed.data.shortAnswerRules) : null,
      parsed.data.explanationMd ?? null,
      parsed.data.difficulty,
      parsed.data.subject ?? access.bank.subject ?? null,
      parsed.data.topic ?? null,
      JSON.stringify(parsed.data.tags),
      parsed.data.marks,
      parsed.data.negativeMarks,
      parsed.data.sourceFileId ?? null,
      parsed.data.sourcePage ?? null,
      parsed.data.cropAssetKey ?? null,
      parsed.data.extractionMode,
      parsed.data.reviewStatus,
      parsed.data.confidence ?? null,
      JSON.stringify(parsed.data.warnings),
      contentHash,
      actor.userId,
      now
    ),
    c.env.DB.prepare(
      'UPDATE questions SET current_version_id = ?1 WHERE id = ?2'
    ).bind(versionId, questionId),
    c.env.DB.prepare(
      'UPDATE question_banks SET updated_at = ?1 WHERE id = ?2'
    ).bind(now, bankId),
  ]);

  const created = await fetchSingleQuestion(c.env.DB, bankId, questionId);
  return c.json({ question: created }, 201);
});

// Bulk actions on questions
bankRoutes.post('/:bankId/questions/bulk', async (c) => {
  const actor = c.get('actor')!;
  const bankId = c.req.param('bankId');
  const access = await loadBankAndCheck(c, bankId, 'write');
  if (!access.ok) return access.response;

  const parsed = await parseJsonBody(c, bulkQuestionsSchema);
  if (!parsed.ok) return parsed.response;

  const now = new Date().toISOString();
  const ids = Array.from(new Set(parsed.data.questionIds));
  const placeholders = ids.map((_, idx) => `?${idx + 2}`).join(',');

  if (parsed.data.action === 'delete') {
    const res = await c.env.DB.prepare(
      `UPDATE questions
       SET deleted_at = ?1, updated_at = ?1
       WHERE bank_id = ?${ids.length + 2} AND deleted_at IS NULL AND id IN (${placeholders})`
    )
      .bind(now, ...ids, bankId)
      .run();

    await c.env.DB.prepare(
      'UPDATE question_banks SET updated_at = ?1 WHERE id = ?2'
    )
      .bind(now, bankId)
      .run();

    return c.json({ ok: true, affectedCount: res.meta?.changes ?? 0 });
  }

  if (parsed.data.action === 'assign_group') {
    const groupId = parsed.data.groupId ?? null;
    if (groupId) {
      const grp = await c.env.DB.prepare(
        'SELECT id FROM question_groups WHERE id = ?1 AND bank_id = ?2'
      )
        .bind(groupId, bankId)
        .first<{ id: string }>();
      if (!grp) {
        return c.json(
          { error: { code: 'GROUP_NOT_FOUND', message: 'Target group not found.' } },
          404
        );
      }
    }

    const qMarks = ids.map((_, idx) => `?${idx + 3}`).join(',');
    const res = await c.env.DB.prepare(
      `UPDATE questions
       SET group_id = ?1, updated_at = ?2
       WHERE bank_id = ?${ids.length + 3} AND deleted_at IS NULL AND id IN (${qMarks})`
    )
      .bind(groupId, now, ...ids, bankId)
      .run();

    return c.json({ ok: true, affectedCount: res.meta?.changes ?? 0 });
  }

  // update_metadata: create new immutable versions
  const patch = parsed.data.patch ?? {};
  const qMarks = ids.map((_, idx) => `?${idx + 2}`).join(',');
  const existingRows = await c.env.DB.prepare(
    `${QUESTION_SELECT_SQL}
     WHERE q.bank_id = ?1 AND q.deleted_at IS NULL AND q.id IN (${qMarks})`
  )
    .bind(bankId, ...ids)
    .all<QuestionJoinRow>();

  if (existingRows.results.length === 0) {
    return c.json({ ok: true, affectedCount: 0 });
  }

  const statements: D1PreparedStatement[] = [];
  for (const row of existingRows.results) {
    const current = mapQuestionJoinRow(row).currentVersion;
    if (!current) continue;

    const maxRow = await c.env.DB.prepare(
      'SELECT MAX(version_num) AS max_ver FROM question_versions WHERE question_id = ?1'
    )
      .bind(row.q_id)
      .first<{ max_ver: number | null }>();
    const nextVersionNum = Number(maxRow?.max_ver ?? current.versionNum) + 1;
    const nextVersionId = randomId('qv');

    statements.push(
      c.env.DB.prepare(
        `INSERT INTO question_versions (
          id, question_id, version_num, type, stem_md, options_json, answer_key_json,
          short_answer_rules_json, explanation_md, difficulty, subject, topic, tags_json,
          marks, negative_marks, source_file_id, source_page, crop_asset_key,
          extraction_mode, review_status, confidence, warnings_json, content_hash,
          created_by, created_at
        ) VALUES (
          ?1, ?2, ?3, ?4, ?5, ?6, ?7,
          ?8, ?9, ?10, ?11, ?12, ?13,
          ?14, ?15, ?16, ?17, ?18,
          ?19, ?20, ?21, ?22, ?23,
          ?24, ?25
        )`
      ).bind(
        nextVersionId,
        row.q_id,
        nextVersionNum,
        current.type,
        current.stemMd,
        JSON.stringify(current.options),
        current.answerKey ? JSON.stringify(current.answerKey) : null,
        current.shortAnswerRules ? JSON.stringify(current.shortAnswerRules) : null,
        current.explanationMd,
        patch.difficulty ?? current.difficulty,
        patch.subject !== undefined ? patch.subject : current.subject,
        patch.topic !== undefined ? patch.topic : current.topic,
        JSON.stringify(patch.tags ?? current.tags),
        patch.marks ?? current.marks,
        patch.negativeMarks ?? current.negativeMarks,
        current.sourceFileId,
        current.sourcePage,
        current.cropAssetKey,
        current.extractionMode,
        patch.reviewStatus ?? current.reviewStatus,
        current.confidence,
        JSON.stringify(current.warnings),
        current.contentHash,
        actor.userId,
        now
      ),
      c.env.DB.prepare(
        'UPDATE questions SET current_version_id = ?1, updated_at = ?2 WHERE id = ?3'
      ).bind(nextVersionId, now, row.q_id)
    );
  }

  for (let i = 0; i < statements.length; i += 50) {
    await c.env.DB.batch(statements.slice(i, i + 50));
  }

  await c.env.DB.prepare('UPDATE question_banks SET updated_at = ?1 WHERE id = ?2')
    .bind(now, bankId)
    .run();

  return c.json({ ok: true, affectedCount: existingRows.results.length });
});

// Get single question
bankRoutes.get('/:bankId/questions/:questionId', async (c) => {
  const bankId = c.req.param('bankId');
  const questionId = c.req.param('questionId');
  const access = await loadBankAndCheck(c, bankId, 'read');
  if (!access.ok) return access.response;

  const question = await fetchSingleQuestion(c.env.DB, bankId, questionId);
  if (!question) {
    return c.json(
      { error: { code: 'QUESTION_NOT_FOUND', message: 'Question not found.' } },
      404
    );
  }
  return c.json({ question });
});

async function handleUpdateQuestion(
  c: Context<AppEnv>,
  bankId: string,
  questionId: string
): Promise<Response> {
  const actor = c.get('actor')!;
  const access = await loadBankAndCheck(c, bankId, 'write');
  if (!access.ok) return access.response;

  const existing = await fetchSingleQuestion(c.env.DB, bankId, questionId);
  if (!existing || !existing.currentVersion) {
    return c.json(
      { error: { code: 'QUESTION_NOT_FOUND', message: 'Question not found.' } },
      404
    );
  }

  const parsed = await parsePartialJsonBody(c, updateQuestionSchema);
  if (!parsed.ok) return parsed.response;

  const cur = existing.currentVersion;
  const nextType = parsed.data.type ?? cur.type;
  const nextStemMd = parsed.data.stemMd ?? cur.stemMd;
  const nextOptions = parsed.data.options ?? cur.options;
  const nextAnswerKey =
    parsed.data.answerKey !== undefined ? parsed.data.answerKey : cur.answerKey;
  const nextShortRules =
    parsed.data.shortAnswerRules !== undefined
      ? parsed.data.shortAnswerRules
      : cur.shortAnswerRules;
  const nextGroupId =
    parsed.data.groupId !== undefined ? parsed.data.groupId : existing.groupId;

  const coherenceError = validateQuestionCoherence({
    type: nextType,
    options: nextOptions,
    answerKey: nextAnswerKey,
  });
  if (coherenceError) {
    return c.json(
      { error: { code: 'VALIDATION_ERROR', message: coherenceError } },
      400
    );
  }

  if (nextGroupId) {
    const grp = await c.env.DB.prepare(
      'SELECT id FROM question_groups WHERE id = ?1 AND bank_id = ?2'
    )
      .bind(nextGroupId, bankId)
      .first<{ id: string }>();
    if (!grp) {
      return c.json(
        { error: { code: 'GROUP_NOT_FOUND', message: 'Question group not found in this bank.' } },
        400
      );
    }
  }

  const maxRow = await c.env.DB.prepare(
    'SELECT MAX(version_num) AS max_ver FROM question_versions WHERE question_id = ?1'
  )
    .bind(questionId)
    .first<{ max_ver: number | null }>();
  const nextVersionNum = Number(maxRow?.max_ver ?? cur.versionNum) + 1;
  const nextVersionId = randomId('qv');
  const now = new Date().toISOString();
  const contentHash = await computeQuestionContentHash({
    type: nextType,
    stemMd: nextStemMd,
    options: nextOptions,
  });

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO question_versions (
        id, question_id, version_num, type, stem_md, options_json, answer_key_json,
        short_answer_rules_json, explanation_md, difficulty, subject, topic, tags_json,
        marks, negative_marks, source_file_id, source_page, crop_asset_key,
        extraction_mode, review_status, confidence, warnings_json, content_hash,
        created_by, created_at
      ) VALUES (
        ?1, ?2, ?3, ?4, ?5, ?6, ?7,
        ?8, ?9, ?10, ?11, ?12, ?13,
        ?14, ?15, ?16, ?17, ?18,
        ?19, ?20, ?21, ?22, ?23,
        ?24, ?25
      )`
    ).bind(
      nextVersionId,
      questionId,
      nextVersionNum,
      nextType,
      nextStemMd,
      JSON.stringify(nextOptions),
      nextAnswerKey ? JSON.stringify(nextAnswerKey) : null,
      nextShortRules ? JSON.stringify(nextShortRules) : null,
      parsed.data.explanationMd !== undefined
        ? parsed.data.explanationMd
        : cur.explanationMd,
      parsed.data.difficulty ?? cur.difficulty,
      parsed.data.subject !== undefined ? parsed.data.subject : cur.subject,
      parsed.data.topic !== undefined ? parsed.data.topic : cur.topic,
      JSON.stringify(parsed.data.tags ?? cur.tags),
      parsed.data.marks ?? cur.marks,
      parsed.data.negativeMarks ?? cur.negativeMarks,
      parsed.data.sourceFileId !== undefined
        ? parsed.data.sourceFileId
        : cur.sourceFileId,
      parsed.data.sourcePage !== undefined ? parsed.data.sourcePage : cur.sourcePage,
      parsed.data.cropAssetKey !== undefined
        ? parsed.data.cropAssetKey
        : cur.cropAssetKey,
      parsed.data.extractionMode ?? cur.extractionMode,
      parsed.data.reviewStatus ?? cur.reviewStatus,
      parsed.data.confidence !== undefined ? parsed.data.confidence : cur.confidence,
      JSON.stringify(parsed.data.warnings ?? cur.warnings),
      contentHash,
      actor.userId,
      now
    ),
    c.env.DB.prepare(
      `UPDATE questions
       SET group_id = ?1, current_version_id = ?2, updated_at = ?3
       WHERE id = ?4`
    ).bind(nextGroupId ?? null, nextVersionId, now, questionId),
    c.env.DB.prepare('UPDATE question_banks SET updated_at = ?1 WHERE id = ?2').bind(
      now,
      bankId
    ),
  ]);

  const updated = await fetchSingleQuestion(c.env.DB, bankId, questionId);
  return c.json({ question: updated });
}

bankRoutes.patch('/:bankId/questions/:questionId', (c) =>
  handleUpdateQuestion(c, c.req.param('bankId'), c.req.param('questionId'))
);
bankRoutes.put('/:bankId/questions/:questionId', (c) =>
  handleUpdateQuestion(c, c.req.param('bankId'), c.req.param('questionId'))
);

// Soft delete question
bankRoutes.delete('/:bankId/questions/:questionId', async (c) => {
  const bankId = c.req.param('bankId');
  const questionId = c.req.param('questionId');
  const access = await loadBankAndCheck(c, bankId, 'write');
  if (!access.ok) return access.response;

  const now = new Date().toISOString();
  const res = await c.env.DB.prepare(
    `UPDATE questions
     SET deleted_at = ?1, updated_at = ?1
     WHERE id = ?2 AND bank_id = ?3 AND deleted_at IS NULL`
  )
    .bind(now, questionId, bankId)
    .run();

  if ((res.meta?.changes ?? 0) === 0) {
    return c.json(
      { error: { code: 'QUESTION_NOT_FOUND', message: 'Question not found.' } },
      404
    );
  }

  await c.env.DB.prepare('UPDATE question_banks SET updated_at = ?1 WHERE id = ?2')
    .bind(now, bankId)
    .run();

  return c.json({ ok: true });
});

// Version history
bankRoutes.get('/:bankId/questions/:questionId/versions', async (c) => {
  const bankId = c.req.param('bankId');
  const questionId = c.req.param('questionId');
  const access = await loadBankAndCheck(c, bankId, 'read');
  if (!access.ok) return access.response;

  const qRow = await c.env.DB.prepare(
    'SELECT id, current_version_id FROM questions WHERE id = ?1 AND bank_id = ?2 AND deleted_at IS NULL'
  )
    .bind(questionId, bankId)
    .first<{ id: string; current_version_id: string | null }>();

  if (!qRow) {
    return c.json(
      { error: { code: 'QUESTION_NOT_FOUND', message: 'Question not found.' } },
      404
    );
  }

  const versionsRes = await c.env.DB.prepare(
    'SELECT * FROM question_versions WHERE question_id = ?1 ORDER BY version_num DESC'
  )
    .bind(questionId)
    .all<VersionRow>();

  return c.json({
    questionId,
    currentVersionId: qRow.current_version_id,
    versions: versionsRes.results.map(mapVersionRow),
  });
});

// Restore historical version by appending a new immutable version
bankRoutes.post('/:bankId/questions/:questionId/versions/:versionId/restore', async (c) => {
  const actor = c.get('actor')!;
  const bankId = c.req.param('bankId');
  const questionId = c.req.param('questionId');
  const versionId = c.req.param('versionId');
  const access = await loadBankAndCheck(c, bankId, 'write');
  if (!access.ok) return access.response;

  const qRow = await c.env.DB.prepare(
    'SELECT id FROM questions WHERE id = ?1 AND bank_id = ?2 AND deleted_at IS NULL'
  )
    .bind(questionId, bankId)
    .first<{ id: string }>();
  if (!qRow) {
    return c.json(
      { error: { code: 'QUESTION_NOT_FOUND', message: 'Question not found.' } },
      404
    );
  }

  const targetRow = await c.env.DB.prepare(
    'SELECT * FROM question_versions WHERE id = ?1 AND question_id = ?2'
  )
    .bind(versionId, questionId)
    .first<VersionRow>();
  if (!targetRow) {
    return c.json(
      { error: { code: 'VERSION_NOT_FOUND', message: 'Question version not found.' } },
      404
    );
  }

  const maxRow = await c.env.DB.prepare(
    'SELECT MAX(version_num) AS max_ver FROM question_versions WHERE question_id = ?1'
  )
    .bind(questionId)
    .first<{ max_ver: number | null }>();
  const nextVersionNum = Number(maxRow?.max_ver ?? targetRow.version_num) + 1;
  const newVersionId = randomId('qv');
  const now = new Date().toISOString();

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO question_versions (
        id, question_id, version_num, type, stem_md, options_json, answer_key_json,
        short_answer_rules_json, explanation_md, difficulty, subject, topic, tags_json,
        marks, negative_marks, source_file_id, source_page, crop_asset_key,
        extraction_mode, review_status, confidence, warnings_json, content_hash,
        created_by, created_at
      ) VALUES (
        ?1, ?2, ?3, ?4, ?5, ?6, ?7,
        ?8, ?9, ?10, ?11, ?12, ?13,
        ?14, ?15, ?16, ?17, ?18,
        ?19, ?20, ?21, ?22, ?23,
        ?24, ?25
      )`
    ).bind(
      newVersionId,
      questionId,
      nextVersionNum,
      targetRow.type,
      targetRow.stem_md,
      targetRow.options_json,
      targetRow.answer_key_json,
      targetRow.short_answer_rules_json,
      targetRow.explanation_md,
      targetRow.difficulty,
      targetRow.subject,
      targetRow.topic,
      targetRow.tags_json,
      targetRow.marks,
      targetRow.negative_marks,
      targetRow.source_file_id,
      targetRow.source_page,
      targetRow.crop_asset_key,
      targetRow.extraction_mode,
      targetRow.review_status,
      targetRow.confidence,
      targetRow.warnings_json,
      targetRow.content_hash,
      actor.userId,
      now
    ),
    c.env.DB.prepare(
      'UPDATE questions SET current_version_id = ?1, updated_at = ?2 WHERE id = ?3'
    ).bind(newVersionId, now, questionId),
  ]);

  const updated = await fetchSingleQuestion(c.env.DB, bankId, questionId);
  return c.json({ question: updated });
});

async function handleDuplicateScan(
  c: Context<AppEnv>,
  bankId: string
): Promise<Response> {
  const access = await loadBankAndCheck(c, bankId, 'read');
  if (!access.ok) return access.response;

  let threshold = Number(c.req.query('threshold') || 0.72);
  let ngramSize = Number(c.req.query('ngramSize') || 3);

  if (c.req.method === 'POST') {
    const rawText = await c.req.text();
    if (rawText.trim().length > 0) {
      let jsonBody: unknown;
      try {
        jsonBody = JSON.parse(rawText);
      } catch {
        return c.json(
          { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
          400
        );
      }
      const parsed = duplicateScanRequestSchema.safeParse(jsonBody);
      if (!parsed.success) {
        return c.json(
          { error: { code: 'VALIDATION_ERROR', message: 'Invalid duplicate scan options.' } },
          400
        );
      }
      if (parsed.data.similarityThreshold !== undefined) {
        threshold = parsed.data.similarityThreshold;
      }
      if (parsed.data.ngramSize !== undefined) {
        ngramSize = parsed.data.ngramSize;
      }
    }
  }

  const rows = await c.env.DB.prepare(
    `SELECT q.id, qv.type, qv.stem_md, qv.options_json, qv.content_hash
     FROM questions q
     JOIN question_versions qv ON qv.id = q.current_version_id
     WHERE q.bank_id = ?1 AND q.deleted_at IS NULL`
  )
    .bind(bankId)
    .all<{
      id: string;
      type: QuestionType;
      stem_md: string;
      options_json: string;
      content_hash: string;
    }>();

  const report = scanQuestionDuplicates(
    rows.results.map((r) => ({
      id: r.id,
      type: r.type,
      stemMd: r.stem_md,
      options: safeJsonParse<QuestionOption[]>(r.options_json, []),
      contentHash: r.content_hash,
    })),
    {
      similarityThreshold: Number.isFinite(threshold) ? threshold : 0.72,
      ngramSize: Number.isFinite(ngramSize) ? ngramSize : 3,
    }
  );

  return c.json(report);
}

bankRoutes.get('/:bankId/duplicates', (c) =>
  handleDuplicateScan(c, c.req.param('bankId'))
);
bankRoutes.post('/:bankId/duplicates', (c) =>
  handleDuplicateScan(c, c.req.param('bankId'))
);

// Export bank questions as CSV or JSON
bankRoutes.get('/:bankId/export', async (c) => {
  const bankId = c.req.param('bankId');
  const access = await loadBankAndCheck(c, bankId, 'read');
  if (!access.ok) return access.response;

  const format = (c.req.query('format') || 'json').toLowerCase();
  const envelope = c.req.query('envelope') === '1';

  const [groupsRes, questionsRes] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM question_groups WHERE bank_id = ?1 ORDER BY created_at ASC')
      .bind(bankId)
      .all<GroupRow>(),
    c.env.DB.prepare(
      `${QUESTION_SELECT_SQL}
       WHERE q.bank_id = ?1 AND q.deleted_at IS NULL
       ORDER BY q.created_at ASC`
    )
      .bind(bankId)
      .all<QuestionJoinRow>(),
  ]);

  const bank = mapBankRow(access.bank);
  const groups = groupsRes.results.map(mapGroupRow);
  const questions = questionsRes.results.map(mapQuestionJoinRow);

  if (format === 'csv') {
    const headers = [
      'type',
      'stemMd',
      'optionA',
      'optionB',
      'optionC',
      'optionD',
      'correctAnswer',
      'explanationMd',
      'difficulty',
      'subject',
      'topic',
      'tags',
      'marks',
      'negativeMarks',
      'groupTitle',
      'optionsJson',
      'answerKeyJson',
    ];

    const lines: string[] = [headers.join(',')];
    for (const q of questions) {
      const v = q.currentVersion;
      if (!v) continue;
      const opt = (idx: number) => v.options[idx]?.textMd ?? '';
      const row = [
        sanitizeCsvCell(v.type, false),
        sanitizeCsvCell(v.stemMd, true),
        sanitizeCsvCell(opt(0), true),
        sanitizeCsvCell(opt(1), true),
        sanitizeCsvCell(opt(2), true),
        sanitizeCsvCell(opt(3), true),
        sanitizeCsvCell(serializeAnswerKeyForCsv(v), true),
        sanitizeCsvCell(v.explanationMd ?? '', true),
        sanitizeCsvCell(v.difficulty, false),
        sanitizeCsvCell(v.subject ?? '', true),
        sanitizeCsvCell(v.topic ?? '', true),
        sanitizeCsvCell(v.tags.join('|'), true),
        sanitizeCsvCell(v.marks, false),
        sanitizeCsvCell(v.negativeMarks, false),
        sanitizeCsvCell(q.group?.title ?? '', true),
        sanitizeCsvCell(JSON.stringify(v.options), false),
        sanitizeCsvCell(v.answerKey ? JSON.stringify(v.answerKey) : '', false),
      ];
      lines.push(row.join(','));
    }

    const csv = lines.join('\r\n');
    const filename = `${bank.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'bank'}.csv`;
    if (envelope) {
      return c.json({ filename, contentType: 'text/csv; charset=utf-8', csv });
    }
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  }

  const payload = {
    bank,
    groups,
    questions: questions.map((q) => ({
      id: q.id,
      groupId: q.groupId,
      type: q.currentVersion?.type ?? 'single_mcq',
      stemMd: q.currentVersion?.stemMd ?? '',
      options: q.currentVersion?.options ?? [],
      answerKey: q.currentVersion?.answerKey ?? null,
      shortAnswerRules: q.currentVersion?.shortAnswerRules ?? null,
      explanationMd: q.currentVersion?.explanationMd ?? null,
      difficulty: q.currentVersion?.difficulty ?? 'medium',
      subject: q.currentVersion?.subject ?? null,
      topic: q.currentVersion?.topic ?? null,
      tags: q.currentVersion?.tags ?? [],
      marks: q.currentVersion?.marks ?? 1,
      negativeMarks: q.currentVersion?.negativeMarks ?? 0,
    })),
  };

  if (envelope) {
    const filename = `${bank.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'bank'}.json`;
    return c.json({
      filename,
      contentType: 'application/json; charset=utf-8',
      data: payload,
    });
  }

  return c.json(payload);
});

// Import CSV or JSON questions into bank
bankRoutes.post('/:bankId/import', async (c) => {
  const actor = c.get('actor')!;
  const bankId = c.req.param('bankId');
  const access = await loadBankAndCheck(c, bankId, 'write');
  if (!access.ok) return access.response;

  const parsed = await parseJsonBody(c, bankImportSchema);
  if (!parsed.ok) return parsed.response;

  const drafts: Array<z.infer<typeof createQuestionSchema>> = [];
  const errors: Array<{ row: number; message: string }> = [];

  if (parsed.data.format === 'csv') {
    if (!parsed.data.csv || parsed.data.csv.trim().length === 0) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'CSV content is required.' } },
        400
      );
    }
    const table = parseCsvRows(parsed.data.csv);
    if (table.length < 2) {
      return c.json(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'CSV must contain a header row and at least one question row.',
          },
        },
        400
      );
    }

    const headers = table[0]!.map((h) => h.trim());
    for (let r = 1; r < table.length; r++) {
      const cells = table[r]!;
      const obj: Record<string, string> = {};
      for (let col = 0; col < headers.length; col++) {
        const key = headers[col]!;
        if (key) obj[key] = cells[col] ?? '';
      }
      try {
        const q = parseCsvQuestionRow(obj);
        const coherence = validateQuestionCoherence({
          type: q.type,
          options: q.options,
          answerKey: q.answerKey,
        });
        if (coherence) {
          errors.push({ row: r + 1, message: coherence });
        } else {
          drafts.push(q);
        }
      } catch (err) {
        errors.push({
          row: r + 1,
          message: err instanceof Error ? err.message : 'Invalid CSV row',
        });
      }
    }
  } else {
    const rawList = parsed.data.questions ?? [];
    for (let i = 0; i < rawList.length; i++) {
      const res = createQuestionSchema.safeParse(rawList[i]);
      if (!res.success) {
        errors.push({
          row: i + 1,
          message: res.error.issues[0]?.message ?? 'Invalid question JSON',
        });
        continue;
      }
      const coherence = validateQuestionCoherence({
        type: res.data.type,
        options: res.data.options,
        answerKey: res.data.answerKey,
      });
      if (coherence) {
        errors.push({ row: i + 1, message: coherence });
        continue;
      }
      drafts.push(res.data);
    }
  }

  const now = new Date().toISOString();
  const createdIds: string[] = [];
  const stmts: D1PreparedStatement[] = [];

  for (const item of drafts) {
    const qId = randomId('q');
    const qvId = randomId('qv');
    createdIds.push(qId);
    const hash = await computeQuestionContentHash({
      type: item.type,
      stemMd: item.stemMd,
      options: item.options,
    });

    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO questions (id, bank_id, group_id, current_version_id, deleted_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, NULL, NULL, ?4, ?5)`
      ).bind(qId, bankId, item.groupId ?? null, now, now),
      c.env.DB.prepare(
        `INSERT INTO question_versions (
          id, question_id, version_num, type, stem_md, options_json, answer_key_json,
          short_answer_rules_json, explanation_md, difficulty, subject, topic, tags_json,
          marks, negative_marks, source_file_id, source_page, crop_asset_key,
          extraction_mode, review_status, confidence, warnings_json, content_hash,
          created_by, created_at
        ) VALUES (
          ?1, ?2, 1, ?3, ?4, ?5, ?6,
          ?7, ?8, ?9, ?10, ?11, ?12,
          ?13, ?14, ?15, ?16, ?17,
          ?18, ?19, ?20, ?21, ?22,
          ?23, ?24
        )`
      ).bind(
        qvId,
        qId,
        item.type,
        item.stemMd,
        JSON.stringify(item.options),
        item.answerKey ? JSON.stringify(item.answerKey) : null,
        item.shortAnswerRules ? JSON.stringify(item.shortAnswerRules) : null,
        item.explanationMd ?? null,
        item.difficulty,
        item.subject ?? access.bank.subject ?? null,
        item.topic ?? null,
        JSON.stringify(item.tags),
        item.marks,
        item.negativeMarks,
        item.sourceFileId ?? null,
        item.sourcePage ?? null,
        item.cropAssetKey ?? null,
        item.extractionMode,
        item.reviewStatus,
        item.confidence ?? null,
        JSON.stringify(item.warnings),
        hash,
        actor.userId,
        now
      ),
      c.env.DB.prepare(
        'UPDATE questions SET current_version_id = ?1 WHERE id = ?2'
      ).bind(qvId, qId)
    );
  }

  for (let i = 0; i < stmts.length; i += 60) {
    await c.env.DB.batch(stmts.slice(i, i + 60));
  }

  if (createdIds.length > 0) {
    await c.env.DB.prepare('UPDATE question_banks SET updated_at = ?1 WHERE id = ?2')
      .bind(now, bankId)
      .run();
  }

  return c.json(
    {
      importedCount: createdIds.length,
      errorCount: errors.length,
      errors,
      questionIds: createdIds,
    },
    createdIds.length > 0 ? 201 : 400
  );
});
