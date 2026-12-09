import { z } from 'zod';

// ============================================================================
// Auth & User Schemas
// ============================================================================

export const userRoleSchema = z.enum(['creator', 'participant', 'admin']);
export const authProviderSchema = z.enum([
  'github',
  'google',
  'magic_link',
  'local_dev',
]);

export const localDevLoginSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(1).max(80).optional(),
  role: z.enum(['creator', 'participant', 'admin']).default('creator'),
});

export const magicLinkRequestSchema = z.object({
  email: z.string().trim().email(),
  redirectTo: z.string().trim().max(300).optional(),
});

export const magicLinkVerifySchema = z.object({
  token: z.string().min(16).max(2048),
});

export const guestJoinSchema = z.object({
  joinCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{4,12}$/, 'Join code must be 4-12 alphanumeric characters'),
  displayName: z.string().trim().min(1, 'Display name is required').max(48),
  passcode: z.string().trim().max(64).optional(),
  identifier: z.string().trim().max(120).optional(),
});

// ============================================================================
// Question Banks, Groups, Versions & Universal Import
// ============================================================================

export const questionTypeSchema = z.enum([
  'single_mcq',
  'multi_mcq',
  'true_false',
  'short_answer',
  'numeric',
]);

export const difficultyLevelSchema = z.enum(['easy', 'medium', 'hard']);
export const extractionModeSchema = z.enum(['exact', 'ai_generated', 'manual']);
export const reviewStatusSchema = z.enum(['pending', 'approved', 'rejected']);
export const partialCreditModeSchema = z.enum([
  'none',
  'proportional_no_penalty',
  'proportional_with_penalty',
]);

export const questionOptionSchema = z.object({
  id: z.string().min(1).max(64),
  textMd: z.string().min(1).max(4000),
  mediaAssetKey: z.string().max(256).nullable().optional(),
});

export const shortAnswerRulesSchema = z.object({
  acceptedAnswers: z.array(z.string().min(1).max(500)).min(1),
  caseSensitive: z.boolean().default(false),
  trimWhitespace: z.boolean().default(true),
  normalizeWhitespace: z.boolean().default(true),
  numericTolerance: z.number().min(0).nullable().optional(),
  unit: z.string().max(32).nullable().optional(),
});

export const answerKeySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('single_mcq'),
    correctOptionId: z.string().min(1),
  }),
  z.object({
    type: z.literal('multi_mcq'),
    correctOptionIds: z.array(z.string().min(1)).min(1),
    partialCreditMode: partialCreditModeSchema.optional(),
  }),
  z.object({
    type: z.literal('true_false'),
    correctBoolean: z.boolean(),
  }),
  z.object({
    type: z.literal('short_answer'),
    acceptedAnswers: z.array(z.string().min(1)).min(1),
  }),
  z.object({
    type: z.literal('numeric'),
    targetValue: z.number().finite(),
    tolerance: z.number().min(0).finite().default(0),
    unit: z.string().max(32).nullable().optional(),
  }),
]);

export const createQuestionBankSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1000).nullable().optional(),
  subject: z.string().trim().max(100).nullable().optional(),
  isPublic: z.boolean().default(false),
});

export const updateQuestionBankSchema = createQuestionBankSchema.partial();

export const createQuestionGroupSchema = z.object({
  title: z.string().trim().max(160).nullable().optional(),
  stimulusMd: z.string().trim().min(1).max(20000),
  mediaAssetKey: z.string().max(256).nullable().optional(),
});

export const createQuestionSchema = z.object({
  groupId: z.string().min(1).nullable().optional(),
  type: questionTypeSchema,
  stemMd: z.string().trim().min(1).max(20000),
  options: z.array(questionOptionSchema).max(12).default([]),
  answerKey: answerKeySchema.nullable().optional(),
  shortAnswerRules: shortAnswerRulesSchema.nullable().optional(),
  explanationMd: z.string().max(10000).nullable().optional(),
  difficulty: difficultyLevelSchema.default('medium'),
  subject: z.string().trim().max(100).nullable().optional(),
  topic: z.string().trim().max(120).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  marks: z.number().min(0).max(1000).default(1),
  negativeMarks: z.number().min(0).max(1000).default(0),
  sourceFileId: z.string().nullable().optional(),
  sourcePage: z.number().int().min(1).nullable().optional(),
  cropAssetKey: z.string().max(256).nullable().optional(),
  extractionMode: extractionModeSchema.default('manual'),
  reviewStatus: reviewStatusSchema.default('approved'),
  confidence: z.number().min(0).max(1).nullable().optional(),
  warnings: z.array(z.string().max(300)).default([]),
});

