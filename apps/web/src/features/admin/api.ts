import type {
  AbuseReport,
  AbuseReportStatus,
  AbuseReportTargetType,
  QuotaTelemetry,
  QuizMode,
  QuizStatus,
  UserRole,
} from '@quizpilot/shared';
import { apiRequest } from '../../lib/api.js';

export interface AdminPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface AdminAbuseReport extends AbuseReport {
  reporterName: string | null;
  reporterEmail: string | null;
  resolvedByName: string | null;
  targetTitle: string | null;
}

export interface AdminReportsResponse {
  reports: AdminAbuseReport[];
  countsByStatus: Record<AbuseReportStatus, number>;
  pagination: AdminPagination;
}

export interface AdminUserItem {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  role: UserRole;
  quizCount: number;
  bankCount: number;
  attemptCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUsersResponse {
  users: AdminUserItem[];
  pagination: AdminPagination;
}

export interface AdminQuizItem {
  id: string;
  creatorId: string;
  creatorName: string;
  creatorEmail: string;
  title: string;
  mode: QuizMode;
  joinCode: string;
  accessMode: string;
  status: QuizStatus;
  attemptCount: number;
  openReportCount: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminQuizzesResponse {
  quizzes: AdminQuizItem[];
  pagination: AdminPagination;
}

export interface AdminQuotaResponse extends QuotaTelemetry {
  quota: QuotaTelemetry;
  activeQuizzes: number;
  expiredBlobCount: number;
  storageBackend: 'd1' | 'r2';
  d1UsageRatio: number;
  warningLevel: 'normal' | 'warning' | 'critical';
  warnings: string[];
  totals: {
    users: number;
    quizzes: number;
    banks: number;
    attempts: number;
    openReports: number;
  };
}

export type ModerationResolutionAction =
  | 'none'
  | 'close_quiz'
  | 'archive_quiz'
  | 'make_bank_private';

export const adminApi = {
  submitReport: (input: {
    targetType: AbuseReportTargetType;
    targetId: string;
    reason: string;
    details?: string | null;
  }) =>
    apiRequest<{ report: AdminAbuseReport }>('/api/admin/reports', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listReports: (
    params: { status?: string; targetType?: string; page?: number; pageSize?: number } = {}
  ) => {
    const qs = new URLSearchParams();
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.targetType && params.targetType !== 'all') {
      qs.set('targetType', params.targetType);
    }
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<AdminReportsResponse>(`/api/admin/reports${suffix}`);
  },

  updateReport: (
    reportId: string,
    input: {
      status: Exclude<AbuseReportStatus, 'open'>;
      action?: ModerationResolutionAction;
    }
  ) =>
    apiRequest<{ report: AdminAbuseReport; appliedAction: ModerationResolutionAction }>(
      `/api/admin/reports/${encodeURIComponent(reportId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    ),

  listUsers: (
    params: { q?: string; role?: string; page?: number; pageSize?: number } = {}
  ) => {
    const qs = new URLSearchParams();
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.role && params.role !== 'all') qs.set('role', params.role);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<AdminUsersResponse>(`/api/admin/users${suffix}`);
  },

  updateUserRole: (userId: string, role: UserRole) =>
    apiRequest<{ user: AdminUserItem }>(
      `/api/admin/users/${encodeURIComponent(userId)}/role`,
      {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      }
    ),

  listQuizzes: (
    params: {
      q?: string;
      status?: string;
      mode?: string;
      page?: number;
      pageSize?: number;
    } = {}
  ) => {
    const qs = new URLSearchParams();
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.mode && params.mode !== 'all') qs.set('mode', params.mode);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<AdminQuizzesResponse>(`/api/admin/quizzes${suffix}`);
  },

  updateQuizStatus: (quizId: string, status: QuizStatus) =>
    apiRequest<{ quiz: { id: string; status: QuizStatus; updatedAt: string } }>(
      `/api/admin/quizzes/${encodeURIComponent(quizId)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    ),

  updateBankVisibility: (bankId: string, isPublic: boolean) =>
    apiRequest<{ bank: { id: string; title: string; isPublic: boolean } }>(
      `/api/admin/banks/${encodeURIComponent(bankId)}/visibility`,
      {
        method: 'PATCH',
        body: JSON.stringify({ isPublic }),
      }
    ),

  getQuota: () => apiRequest<AdminQuotaResponse>('/api/admin/quota'),

  purgeExpiredBlobs: () =>
    apiRequest<{ purgedCount: number; storageBackend: string; updatedAt: string }>(
      '/api/admin/blobs/purge',
      { method: 'POST' }
    ),
};
