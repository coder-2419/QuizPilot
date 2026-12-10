import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import {
  aiExplainQuestionSchema,
  aiGenerateQuestionsSchema,
  aiProviderIdSchema,
  aiQualityReviewSchema,
  saveAIConfigSchema,
  type AIConfigSummary,
  type AIProviderId,
  type AIProviderRuntimeConfig,
  type QuestionVersion,
  type SessionActor,
} from '@quizpilot/shared';
import {
  aiExplainOutputSchema,
  aiGenerateQuestionsResponseSchema,
  aiInsightsLlmOutputSchema,
  aiInsightsRequestSchema,
  aiQualityReviewOutputSchema,
  buildAIInsightsSummary,
  buildExplainQuestionPrompt,
  buildGenerateQuestionsPrompt,
  buildGroundedInsightsPrompt,
  buildQualityReviewPrompt,
  estimateAITokensAndCost,
  toExtractedQuestionDrafts,
  type GroundedAnalyticsInput,
  type QuestionAnalyticsItem,
  type TopicBreakdownItem,
} from '@quizpilot/shared/ai-prompts';
import type { AppEnv, Bindings } from '../env.js';
import { parseJsonBody } from '../lib/validation.js';
import { getCookieSecurity, requireRole } from '../middleware/auth.js';
import {
  AI_BYOK_COOKIE_NAME,
  AI_BYOK_COOKIE_TTL_SECONDS,
  AIProxyError,
  createAIProviderAdapter,
  decryptAISecret,
  encryptAISecret,
  generateValidatedStructured,
  maskApiKey,
  sanitizeProviderError,
  validateCustomBaseUrl,
  type EphemeralAICookiePayload,
} from '../adapters/aiProxy.js';

interface AIProviderConfigRow {
  user_id: string;
  provider: string;
  encrypted_api_key: string;
  key_hint: string;
  base_url: string | null;
  model: string;
  updated_at: string;
}

interface QuizRow {
  id: string;
  creator_id: string;
  title: string;
}

interface QuizQuestionRow {
  question_version_id: string;
  snapshot_json: string;
}

interface AttemptRow {
  id: string;
  quiz_id: string;
  assigned_questions_json: string;
  started_at: string;
  submitted_at: string | null;
  status: string;
  score: number | null;
  max_score: number | null;
}

interface AttemptAnswerRow {
  attempt_id: string;
  question_version_id: string;
  is_correct: number | null;
}

const EMPTY_AI_CONFIG: AIConfigSummary = {
  enabled: false,
  provider: null,
  mode: null,
  maskedHint: null,
  baseUrl: null,
  model: null,
  updatedAt: null,
};

const testConnectionOverrideSchema = z
  .object({
    provider: aiProviderIdSchema.optional(),
    apiKey: z.string().trim().min(1).max(512).optional(),
    baseUrl: z.string().trim().url().max(512).nullable().optional(),
    model: z.string().trim().min(1).max(128).optional(),
  })
  .default({});

function shouldUseSecureCookies(c: Context<AppEnv>): boolean {
  if (c.req.url.startsWith('https://')) {
    return true;
  }
  return c.env.ENVIRONMENT !== 'local' && c.env.ENVIRONMENT !== 'test';
}

function handleAIError(c: Context<AppEnv>, err: unknown, apiKey?: string): Response {
  if (err instanceof AIProxyError) {
    return c.json(
      {
        error: {
          code: err.code,
          message: sanitizeProviderError(err.message, apiKey),
        },
      },
      err.status as 400 | 401 | 403 | 404 | 502
    );
  }
  const msg = err instanceof Error ? err.message : 'AI request failed.';
  return c.json(
    {
      error: {
        code: 'AI_REQUEST_FAILED',
        message: sanitizeProviderError(msg, apiKey),
      },
    },
    502
  );
}

interface ResolvedAIConfig {
  summary: AIConfigSummary;
  runtime: AIProviderRuntimeConfig;
}