export const updateQuestionSchema = createQuestionSchema.partial();

export const createImportBatchSchema = z.object({
  targetBankId: z.string().min(1).nullable().optional(),
  mergeStrategy: z.enum(['combined', 'separate']).default('combined'),
  files: z
    .array(
      z.object({
        filename: z.string().trim().min(1).max(255),
        mimeType: z.string().trim().min(1).max(120),
        sizeBytes: z.number().int().min(1).max(50 * 1024 * 1024),
        pageCount: z.number().int().min(1).max(500).nullable().optional(),
      })
    )
    .min(1)
    .max(25),
});

export const boundingBoxSchema = z.object({
  x: z.number().min(0),
  y: z.number().min(0),
  width: z.number().positive(),
  height: z.number().positive(),
  page: z.number().int().min(1),
});

export const approveImportDraftsSchema = z.object({
  targetBankId: z.string().min(1).nullable().optional(),
  newBankTitle: z.string().trim().min(1).max(160).optional(),
  mergeStrategy: z.enum(['combined', 'separate']).default('combined'),
  drafts: z
    .array(
      createQuestionSchema.extend({
        tempId: z.string().min(1),
        groupTempId: z.string().nullable().optional(),
        stimulusMd: z.string().nullable().optional(),
        cropBbox: boundingBoxSchema.nullable().optional(),
        approved: z.boolean().default(true),
      })
    )
    .min(1)
    .max(500),
});

// ============================================================================
// Optional AI Studio Schemas
// ============================================================================

export const aiProviderIdSchema = z.enum([
  'openai',
  'gemini',
  'anthropic',
  'groq',
  'openrouter',
  'custom_openai',
  'ollama',
]);

export const aiKeyStorageModeSchema = z.enum([
  'ephemeral_cookie',
  'persistent_encrypted',
  'browser_local',
]);

export const saveAIConfigSchema = z.object({
  provider: aiProviderIdSchema,
  mode: aiKeyStorageModeSchema,
  apiKey: z.string().trim().min(1).max(512).optional(),
  baseUrl: z.string().trim().url().max(512).nullable().optional(),
  model: z.string().trim().min(1).max(128),
  consentExternalProcessing: z.boolean().default(false),
});

export const aiGenerateQuestionsSchema = z.object({
  topic: z.string().trim().min(1).max(200),
  subject: z.string().trim().max(100).optional(),
  difficulty: difficultyLevelSchema.default('medium'),
  questionTypes: z.array(questionTypeSchema).min(1).max(5).default(['single_mcq']),
  count: z.number().int().min(1).max(20).default(5),
  sourceContext: z.string().max(24000).optional(),
});

export const aiExplainQuestionSchema = z.object({
  questionId: z.string().min(1).optional(),
  stemMd: z.string().trim().min(1).max(10000),
  options: z.array(questionOptionSchema).optional(),
  answerKey: answerKeySchema.optional(),
});

export const aiQualityReviewSchema = z.object({
  questions: z
    .array(
      z.object({
        id: z.string().min(1),
        type: questionTypeSchema,
        stemMd: z.string().min(1),
        options: z.array(questionOptionSchema).default([]),
        answerKey: answerKeySchema.nullable().optional(),
      })
    )
    .min(1)
    .max(30),
});

// ============================================================================
// Quizzes, Pools & Snapshots
// ============================================================================

export const quizModeSchema = z.enum(['live', 'scheduled', 'practice']);
export const quizAccessModeSchema = z.enum([
  'open_guest',
  'passcode',
  'roster_verified',
]);
export const resultsReleaseModeSchema = z.enum([
  'immediate',
  'after_close',
  'manual_release',
]);
export const quizStatusSchema = z.enum([
  'draft',
  'published',
  'active',
  'closed',
  'archived',
]);

