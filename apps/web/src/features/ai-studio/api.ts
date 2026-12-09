import type {
  AIConfigSummary,
  AIConnectionTestResult,
  AIInsightsSummary,
  AIKeyStorageMode,
  AIProviderId,
  AnswerKey,
  DifficultyLevel,
  ExtractedQuestionDraft,
  Question,
  QuestionBank,
  QuestionOption,
  QuestionType,
  Quiz,
} from '@quizpilot/shared';
import type {
  AIExplainOutput,
  AIQualityReviewOutput,
  AIQuestionQualityIssue,
  GroundedAnalyticsInput,
  TokenCostEstimate,
} from '@quizpilot/shared/ai-prompts';
import { apiRequest } from '../../lib/api.js';

export interface SaveAIConfigInput {
  provider: Exclude<AIProviderId, 'ollama'>;
  mode: Exclude<AIKeyStorageMode, 'browser_local'>;
  apiKey?: string;
  baseUrl?: string | null;
  model: string;
  consentExternalProcessing: boolean;
}

export interface AIUsageStats {
  inputTokens: number;
  outputTokens: number;
}

export interface GenerateQuestionsResponse {
  drafts: ExtractedQuestionDraft[];
  estimate: TokenCostEstimate;
  usage: AIUsageStats | null;
  model: string;
  provider: AIProviderId;
}

export interface ExplainQuestionResponse {
  explanation: AIExplainOutput;
  usage: AIUsageStats | null;
  model: string;
  provider: AIProviderId;
}

export interface ReviewQualityResponse {
  review: AIQualityReviewOutput;
  issues: AIQuestionQualityIssue[];
  usage: AIUsageStats | null;
  model: string;
  provider: AIProviderId;
}

export interface InsightsResponse {
  insights: AIInsightsSummary;
  groundedStats: GroundedAnalyticsInput;
  usage: AIUsageStats | null;
  model: string;
  provider: AIProviderId;
}

export const aiStudioApi = {
  getConfig: () => apiRequest<{ config: AIConfigSummary }>('/api/ai/config'),

  saveConfig: (input: SaveAIConfigInput) =>
    apiRequest<{ config: AIConfigSummary }>('/api/ai/config', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  disconnectConfig: () =>
    apiRequest<{ ok: boolean; config: AIConfigSummary }>('/api/ai/config', {
      method: 'DELETE',
    }),

  testConnection: (override?: {
    provider?: Exclude<AIProviderId, 'ollama'>;
    apiKey?: string;
    baseUrl?: string | null;
    model?: string;
  }) =>
    apiRequest<AIConnectionTestResult>('/api/ai/test', {
      method: 'POST',
      body: JSON.stringify(override ?? {}),
    }),

  generateQuestions: (input: {
    topic: string;
    subject?: string;
    difficulty: DifficultyLevel;
    questionTypes: QuestionType[];
    count: number;
    sourceContext?: string;
  }) =>
    apiRequest<GenerateQuestionsResponse>('/api/ai/generate-questions', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  explainQuestion: (input: {
    questionId?: string;
    stemMd: string;
    options?: QuestionOption[];
    answerKey?: AnswerKey;
  }) =>
    apiRequest<ExplainQuestionResponse>('/api/ai/explain', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  reviewQuality: (input: {
    questions: Array<{
      id: string;
      type: QuestionType;
      stemMd: string;
      options: QuestionOption[];
      answerKey?: AnswerKey | null;
    }>;
  }) =>
    apiRequest<ReviewQualityResponse>('/api/ai/review-quality', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getGroundedStats: (params?: {
    quizId?: string;
    scope?: 'quiz' | 'overview';
    audience?: 'creator' | 'student';
  }) => {
    const search = new URLSearchParams();
    if (params?.quizId) search.set('quizId', params.quizId);
    if (params?.scope) search.set('scope', params.scope);
    if (params?.audience) search.set('audience', params.audience);
    const qs = search.toString();
    return apiRequest<{ stats: GroundedAnalyticsInput }>(
      `/api/ai/insights/stats${qs ? `?${qs}` : ''}`
    );
  },

  generateInsights: (input: {
    quizId?: string;
    scope: 'quiz' | 'overview';
    audience: 'creator' | 'student';
  }) =>
    apiRequest<InsightsResponse>('/api/ai/insights', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listBanks: () => apiRequest<{ banks: QuestionBank[] }>('/api/banks'),

  createBank: (input: { title: string; subject?: string; description?: string }) =>
    apiRequest<{ bank: QuestionBank }>('/api/banks', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listBankQuestions: (bankId: string, pageSize = 30) =>
    apiRequest<{ items: Question[]; total: number }>(
      `/api/banks/${encodeURIComponent(bankId)}/questions?page=1&pageSize=${pageSize}`
    ),

  saveApprovedDraftToBank: (bankId: string, draft: ExtractedQuestionDraft) =>
    apiRequest<{ question: Question }>(
      `/api/banks/${encodeURIComponent(bankId)}/questions`,
      {
        method: 'POST',
        body: JSON.stringify({
          type: draft.type,
          stemMd: draft.stemMd,
          options: draft.options,
          answerKey: draft.answerKey,
          shortAnswerRules: draft.shortAnswerRules,
          explanationMd: draft.explanationMd,
          difficulty: draft.difficulty,
          subject: draft.subject,
          topic: draft.topic,
          tags: ['ai-generated'],
          marks: draft.marks,
          negativeMarks: draft.negativeMarks,
          sourceFileId: null,
          sourcePage: null,
          cropAssetKey: null,
          extractionMode: 'ai_generated',
          reviewStatus: 'approved',
          confidence: draft.confidence,
          warnings: draft.warnings,
        }),
      }
    ),

  listQuizzes: () => apiRequest<{ quizzes: Quiz[] }>('/api/quizzes'),
};
