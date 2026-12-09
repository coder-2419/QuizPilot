import type {
  AnswerKey,
  DifficultyLevel,
  Question,
  QuestionBank,
  QuestionGroup,
  QuestionOption,
  QuestionType,
  QuestionVersion,
  ReviewStatus,
  ShortAnswerRules,
} from '@quizpilot/shared';
import type { DuplicateScanReport } from '@quizpilot/shared/duplicates';
import { apiRequest } from '../../lib/api.js';

export interface QuestionListParams {
  page?: number;
  pageSize?: number;
  subject?: string;
  topic?: string;
  difficulty?: DifficultyLevel | '';
  type?: QuestionType | '';
  reviewStatus?: ReviewStatus | '';
  groupId?: string;
  tag?: string;
  q?: string;
}

export interface QuestionListResponse {
  items: Question[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface BankDetailResponse {
  bank: QuestionBank;
  groups: QuestionGroup[];
  facets: {
    subjects: string[];
    topics: string[];
  };
}

export interface UpsertQuestionInput {
  groupId?: string | null;
  type: QuestionType;
  stemMd: string;
  options: QuestionOption[];
  answerKey: AnswerKey | null;
  shortAnswerRules?: ShortAnswerRules | null;
  explanationMd?: string | null;
  difficulty: DifficultyLevel;
  subject?: string | null;
  topic?: string | null;
  tags?: string[];
  marks: number;
  negativeMarks: number;
  reviewStatus?: ReviewStatus;
}

export const banksApi = {
  listBanks: (params?: { q?: string; includePublic?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.includePublic) qs.set('includePublic', '1');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ banks: QuestionBank[] }>(`/api/banks${suffix}`);
  },

  createBank: (input: {
    title: string;
    description?: string | null;
    subject?: string | null;
    isPublic?: boolean;
  }) =>
    apiRequest<{ bank: QuestionBank }>('/api/banks', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getBank: (bankId: string) =>
    apiRequest<BankDetailResponse>(`/api/banks/${encodeURIComponent(bankId)}`),

  updateBank: (
    bankId: string,
    input: Partial<{
      title: string;
      description: string | null;
      subject: string | null;
      isPublic: boolean;
    }>
  ) =>
    apiRequest<{ bank: QuestionBank }>(`/api/banks/${encodeURIComponent(bankId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  deleteBank: (bankId: string) =>
    apiRequest<{ ok: boolean }>(`/api/banks/${encodeURIComponent(bankId)}`, {
      method: 'DELETE',
    }),

  listQuestions: (bankId: string, params: QuestionListParams = {}) => {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params.subject) qs.set('subject', params.subject);
    if (params.topic) qs.set('topic', params.topic);
    if (params.difficulty) qs.set('difficulty', params.difficulty);
    if (params.type) qs.set('type', params.type);
    if (params.reviewStatus) qs.set('reviewStatus', params.reviewStatus);
    if (params.groupId) qs.set('groupId', params.groupId);
    if (params.tag) qs.set('tag', params.tag);
    if (params.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<QuestionListResponse>(
      `/api/banks/${encodeURIComponent(bankId)}/questions${suffix}`
    );
  },

  createQuestion: (bankId: string, input: UpsertQuestionInput) =>
    apiRequest<{ question: Question }>(
      `/api/banks/${encodeURIComponent(bankId)}/questions`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),

  updateQuestion: (
    bankId: string,
    questionId: string,
    input: Partial<UpsertQuestionInput>
  ) =>
    apiRequest<{ question: Question }>(
      `/api/banks/${encodeURIComponent(bankId)}/questions/${encodeURIComponent(questionId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    ),

  deleteQuestion: (bankId: string, questionId: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/banks/${encodeURIComponent(bankId)}/questions/${encodeURIComponent(questionId)}`,
      { method: 'DELETE' }
    ),

  bulkQuestions: (
    bankId: string,
    input: {
      action: 'delete' | 'update_metadata' | 'assign_group';
      questionIds: string[];
      groupId?: string | null;
      patch?: {
        difficulty?: DifficultyLevel;
        subject?: string | null;
        topic?: string | null;
        marks?: number;
        negativeMarks?: number;
        reviewStatus?: ReviewStatus;
      };
    }
  ) =>
    apiRequest<{ ok: boolean; affectedCount: number }>(
      `/api/banks/${encodeURIComponent(bankId)}/questions/bulk`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),

  listVersions: (bankId: string, questionId: string) =>
    apiRequest<{
      questionId: string;
      currentVersionId: string | null;
      versions: QuestionVersion[];
    }>(
      `/api/banks/${encodeURIComponent(bankId)}/questions/${encodeURIComponent(questionId)}/versions`
    ),

  restoreVersion: (bankId: string, questionId: string, versionId: string) =>
    apiRequest<{ question: Question }>(
      `/api/banks/${encodeURIComponent(bankId)}/questions/${encodeURIComponent(questionId)}/versions/${encodeURIComponent(versionId)}/restore`,
      { method: 'POST' }
    ),

  createGroup: (
    bankId: string,
    input: { title?: string | null; stimulusMd: string }
  ) =>
    apiRequest<{ group: QuestionGroup }>(
      `/api/banks/${encodeURIComponent(bankId)}/groups`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),

  deleteGroup: (bankId: string, groupId: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/banks/${encodeURIComponent(bankId)}/groups/${encodeURIComponent(groupId)}`,
      { method: 'DELETE' }
    ),

  scanDuplicates: (bankId: string, similarityThreshold = 0.72) =>
    apiRequest<DuplicateScanReport>(
      `/api/banks/${encodeURIComponent(bankId)}/duplicates`,
      {
        method: 'POST',
        body: JSON.stringify({ similarityThreshold }),
      }
    ),

  exportBankCsvEnvelope: (bankId: string) =>
    apiRequest<{ filename: string; contentType: string; csv: string }>(
      `/api/banks/${encodeURIComponent(bankId)}/export?format=csv&envelope=1`
    ),

  exportBankJsonEnvelope: (bankId: string) =>
    apiRequest<{ filename: string; contentType: string; data: unknown }>(
      `/api/banks/${encodeURIComponent(bankId)}/export?format=json&envelope=1`
    ),

  importBank: (
    bankId: string,
    input: { format: 'csv' | 'json'; csv?: string; questions?: unknown[] }
  ) =>
    apiRequest<{
      importedCount: number;
      errorCount: number;
      errors: Array<{ row: number; message: string }>;
    }>(`/api/banks/${encodeURIComponent(bankId)}/import`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
};