export const quizPoolConfigSchema = z.object({
  poolGroup: z.string().trim().min(1).max(64),
  label: z.string().trim().max(120).optional(),
  count: z.number().int().min(1).max(500),
  marksOverride: z.number().min(0).max(1000).nullable().optional(),
  negativeMarksOverride: z.number().min(0).max(1000).nullable().optional(),
});

export const quizConfigSchema = z.object({
  shuffleQuestions: z.boolean().default(false),
  shuffleOptions: z.boolean().default(false),
  allowNavigation: z.boolean().default(true),
  allowMarkForReview: z.boolean().default(true),
  showCalculator: z.boolean().default(false),
  requireFullscreen: z.boolean().default(false),
  negativeMarkingFloorZero: z.boolean().default(true),
  partialCreditEnabled: z.boolean().default(true),
  lateJoinAllowed: z.boolean().default(true),
  profanityFilterEnabled: z.boolean().default(true),
  pools: z.array(quizPoolConfigSchema).default([]),
});

export const createQuizSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000).nullable().optional(),
  mode: quizModeSchema,
  accessMode: quizAccessModeSchema.default('open_guest'),
  passcode: z.string().trim().min(2).max(64).nullable().optional(),
  config: quizConfigSchema.default({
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
  }),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  durationSec: z.number().int().min(10).max(86400).nullable().optional(),
  resultsReleaseMode: resultsReleaseModeSchema.default('immediate'),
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
    .default([]),
});

export const updateQuizSchema = createQuizSchema.partial();

// ============================================================================
// Attempts & Answers
// ============================================================================

export const submittedAnswerValueSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('single_mcq'),
    optionId: z.string().min(1),
  }),
  z.object({
    type: z.literal('multi_mcq'),
    optionIds: z.array(z.string().min(1)),
  }),
  z.object({
    type: z.literal('true_false'),
    value: z.boolean(),
  }),
  z.object({
    type: z.literal('short_answer'),
    text: z.string().max(4000),
  }),
  z.object({
    type: z.literal('numeric'),
    value: z.number().finite(),
    unit: z.string().max(32).nullable().optional(),
  }),
]);

export const saveAttemptAnswersSchema = z.object({
  answers: z
    .array(
      z.object({
        questionVersionId: z.string().min(1),
        answer: submittedAnswerValueSchema.nullable(),
      })
    )
    .min(1)
    .max(500),
});

export const activityEventSchema = z.object({
  eventType: z.enum([
    'visibility_hidden',
    'visibility_visible',
    'fullscreen_exit',
    'offline_queued',
    'reconnected',
  ]),
  durationMs: z.number().int().min(0).max(86400000).nullable().optional(),
});

// ============================================================================
// Live WebSocket Client Messages
// ============================================================================

export const liveClientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('join'),
    displayName: z.string().trim().min(1).max(48),
    passcode: z.string().max(64).optional(),
  }),
  z.object({
    type: z.literal('submit_answer'),
    questionVersionId: z.string().min(1),
    answer: submittedAnswerValueSchema,
    idempotencyKey: z.string().min(8).max(128),
  }),
  z.object({
    type: z.literal('ping'),
    clientTimeMs: z.number().finite(),
  }),
  z.object({ type: z.literal('host_start') }),
  z.object({ type: z.literal('host_pause') }),
  z.object({ type: z.literal('host_resume') }),
  z.object({ type: z.literal('host_next') }),
  z.object({ type: z.literal('host_reveal') }),
  z.object({ type: z.literal('host_end') }),
  z.object({
    type: z.literal('host_kick'),
    participantId: z.string().min(1),
  }),
  z.object({
    type: z.literal('host_ban'),
    participantId: z.string().min(1),
  }),
]);

// ============================================================================
// Moderation & Abuse Reports
// ============================================================================

export const createAbuseReportSchema = z.object({
  targetType: z.enum(['quiz', 'question_bank', 'user']),
  targetId: z.string().min(1),
  reason: z.string().trim().min(3).max(200),
  details: z.string().trim().max(2000).nullable().optional(),
});

export const resolveAbuseReportSchema = z.object({
  status: z.enum(['investigating', 'resolved', 'dismissed']),
});
