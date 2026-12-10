import type {
  BadgeCode,
  QuestionAnalyticsItem,
  QuizMode,
  QuizStatus,
  TopicBreakdownItem,
  UserBadge,
} from '@quizpilot/shared';
import {
  getConfiguredApiBase,
  isStaticDemoMode,
} from '../../lib/localDemoEngine.js';
import { ApiError, apiRequest } from '../../lib/api.js';

export interface OverviewMetrics {
  totalBanks: number;
  totalQuestions: number;
  totalQuizzes: number;
  activeQuizzes: number;
  totalAttemptsReceived: number;
  completedAttemptsReceived: number;
  averageScorePct: number;
}

export interface RecentQuizSummary {
  id: string;
  title: string;
  mode: QuizMode;
  joinCode: string;
  status: QuizStatus;
  durationSec: number | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  attemptCount: number;
  completedCount: number;
  averageScorePct: number | null;
}

export interface RecentBankSummary {
  id: string;
  title: string;
  subject: string | null;
  isPublic: boolean;
  questionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AnalyticsOverviewResponse {
  metrics: OverviewMetrics;
  recentQuizzes: RecentQuizSummary[];
  recentBanks: RecentBankSummary[];
}

export interface ScoreDistributionBucket {
  label: string;
  minPct: number;
  maxPct: number;
  count: number;
  percentage: number;
}

export interface DetailedQuestionAnalytics extends QuestionAnalyticsItem {
  orderIndex: number;
  poolGroup: string | null;
  type: string;
  difficulty: string;
  subject: string | null;
  topic: string | null;
  marks: number;
  isDifficult: boolean;
}

export interface QuizAnalyticsResponse {
  quiz: {
    id: string;
    title: string;
    description: string | null;
    mode: QuizMode;
    joinCode: string;
    status: QuizStatus;
    durationSec: number | null;
    publishedAt: string | null;
    createdAt: string;
  };
  quizId: string;
  totalAttempts: number;
  completedAttempts: number;
  averageScore: number;
  medianScore: number;
  minScore: number;
  maxScore: number;
  maxPossibleScore: number;
  averageDurationMs: number | null;
  scoreDistribution: ScoreDistributionBucket[];
  questionStats: DetailedQuestionAnalytics[];
  difficultQuestions: DetailedQuestionAnalytics[];
  topicBreakdown: TopicBreakdownItem[];
  insights: {
    headline: string;
    highlights: string[];
    focusAreas: string[];
  };
}

export interface QuizAttemptRow {
  id: string;
  quizId?: string;
  userId: string | null;
  guestId: string | null;
  displayName: string;
  participantEmail: string | null;
  actorType: 'account' | 'guest';
  status: 'in_progress' | 'submitted' | 'timed_out' | 'regraded';
  score: number | null;
  maxScore: number | null;
  percentage: number | null;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  assignedCount: number;
  durationMs: number | null;
  activityWarnings?: number;
  startedAt: string;
  submittedAt: string | null;
  regradedAt: string | null;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface PaginatedAttemptsResponse {
  quizId: string;
  attempts: QuizAttemptRow[];
  pagination: PaginationMeta;
}

export interface QuizExportJsonResponse extends QuizAnalyticsResponse {
  exportedAt: string;
  attempts: QuizAttemptRow[];
}

export interface BadgeCatalogEntry {
  code: BadgeCode;
  title: string;
  description: string;
  criteriaLabel: string;
  earned: boolean;
  awardedAt: string | null;
  metadata: Record<string, unknown> | null;
}

export interface StudentAnalyticsResponse {
  summary: {
    totalAttempts: number;
    completedAttempts: number;
    averageScorePct: number;
    bestScorePct: number;
    totalCorrect: number;
    totalAnswered: number;
    overallAccuracyRate: number;
  };
  personalBests: {
    highestScorePct: number;
    highestScoreQuiz: {
      attemptId: string;
      quizId: string;
      quizTitle: string;
      score: number;
      maxScore: number;
      percentage: number;
      submittedAt: string | null;
    } | null;
    fastestPerfectAttempt: {
      attemptId: string;
      quizId: string;
      quizTitle: string;
      durationMs: number;
      percentage: number;
      submittedAt: string | null;
    } | null;
    longestCorrectStreak: number;
    bestByQuiz: Array<{
      quizId: string;
      quizTitle: string;
      bestScore: number;
      maxScore: number;
      bestPercentage: number;
      attemptsCount: number;
      lastAttemptAt: string;
    }>;
  };
  history: Array<{
    attemptId: string;
    quizId: string;
    quizTitle: string;
    mode: QuizMode;
    joinCode: string;
    status: string;
    score: number | null;
    maxScore: number | null;
    percentage: number | null;
    correctCount: number;
    incorrectCount: number;
    unansweredCount: number;
    durationMs: number | null;
    startedAt: string;
    submittedAt: string | null;
  }>;
  topicPerformance: TopicBreakdownItem[];
  strongestTopics: TopicBreakdownItem[];
  weakestTopics: TopicBreakdownItem[];
  trends: Array<{
    attemptId: string;
    quizId: string;
    quizTitle: string;
    date: string;
    score: number;
    maxScore: number;
    percentage: number;
    accuracyRate: number;
  }>;
  trendDirection: 'improving' | 'declining' | 'steady' | 'insufficient_data';
  badges: UserBadge[];
  badgeCatalog: BadgeCatalogEntry[];
}

export const analyticsApi = {
  getOverview: () =>
    apiRequest<AnalyticsOverviewResponse>('/api/analytics/overview'),

  getMe: () => apiRequest<StudentAnalyticsResponse>('/api/analytics/me'),

  getQuizAnalytics: (quizId: string) =>
    apiRequest<QuizAnalyticsResponse>(
      `/api/analytics/quizzes/${encodeURIComponent(quizId)}`
    ),

  getQuizAttempts: (
    quizId: string,
    params: {
      page?: number;
      pageSize?: number;
      status?: string;
      q?: string;
      sort?: string;
      order?: 'asc' | 'desc';
    } = {}
  ) => {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.sort) qs.set('sort', params.sort);
    if (params.order) qs.set('order', params.order);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<PaginatedAttemptsResponse>(
      `/api/analytics/quizzes/${encodeURIComponent(quizId)}/attempts${suffix}`
    );
  },

