import type {
  AnswerKey,
  AttemptAnswer,
  AttemptStatus,
  Quiz,
  QuizAccessMode,
  QuizConfig,
  QuizMode,
  QuizQuestionSnapshot,
  QuizRosterEntry,
  ResultsReleaseMode,
  ShortAnswerRules,
} from '@quizpilot/shared';
import { apiRequest } from '../../lib/api.js';

export interface QuizQuestionItemInput {
  questionId: string;
  poolGroup?: string | null;
  marksOverride?: number | null;
  negativeMarksOverride?: number | null;
}

export interface DraftQuestionPreview extends QuizQuestionItemInput {
  questionVersionId: string | null;
  stemMd: string;
  type: string;
  marks: number;
  negativeMarks: number;
  difficulty: string;
  topic: string | null;
}

export interface QuizDetailResponse {
  quiz: Quiz & { resultsReleasedAt?: string | null };
  questionItems: QuizQuestionItemInput[];
  draftPreviews: DraftQuestionPreview[];
  snapshots: QuizQuestionSnapshot[];
  rosterCount: number;
}

export interface QuizAttemptWithAnswers {
  id: string;
  quizId: string;
  userId: string | null;
  guestId: string | null;
  displayName: string;
  assignedQuestionIds: string[];
  startedAt: string;
  serverDeadlineAt: string | null;
  submittedAt: string | null;
  status: AttemptStatus;
  score: number | null;
  maxScore: number | null;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  regradedAt: string | null;
  answers?: AttemptAnswer[];
}

export interface CreateQuizInput {
  title: string;
  description?: string | null;
  mode: QuizMode;
  accessMode: QuizAccessMode;
  passcode?: string | null;
  config: QuizConfig;
  startsAt?: string | null;
  endsAt?: string | null;
  durationSec?: number | null;
  resultsReleaseMode: ResultsReleaseMode;
  questionItems: QuizQuestionItemInput[];
}

export const quizzesApi = {
  listQuizzes: () =>
    apiRequest<{
      quizzes: Array<
        Quiz & {
          questionCount?: number;
          attemptCount?: number;
          resultsReleasedAt?: string | null;
        }
      >;
    }>('/api/quizzes'),

  createQuiz: (input: CreateQuizInput) =>
    apiRequest<{ quiz: Quiz; questionItems: QuizQuestionItemInput[] }>('/api/quizzes', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getQuiz: (quizId: string) =>
    apiRequest<QuizDetailResponse>(`/api/quizzes/${encodeURIComponent(quizId)}`),

  updateQuiz: (
    quizId: string,
    input: Partial<CreateQuizInput> & { status?: Quiz['status'] }
  ) =>
    apiRequest<{ quiz: Quiz; questionItems: QuizQuestionItemInput[] }>(
      `/api/quizzes/${encodeURIComponent(quizId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    ),

  deleteQuiz: (quizId: string) =>
    apiRequest<{ ok: boolean }>(`/api/quizzes/${encodeURIComponent(quizId)}`, {
      method: 'DELETE',
    }),

  publishQuiz: (quizId: string, questionItems?: QuizQuestionItemInput[]) =>
    apiRequest<{ quiz: Quiz; snapshots: QuizQuestionSnapshot[] }>(
      `/api/quizzes/${encodeURIComponent(quizId)}/publish`,
      {
        method: 'POST',
        body: JSON.stringify(questionItems ? { questionItems } : {}),
      }
    ),

  closeQuiz: (quizId: string) =>
    apiRequest<{ quiz: Quiz }>(`/api/quizzes/${encodeURIComponent(quizId)}/close`, {
      method: 'POST',
    }),

  releaseResults: (quizId: string) =>
    apiRequest<{ quiz: Quiz; resultsReleasedAt: string }>(
      `/api/quizzes/${encodeURIComponent(quizId)}/release-results`,
      { method: 'POST' }
    ),

  listRoster: (quizId: string) =>
    apiRequest<{ entries: QuizRosterEntry[] }>(
      `/api/quizzes/${encodeURIComponent(quizId)}/roster`
    ),

  uploadRoster: (
    quizId: string,
    input: {
      csv?: string;
      entries?: Array<{ identifier: string; displayName: string; maxAttempts?: number }>;
      replaceAll?: boolean;
    }
  ) =>
    apiRequest<{ upsertedCount: number; entries: QuizRosterEntry[] }>(
      `/api/quizzes/${encodeURIComponent(quizId)}/roster`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),

  deleteRosterEntry: (quizId: string, entryId: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/quizzes/${encodeURIComponent(quizId)}/roster/${encodeURIComponent(entryId)}`,
      { method: 'DELETE' }
    ),

  listAttempts: (quizId: string) =>
    apiRequest<{ attempts: QuizAttemptWithAnswers[] }>(
      `/api/quizzes/${encodeURIComponent(quizId)}/attempts?includeAnswers=1`
    ),

  regradeQuiz: (
    quizId: string,
    patches: Array<{
      questionVersionId: string;
      answerKey?: AnswerKey | null;
      shortAnswerRules?: ShortAnswerRules | null;
      marks?: number;
      negativeMarks?: number;
      explanationMd?: string | null;
    }>
  ) =>
    apiRequest<{
      updatedQuestions: number;
      regradedAttempts: number;
      regradedAt: string;
    }>(`/api/quizzes/${encodeURIComponent(quizId)}/regrade`, {
      method: 'POST',
      body: JSON.stringify({ patches }),
    }),

  overrideAttemptAnswer: (
    attemptId: string,
    questionVersionId: string,
    manualOverride: number | null
  ) =>
    apiRequest<{ attempt: QuizAttemptWithAnswers }>(
      `/api/attempts/${encodeURIComponent(attemptId)}/answers/${encodeURIComponent(questionVersionId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ manualOverride }),
      }
    ),
};