async function resolveActiveAIConfig(
  c: Context<AppEnv>,
  userId: string
): Promise<ResolvedAIConfig | null> {
  // 1. Check ephemeral AES-GCM HttpOnly cookie first (never written to D1).
  const cookieRaw = getCookie(c, AI_BYOK_COOKIE_NAME);
  if (cookieRaw) {
    const decrypted = await decryptAISecret(c.env, cookieRaw, userId);
    if (decrypted) {
      try {
        const parsed = JSON.parse(decrypted) as EphemeralAICookiePayload;
        if (
          parsed.v === 1 &&
          parsed.uid === userId &&
          parsed.exp > Date.now() &&
          parsed.apiKey
        ) {
          const safeBaseUrl = parsed.baseUrl
            ? validateCustomBaseUrl(parsed.baseUrl)
            : null;
          return {
            summary: {
              enabled: true,
              provider: parsed.provider,
              mode: 'ephemeral_cookie',
              maskedHint: parsed.keyHint || maskApiKey(parsed.apiKey),
              baseUrl: safeBaseUrl,
              model: parsed.model,
              updatedAt: parsed.updatedAt,
            },
            runtime: {
              provider: parsed.provider,
              apiKey: parsed.apiKey,
              baseUrl: safeBaseUrl ?? undefined,
              model: parsed.model,
            },
          };
        }
      } catch {
        // Ignore malformed cookie and fall through to D1.
      }
    }
  }

  // 2. Check opt-in persistent encrypted D1 config.
  const row = await c.env.DB.prepare(
    `SELECT user_id, provider, encrypted_api_key, key_hint, base_url, model, updated_at
     FROM ai_provider_configs
     WHERE user_id = ?1`
  )
    .bind(userId)
    .first<AIProviderConfigRow>();

  if (!row) {
    return null;
  }

  const decryptedKey = await decryptAISecret(
    c.env,
    row.encrypted_api_key,
    userId
  );
  if (!decryptedKey) {
    return null;
  }

  const providerCheck = aiProviderIdSchema.safeParse(row.provider);
  if (!providerCheck.success || providerCheck.data === 'ollama') {
    return null;
  }

  const safeBaseUrl = row.base_url ? validateCustomBaseUrl(row.base_url) : null;

  return {
    summary: {
      enabled: true,
      provider: providerCheck.data,
      mode: 'persistent_encrypted',
      maskedHint: row.key_hint,
      baseUrl: safeBaseUrl,
      model: row.model,
      updatedAt: row.updated_at,
    },
    runtime: {
      provider: providerCheck.data,
      apiKey: decryptedKey,
      baseUrl: safeBaseUrl ?? undefined,
      model: row.model,
    },
  };
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid]!;
  }
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