  getQuizExportJson: (quizId: string) =>
    apiRequest<QuizExportJsonResponse>(
      `/api/analytics/quizzes/${encodeURIComponent(quizId)}/export?format=json`
    ),

  downloadQuizCsv: async (quizId: string, filenameSlug: string): Promise<void> => {
    let blob: Blob;
    if (isStaticDemoMode()) {
      const data = await apiRequest<{ attempts: QuizAttemptRow[] }>(
        `/api/analytics/quizzes/${encodeURIComponent(quizId)}/attempts`
      );
      const header = 'Attempt ID,Participant,Status,Score,Max Score,Percentage,Correct,Incorrect';
      const lines = data.attempts.map((a) =>
        [
          a.id,
          `"${a.displayName.replace(/"/g, '""')}"`,
          a.status,
          a.score ?? 0,
          a.maxScore ?? 0,
          a.percentage ?? 0,
          a.correctCount,
          a.incorrectCount,
        ].join(',')
      );
      blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    } else {
      const apiBase = getConfiguredApiBase();
      const response = await fetch(
        `${apiBase}/api/analytics/quizzes/${encodeURIComponent(quizId)}/export?format=csv`,
        { credentials: 'include' }
      );
      if (!response.ok) {
        throw new ApiError(
          response.status,
          'EXPORT_FAILED',
          `CSV export failed (${response.status})`
        );
      }
      blob = await response.blob();
    }
    const url = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `quizpilot-${filenameSlug || 'quiz'}-attempts.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } finally {
      URL.revokeObjectURL(url);
    }
  },
};
