import type {
  ActivityEventType,
  AnswerKey,
  Attempt,
  AttemptAnswer,
  PublicQuizQuestion,
  QuizAccessMode,
  QuizConfig,
  QuizMode,
  QuizStatus,
  ResultsReleaseMode,
  ShortAnswerRules,
  SubmittedAnswerValue,
  UserBadge,
} from '@quizpilot/shared';
import { apiRequest } from '../../lib/api.js';

export interface PublicQuizSummary {
  id: string;
  title: string;
  description: string | null;
  mode: QuizMode;
  joinCode: string;
  accessMode: QuizAccessMode;
  hasPasscode: boolean;
  config: QuizConfig;
  startsAt: string | null;
  endsAt: string | null;
  durationSec: number | null;
  resultsReleaseMode: ResultsReleaseMode;
  status: QuizStatus;
  questionCount: number;
}

export interface QuizInfoResponse {
  quiz: PublicQuizSummary;
  activeAttempt: Attempt | null;
  previousAttempts: Attempt[];
  resultsReleased: boolean;
  serverNowMs: number;
}

export interface AttemptSessionResponse {
  attempt: Attempt;
  questions: PublicQuizQuestion[];
  answers: AttemptAnswer[];
  serverNowMs: number;
  serverDeadlineAt: string | null;
  quiz: PublicQuizSummary;
  resumed?: boolean;
  resultsReleased?: boolean;
}

export interface SubmitAttemptResponse {
  attempt: Attempt;
  resultsReleased: boolean;
  newlyAwardedBadges: UserBadge[];
  alreadySubmitted: boolean;
}

export interface AttemptResultBreakdownItem {
  questionVersionId: string;
  orderIndex: number;
  type: PublicQuizQuestion['type'];
  stemMd: string;
  stimulusMd: string | null;
  mediaAssetKey: string | null;
  cropAssetKey: string | null;
  options: PublicQuizQuestion['options'];
  marks: number;
  negativeMarks: number;
  submittedAnswer: SubmittedAnswerValue | null;
  answerKey: AnswerKey | null;
  shortAnswerRules: ShortAnswerRules | null;
  explanationMd: string | null;
  isCorrect: boolean;
  awardedMarks: number;
  manualOverride: number | null;
  effectiveMarks: number;
}

export interface AttemptResultsResponse {
  attempt: Attempt;
  resultsReleased: boolean;
  releaseMode: ResultsReleaseMode;
  endsAt: string | null;
  quizTitle: string;
  quizMode: QuizMode;
  breakdown: AttemptResultBreakdownItem[] | null;
  badges: UserBadge[];
  serverNowMs: number;
}

export const attemptApi = {
  getQuizInfo: (quizId: string) =>
    apiRequest<QuizInfoResponse>(`/api/attempts/quiz/${encodeURIComponent(quizId)}`),

  startAttempt: (input: {
    quizId: string;
    passcode?: string;
    identifier?: string;
    displayName?: string;
  }) =>
    apiRequest<AttemptSessionResponse>('/api/attempts/start', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getAttempt: (attemptId: string) =>
    apiRequest<AttemptSessionResponse>(
      `/api/attempts/${encodeURIComponent(attemptId)}`
    ),

  saveAnswers: (
    attemptId: string,
    answers: Array<{
      questionVersionId: string;
      answer: SubmittedAnswerValue | null;
    }>
  ) =>
    apiRequest<{ ok: boolean; savedCount: number; serverNowMs: number }>(
      `/api/attempts/${encodeURIComponent(attemptId)}/answers`,
      {
        method: 'PUT',
        body: JSON.stringify({ answers }),
      }
    ),

  submitAttempt: (
    attemptId: string,
    answers?: Array<{
      questionVersionId: string;
      answer: SubmittedAnswerValue | null;
    }>
  ) =>
    apiRequest<SubmitAttemptResponse>(
      `/api/attempts/${encodeURIComponent(attemptId)}/submit`,
      {
        method: 'POST',
        body: JSON.stringify(answers && answers.length > 0 ? { answers } : {}),
      }
    ),

  getResults: (attemptId: string) =>
    apiRequest<AttemptResultsResponse>(
      `/api/attempts/${encodeURIComponent(attemptId)}/results`
    ),

  logActivity: (
    attemptId: string,
    input: { eventType: ActivityEventType; durationMs?: number | null }
  ) =>
    apiRequest<{ ok: boolean }>(
      `/api/attempts/${encodeURIComponent(attemptId)}/activity`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),
};