async function computeGroundedAnalytics(
  db: Bindings['DB'],
  actor: SessionActor,
  params: {
    quizId?: string;
    scope: 'quiz' | 'overview';
    audience: 'creator' | 'student';
  }
): Promise<GroundedAnalyticsInput> {
  const userId = actor.userId!;
  let quizTitle: string | null = null;
  let targetQuizIds: string[] = [];

  if (params.quizId) {
    const quiz = await db
      .prepare('SELECT id, creator_id, title FROM quizzes WHERE id = ?1')
      .bind(params.quizId)
      .first<QuizRow>();

    if (!quiz) {
      throw new AIProxyError('NOT_FOUND', 'Quiz not found.', 404);
    }
    if (quiz.creator_id !== userId && actor.role !== 'admin') {
      throw new AIProxyError(
        'FORBIDDEN',
        'You do not have permission to summarize analytics for this quiz.',
        403
      );
    }
    quizTitle = quiz.title;
    targetQuizIds = [quiz.id];
  } else {
    const quizzesRes = await db
      .prepare('SELECT id, creator_id, title FROM quizzes WHERE creator_id = ?1')
      .bind(userId)
      .all<QuizRow>();
    targetQuizIds = quizzesRes.results.map((q) => q.id);
    quizTitle = 'Creator Workspace Overview';
  }

  if (targetQuizIds.length === 0) {
    return {
      scope: params.scope,
      audience: params.audience,
      quizId: params.quizId ?? null,
      quizTitle,
      totalAttempts: 0,
      completedAttempts: 0,
      averageScore: 0,
      medianScore: 0,
      maxScore: 0,
      averageDurationMs: null,
      topicBreakdown: [],
      questionStats: [],
    };
  }

  const placeholders = targetQuizIds.map((_, idx) => `?${idx + 1}`).join(', ');

  const [questionsRes, attemptsRes] = await Promise.all([
    db
      .prepare(
        `SELECT question_version_id, snapshot_json
         FROM quiz_questions
         WHERE quiz_id IN (${placeholders})`
      )
      .bind(...targetQuizIds)
      .all<QuizQuestionRow>(),
    db
      .prepare(
        `SELECT id, quiz_id, assigned_questions_json, started_at, submitted_at, status, score, max_score
         FROM attempts
         WHERE quiz_id IN (${placeholders})`
      )
      .bind(...targetQuizIds)
      .all<AttemptRow>(),
  ]);

  const snapshotMap = new Map<
    string,
    { stemPreview: string; subject: string | null; topic: string | null }
  >();
  for (const row of questionsRes.results) {
    try {
      const snap = JSON.parse(row.snapshot_json) as Partial<QuestionVersion>;
      const stem = (snap.stemMd ?? '').replace(/\s+/g, ' ').trim();
      snapshotMap.set(row.question_version_id, {
        stemPreview: stem.slice(0, 120) || row.question_version_id,
        subject: snap.subject ?? null,
        topic: snap.topic ?? null,
      });
    } catch {
      snapshotMap.set(row.question_version_id, {
        stemPreview: row.question_version_id,
        subject: null,
        topic: null,
      });
    }
  }

  const attempts = attemptsRes.results;
  const completed = attempts.filter((a) =>
    ['submitted', 'timed_out', 'regraded'].includes(a.status)
  );

  const scores = completed
    .map((a) => a.score)
    .filter((s): s is number => typeof s === 'number' && Number.isFinite(s));
  const maxScore = completed.reduce((acc, a) => Math.max(acc, a.max_score ?? 0), 0);
  const averageScore =
    scores.length > 0
      ? Number((scores.reduce((sum, s) => sum + s, 0) / scores.length).toFixed(2))
      : 0;
  const medianScore = Number(computeMedian(scores).toFixed(2));

  const durations: number[] = [];
  for (const a of completed) {
    if (a.submitted_at && a.started_at) {
      const diff = Date.parse(a.submitted_at) - Date.parse(a.started_at);
      if (Number.isFinite(diff) && diff >= 0) {
        durations.push(diff);
      }
    }
  }
  const averageDurationMs =
    durations.length > 0
      ? Math.round(durations.reduce((s, d) => s + d, 0) / durations.length)
      : null;

  const servedCounts = new Map<string, number>();
  for (const attempt of completed) {
    try {
      const assigned = JSON.parse(attempt.assigned_questions_json) as unknown;
      if (Array.isArray(assigned)) {
        for (const qvid of assigned) {
          if (typeof qvid === 'string') {
            servedCounts.set(qvid, (servedCounts.get(qvid) ?? 0) + 1);
          }
        }
      }
    } catch {
      // Ignore malformed assigned_questions_json
    }
  }

  const answeredCounts = new Map<string, number>();
  const correctCounts = new Map<string, number>();

  if (completed.length > 0) {
    const attemptIds = completed.map((a) => a.id);
    const attemptPlaceholders = attemptIds
      .map((_, idx) => `?${idx + 1}`)
      .join(', ');
    const answersRes = await db
      .prepare(
        `SELECT attempt_id, question_version_id, is_correct
         FROM attempt_answers
         WHERE attempt_id IN (${attemptPlaceholders})`
      )
      .bind(...attemptIds)
      .all<AttemptAnswerRow>();

    for (const ans of answersRes.results) {
      answeredCounts.set(
        ans.question_version_id,
        (answeredCounts.get(ans.question_version_id) ?? 0) + 1
      );
      if (ans.is_correct === 1) {
        correctCounts.set(
          ans.question_version_id,
          (correctCounts.get(ans.question_version_id) ?? 0) + 1
        );
      }
    }
  }

  const allQvIds = new Set<string>([
    ...snapshotMap.keys(),
    ...servedCounts.keys(),
    ...answeredCounts.keys(),
  ]);

  const questionStats: QuestionAnalyticsItem[] = [];
  const topicAgg = new Map<
    string,
    { subject: string | null; topic: string | null; attempted: number; correct: number }
  >();

  for (const qvid of allQvIds) {
    const meta = snapshotMap.get(qvid) ?? {
      stemPreview: qvid,
      subject: null,
      topic: null,
    };
    const served = servedCounts.get(qvid) ?? answeredCounts.get(qvid) ?? 0;
    const answered = answeredCounts.get(qvid) ?? 0;
    const correct = correctCounts.get(qvid) ?? 0;
    const accuracyRate = served > 0 ? Number((correct / served).toFixed(4)) : 0;

    if (served > 0 || answered > 0) {
      questionStats.push({
        questionVersionId: qvid,
        stemPreview: meta.stemPreview,
        servedCount: served,
        answeredCount: answered,
        correctCount: correct,
        accuracyRate,
        avgTimeMs: null,
      });

      const topicKey = `${meta.subject ?? ''}::${meta.topic ?? 'General'}`;
      const existingTopic = topicAgg.get(topicKey) ?? {
        subject: meta.subject,
        topic: meta.topic ?? 'General',
        attempted: 0,
        correct: 0,
      };
      existingTopic.attempted += served;
      existingTopic.correct += correct;
      topicAgg.set(topicKey, existingTopic);
    }
  }

  const topicBreakdown: TopicBreakdownItem[] = Array.from(topicAgg.values()).map(
    (item) => ({
      subject: item.subject,
      topic: item.topic,
      attempted: item.attempted,
      correct: item.correct,
      accuracyRate:
        item.attempted > 0
          ? Number((item.correct / item.attempted).toFixed(4))
          : 0,
    })
  );

  return {
    scope: params.scope,
    audience: params.audience,
    quizId: params.quizId ?? null,
    quizTitle,
    totalAttempts: attempts.length,
    completedAttempts: completed.length,
    averageScore,
    medianScore,
    maxScore,
    averageDurationMs,
    topicBreakdown,
    questionStats,
  };
}

// ============================================================================
// AI Studio Routes (/api/ai/*)
// ============================================================================

export const aiRoutes = new Hono<AppEnv>();

aiRoutes.use('*', requireRole('creator', 'admin'));

aiRoutes.get('/config', async (c) => {
  const actor = c.get('actor')!;
  const resolved = await resolveActiveAIConfig(c, actor.userId!);
  return c.json({
    config: resolved ? resolved.summary : EMPTY_AI_CONFIG,
  });
});

aiRoutes.put('/config', async (c) => {
  const parsed = await parseJsonBody(c, saveAIConfigSchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  const actor = c.get('actor')!;
  const userId = actor.userId!;
  const { provider, mode, baseUrl, model, consentExternalProcessing } =
    parsed.data;

  if (provider === 'ollama' || mode === 'browser_local') {
    return c.json(
      {
        error: {
          code: 'OLLAMA_BROWSER_ONLY',
          message:
            'Local Ollama connects directly from your browser to http://localhost:11434 and is not stored on the server.',
        },
      },
      400
    );
  }

  if (!consentExternalProcessing) {
    return c.json(
      {
        error: {
          code: 'EXTERNAL_CONSENT_REQUIRED',
          message:
            'You must explicitly acknowledge external AI processing before configuring a cloud BYOK provider.',
        },
      },
      400
    );
  }

  let normalizedBaseUrl: string | null = null;
  try {
    if (provider === 'custom_openai') {
      if (!baseUrl) {
        throw new AIProxyError(
          'INVALID_BASE_URL',
          'A public HTTPS baseUrl is required for custom_openai providers.',
          400
        );
      }
      normalizedBaseUrl = validateCustomBaseUrl(baseUrl);
    } else if (baseUrl) {
      normalizedBaseUrl = validateCustomBaseUrl(baseUrl);
    }
  } catch (err) {
    return handleAIError(c, err);
  }

  let apiKey = parsed.data.apiKey?.trim();
  if (!apiKey) {
    const existing = await resolveActiveAIConfig(c, userId);
    apiKey = existing?.runtime.apiKey;
  }
  if (!apiKey) {
    return c.json(
      {
        error: {
          code: 'API_KEY_REQUIRED',
          message: 'An API key is required to enable Cloud BYOK AI.',
        },
      },
      400
    );
  }

  const keyHint = maskApiKey(apiKey);
  const updatedAt = new Date().toISOString();
  const { secure, sameSite } = getCookieSecurity(c);

  if (mode === 'ephemeral_cookie') {
    const payload: EphemeralAICookiePayload = {
      v: 1,
      uid: userId,
      provider,
      apiKey,
      keyHint,
      baseUrl: normalizedBaseUrl,
      model,
      updatedAt,
      exp: Date.now() + AI_BYOK_COOKIE_TTL_SECONDS * 1000,
    };

    const encryptedCookie = await encryptAISecret(
      c.env,
      JSON.stringify(payload),
      userId
    );

    setCookie(c, AI_BYOK_COOKIE_NAME, encryptedCookie, {
      httpOnly: true,
      sameSite,
      secure,
      path: '/',
      maxAge: AI_BYOK_COOKIE_TTL_SECONDS,
    });

    // Ensure no persistent D1 key remains when using ephemeral cookie mode.
    await c.env.DB.prepare('DELETE FROM ai_provider_configs WHERE user_id = ?1')
      .bind(userId)
      .run();
  } else {
    const encryptedKey = await encryptAISecret(c.env, apiKey, userId);

    await c.env.DB.prepare(
      `INSERT INTO ai_provider_configs (
         user_id, provider, encrypted_api_key, key_hint, base_url, model, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT(user_id) DO UPDATE SET
         provider = excluded.provider,
         encrypted_api_key = excluded.encrypted_api_key,
         key_hint = excluded.key_hint,
         base_url = excluded.base_url,
         model = excluded.model,
         updated_at = excluded.updated_at`
    )
      .bind(
        userId,
        provider,
        encryptedKey,
        keyHint,
        normalizedBaseUrl,
        model,
        updatedAt
      )
      .run();

    deleteCookie(c, AI_BYOK_COOKIE_NAME, {
      path: '/',
      sameSite,
      secure,
    });
  }

  const summary: AIConfigSummary = {
    enabled: true,
    provider,
    mode,
    maskedHint: keyHint,
    baseUrl: normalizedBaseUrl,
    model,
    updatedAt,
  };

  return c.json({ config: summary });
});

aiRoutes.delete('/config', async (c) => {
  const actor = c.get('actor')!;
  const { secure, sameSite } = getCookieSecurity(c);

  deleteCookie(c, AI_BYOK_COOKIE_NAME, {
    path: '/',
    sameSite,
    secure,
  });

  await c.env.DB.prepare('DELETE FROM ai_provider_configs WHERE user_id = ?1')
    .bind(actor.userId!)
    .run();

  return c.json({
    ok: true,
    config: EMPTY_AI_CONFIG,
  });
});

aiRoutes.post('/test', async (c) => {
  let rawBody: unknown = {};
  const textBody = await c.req.text();
  if (textBody.trim()) {
    try {
      rawBody = JSON.parse(textBody);
    } catch {
      return c.json(
        {
          error: {
            code: 'INVALID_JSON',
            message: 'Request body must be valid JSON.',
          },
        },
        400
      );
    }
  }

  const parsedOverride = testConnectionOverrideSchema.safeParse(rawBody);
  if (!parsedOverride.success) {
    return c.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid connection test payload.',
        },
      },
      400
    );
  }

  const actor = c.get('actor')!;
  const existing = await resolveActiveAIConfig(c, actor.userId!);
  const override = parsedOverride.data;

  const provider: AIProviderId | undefined =
    override.provider ?? existing?.runtime.provider;
  const apiKey = override.apiKey ?? existing?.runtime.apiKey;
  const model = override.model ?? existing?.runtime.model ?? 'default';
  const baseUrlInput =
    override.baseUrl !== undefined ? override.baseUrl : existing?.runtime.baseUrl;

  if (!provider) {
    return c.json(
      {
        error: {
          code: 'AI_NOT_CONFIGURED',
          message: 'Configure an AI provider or pass provider credentials to test.',
        },
      },
      400
    );
  }

  if (provider === 'ollama') {
    return c.json(
      {
        error: {
          code: 'OLLAMA_BROWSER_ONLY',
          message:
            'Local Ollama must be tested directly from the browser at http://localhost:11434.',
        },
      },
      400
    );
  }

  try {
    let safeBaseUrl: string | undefined;
    if (provider === 'custom_openai') {
      if (!baseUrlInput) {
        throw new AIProxyError(
          'INVALID_BASE_URL',
          'A public HTTPS baseUrl is required for custom_openai.',
          400
        );
      }
      safeBaseUrl = validateCustomBaseUrl(baseUrlInput);
    } else if (baseUrlInput) {
      safeBaseUrl = validateCustomBaseUrl(baseUrlInput);
    }

    if (!apiKey) {
      throw new AIProxyError(
        'API_KEY_REQUIRED',
        'An API key is required to test the cloud AI provider.',
        400
      );
    }

    const adapter = createAIProviderAdapter(provider);
    const result = await adapter.testConnection({
      provider,
      apiKey,
      baseUrl: safeBaseUrl,
      model,
    });

    return c.json({
      ok: result.ok,
      latencyMs: result.latencyMs,
      models: result.models,
      ...(result.error ? { error: sanitizeProviderError(result.error, apiKey) } : {}),
    });
  } catch (err) {
    return handleAIError(c, err, apiKey);
  }
});

aiRoutes.post('/generate-questions', async (c) => {
  const parsed = await parseJsonBody(c, aiGenerateQuestionsSchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  const actor = c.get('actor')!;
  const resolved = await resolveActiveAIConfig(c, actor.userId!);
  if (!resolved) {
    return c.json(
      {
        error: {
          code: 'AI_NOT_CONFIGURED',
          message:
            'No cloud BYOK AI configuration is active. Save a provider configuration or use browser-direct Ollama.',
        },
      },
      400
    );
  }

  try {
    const promptRequest = buildGenerateQuestionsPrompt(parsed.data);
    const estimate = estimateAITokensAndCost({
      provider: resolved.runtime.provider,
      model: resolved.runtime.model,
      systemPrompt: promptRequest.systemPrompt,
      userPrompt: promptRequest.userPrompt,
      untrustedContextBlocks: promptRequest.untrustedContextBlocks,
      estimatedOutputTokens: promptRequest.maxOutputTokens,
    });

    const adapter = createAIProviderAdapter(resolved.runtime.provider);
    const result = await generateValidatedStructured(
      adapter,
      promptRequest,
      resolved.runtime,
      aiGenerateQuestionsResponseSchema
    );

    const drafts = toExtractedQuestionDrafts(result.data, {
      sourceFileId: 'ai_studio',
      defaultSubject: parsed.data.subject ?? null,
      defaultTopic: parsed.data.topic,
    });

    return c.json({
      drafts,
      estimate,
      usage: result.usage,
      model: result.model,
      provider: result.provider,
    });
  } catch (err) {
    return handleAIError(c, err, resolved.runtime.apiKey);
  }
});

aiRoutes.post('/explain', async (c) => {
  const parsed = await parseJsonBody(c, aiExplainQuestionSchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  const actor = c.get('actor')!;
  const resolved = await resolveActiveAIConfig(c, actor.userId!);
  if (!resolved) {
    return c.json(
      {
        error: {
          code: 'AI_NOT_CONFIGURED',
          message:
            'No cloud BYOK AI configuration is active. Save a provider configuration or use browser-direct Ollama.',
        },
      },
      400
    );
  }

  try {
    const promptRequest = buildExplainQuestionPrompt(parsed.data);
    const adapter = createAIProviderAdapter(resolved.runtime.provider);
    const result = await generateValidatedStructured(
      adapter,
      promptRequest,
      resolved.runtime,
      aiExplainOutputSchema
    );

    return c.json({
      explanation: result.data,
      usage: result.usage,
      model: result.model,
      provider: result.provider,
    });
  } catch (err) {
    return handleAIError(c, err, resolved.runtime.apiKey);
  }
});

aiRoutes.post('/review-quality', async (c) => {
  const parsed = await parseJsonBody(c, aiQualityReviewSchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  const actor = c.get('actor')!;
  const resolved = await resolveActiveAIConfig(c, actor.userId!);
  if (!resolved) {
    return c.json(
      {
        error: {
          code: 'AI_NOT_CONFIGURED',
          message:
            'No cloud BYOK AI configuration is active. Save a provider configuration or use browser-direct Ollama.',
        },
      },
      400
    );
  }

  try {
    const promptRequest = buildQualityReviewPrompt(parsed.data);
    const adapter = createAIProviderAdapter(resolved.runtime.provider);
    const result = await generateValidatedStructured(
      adapter,
      promptRequest,
      resolved.runtime,
      aiQualityReviewOutputSchema
    );

    return c.json({
      review: result.data,
      issues: result.data.issues,
      usage: result.usage,
      model: result.model,
      provider: result.provider,
    });
  } catch (err) {
    return handleAIError(c, err, resolved.runtime.apiKey);
  }
});

aiRoutes.get('/insights/stats', async (c) => {
  const actor = c.get('actor')!;
  const quizId = c.req.query('quizId')?.trim() || undefined;
  const scope = c.req.query('scope') === 'overview' || !quizId ? 'overview' : 'quiz';
  const audience = c.req.query('audience') === 'student' ? 'student' : 'creator';

  try {
    const stats = await computeGroundedAnalytics(c.env.DB, actor, {
      quizId,
      scope,
      audience,
    });
    return c.json({ stats });
  } catch (err) {
    return handleAIError(c, err);
  }
});

aiRoutes.post('/insights', async (c) => {
  const parsed = await parseJsonBody(c, aiInsightsRequestSchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  const actor = c.get('actor')!;
  const resolved = await resolveActiveAIConfig(c, actor.userId!);
  if (!resolved) {
    return c.json(
      {
        error: {
          code: 'AI_NOT_CONFIGURED',
          message:
            'No cloud BYOK AI configuration is active. Save a provider configuration or use browser-direct Ollama.',
        },
      },
      400
    );
  }

  try {
    const scope =
      parsed.data.quizId && parsed.data.scope === 'quiz'
        ? 'quiz'
        : parsed.data.quizId
          ? parsed.data.scope
          : 'overview';

    const groundedStats = await computeGroundedAnalytics(c.env.DB, actor, {
      quizId: parsed.data.quizId,
      scope,
      audience: parsed.data.audience,
    });

    if (groundedStats.completedAttempts === 0) {
      return c.json(
        {
          error: {
            code: 'NO_ANALYTICS_DATA',
            message:
              'No completed attempts found yet. Grounded AI insights require real submitted attempt data.',
          },
        },
        400
      );
    }

    const promptRequest = buildGroundedInsightsPrompt(groundedStats);
    const adapter = createAIProviderAdapter(resolved.runtime.provider);
    const result = await generateValidatedStructured(
      adapter,
      promptRequest,
      resolved.runtime,
      aiInsightsLlmOutputSchema
    );

    const insights = buildAIInsightsSummary(
      result.data,
      resolved.runtime.provider
    );

    return c.json({
      insights,
      groundedStats,
      usage: result.usage,
      model: result.model,
      provider: result.provider,
    });
  } catch (err) {
    return handleAIError(c, err, resolved.runtime.apiKey);
  }
});
