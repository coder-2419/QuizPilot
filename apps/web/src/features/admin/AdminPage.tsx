import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Database,
  HardDrive,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';
import type { AbuseReportStatus, QuizStatus, UserRole } from '@quizpilot/shared';
import { ApiError } from '../../lib/api.js';
import { useAuth } from '../auth/AuthContext.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/ui/index.js';
import {
  adminApi,
  type AdminQuotaResponse,
  type AdminQuizzesResponse,
  type AdminReportsResponse,
  type AdminUsersResponse,
  type ModerationResolutionAction,
} from './api.js';
import { ReportAbuseButton } from './ReportAbuseModal.js';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function reportStatusVariant(status: AbuseReportStatus) {
  switch (status) {
    case 'open':
      return 'danger' as const;
    case 'investigating':
      return 'warning' as const;
    case 'resolved':
      return 'success' as const;
    case 'dismissed':
      return 'outline' as const;
  }
}

function quizStatusVariant(status: QuizStatus) {
  switch (status) {
    case 'active':
      return 'success' as const;
    case 'published':
      return 'indigo' as const;
    case 'closed':
      return 'warning' as const;
    case 'archived':
      return 'danger' as const;
    default:
      return 'outline' as const;
  }
}

export function AdminPage(): React.ReactElement {
  const { actor, loading: authLoading } = useAuth();
  const isAdmin = actor?.role === 'admin' && !actor.isGuest;

  const [activeTab, setActiveTab] = React.useState('reports');
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [actionMessage, setActionMessage] = React.useState<string | null>(null);

  // Quota telemetry
  const [quota, setQuota] = React.useState<AdminQuotaResponse | null>(null);
  const [quotaLoading, setQuotaLoading] = React.useState(false);
  const [purgingBlobs, setPurgingBlobs] = React.useState(false);

  // Abuse reports
  const [reportsData, setReportsData] = React.useState<AdminReportsResponse | null>(null);
  const [reportsLoading, setReportsLoading] = React.useState(false);
  const [reportStatusFilter, setReportStatusFilter] = React.useState('all');
  const [reportTypeFilter, setReportTypeFilter] = React.useState('all');
  const [reportPage, setReportPage] = React.useState(1);
  const [busyReportId, setBusyReportId] = React.useState<string | null>(null);

  // Quizzes moderation
  const [quizzesData, setQuizzesData] = React.useState<AdminQuizzesResponse | null>(null);
  const [quizzesLoading, setQuizzesLoading] = React.useState(false);
  const [quizQuery, setQuizQuery] = React.useState('');
  const [quizStatusFilter, setQuizStatusFilter] = React.useState('all');
  const [quizPage, setQuizPage] = React.useState(1);
  const [busyQuizId, setBusyQuizId] = React.useState<string | null>(null);

  // Users moderation
  const [usersData, setUsersData] = React.useState<AdminUsersResponse | null>(null);
  const [usersLoading, setUsersLoading] = React.useState(false);
  const [userQuery, setUserQuery] = React.useState('');
  const [userRoleFilter, setUserRoleFilter] = React.useState('all');
  const [userPage, setUserPage] = React.useState(1);
  const [busyUserId, setBusyUserId] = React.useState<string | null>(null);

  const loadQuota = React.useCallback(async () => {
    if (!isAdmin) return;
    setQuotaLoading(true);
    try {
      const res = await adminApi.getQuota();
      setQuota(res);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Unable to load quota telemetry.'
      );
    } finally {
      setQuotaLoading(false);
    }
  }, [isAdmin]);

  const loadReports = React.useCallback(async () => {
    if (!isAdmin) return;
    setReportsLoading(true);
    try {
      const res = await adminApi.listReports({
        status: reportStatusFilter,
        targetType: reportTypeFilter,
        page: reportPage,
        pageSize: 15,
      });
      setReportsData(res);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Unable to load abuse reports.'
      );
    } finally {
      setReportsLoading(false);
    }
  }, [isAdmin, reportStatusFilter, reportTypeFilter, reportPage]);

  const loadQuizzes = React.useCallback(async () => {
    if (!isAdmin) return;
    setQuizzesLoading(true);
    try {
      const res = await adminApi.listQuizzes({
        q: quizQuery,
        status: quizStatusFilter,
        page: quizPage,
        pageSize: 15,
      });
      setQuizzesData(res);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Unable to load quizzes.'
      );
    } finally {
      setQuizzesLoading(false);
    }
  }, [isAdmin, quizQuery, quizStatusFilter, quizPage]);

  const loadUsers = React.useCallback(async () => {
    if (!isAdmin) return;
    setUsersLoading(true);
    try {
      const res = await adminApi.listUsers({
        q: userQuery,
        role: userRoleFilter,
        page: userPage,
        pageSize: 15,
      });
      setUsersData(res);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Unable to load users.'
      );
    } finally {
      setUsersLoading(false);
    }
  }, [isAdmin, userQuery, userRoleFilter, userPage]);

  React.useEffect(() => {
    if (!authLoading && isAdmin) {
      void loadQuota();
    }
  }, [authLoading, isAdmin, loadQuota]);

  React.useEffect(() => {
    if (!authLoading && isAdmin) {
      void loadReports();
    }
  }, [authLoading, isAdmin, loadReports]);

  React.useEffect(() => {
    if (!authLoading && isAdmin) {
      void loadQuizzes();
    }
  }, [authLoading, isAdmin, loadQuizzes]);

  React.useEffect(() => {
    if (!authLoading && isAdmin) {
      void loadUsers();
    }
  }, [authLoading, isAdmin, loadUsers]);

  async function handleUpdateReport(
    reportId: string,
    status: Exclude<AbuseReportStatus, 'open'>,
    action: ModerationResolutionAction = 'none'
  ) {
    setActionError(null);
    setActionMessage(null);
    setBusyReportId(reportId);
    try {
      await adminApi.updateReport(reportId, { status, action });
      setActionMessage(
        action !== 'none'
          ? `Report marked ${status} and applied ${action.replaceAll('_', ' ')}.`
          : `Report marked ${status}.`
      );
      await Promise.all([loadReports(), loadQuota(), loadQuizzes()]);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Failed to update report.'
      );
    } finally {
      setBusyReportId(null);
    }
  }

  async function handleQuizStatusChange(quizId: string, status: QuizStatus) {
    setActionError(null);
    setActionMessage(null);
    setBusyQuizId(quizId);
    try {
      await adminApi.updateQuizStatus(quizId, status);
      setActionMessage(`Quiz status updated to "${status}".`);
      await Promise.all([loadQuizzes(), loadQuota()]);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Failed to update quiz status.'
      );
    } finally {
      setBusyQuizId(null);
    }
  }

  async function handleUserRoleChange(userId: string, role: UserRole) {
    setActionError(null);
    setActionMessage(null);
    setBusyUserId(userId);
    try {
      await adminApi.updateUserRole(userId, role);
      setActionMessage(`User role updated to "${role}".`);
      await loadUsers();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Failed to update user role.'
      );
    } finally {
      setBusyUserId(null);
    }
  }

  async function handlePurgeExpiredBlobs() {
    setActionError(null);
    setActionMessage(null);
    setPurgingBlobs(true);
    try {
      const res = await adminApi.purgeExpiredBlobs();
      setActionMessage(
        `Purged ${res.purgedCount} expired blob${res.purgedCount === 1 ? '' : 's'} from ${res.storageBackend.toUpperCase()} storage.`
      );
      await loadQuota();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Blob purge failed.'
      );
    } finally {
      setPurgingBlobs(false);
    }
  }

  if (authLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Admin Moderation &amp; Quotas
          </h1>
          <p className="text-sm text-slate-600">
            Platform moderation queue and Cloudflare Free-tier telemetry.
          </p>
        </div>

        <Alert variant="error" title="Administrator role required">
          Your current session does not have <code className="text-xs">admin</code>{' '}
          permissions. Moderation endpoints are strictly protected by{' '}
          <code className="text-xs">requireRole(&apos;admin&apos;)</code>.
        </Alert>

        <div className="flex flex-wrap items-center gap-3">
          <Link to="/">
            <Button variant="primary">Return to Dashboard</Button>
          </Link>
          <ReportAbuseButton buttonLabel="Submit Abuse Report" />
        </div>
      </div>
    );
  }

  const d1Pct = quota
    ? Math.min(100, Math.round((quota.d1RowsWrittenEstimate24h / quota.d1DailyLimit) * 1000) / 10)
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-6 w-6 text-indigo-600" aria-hidden="true" />
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Admin Moderation &amp; Quotas
            </h1>
          </div>
          <p className="text-sm text-slate-600">
            Triage abuse reports, moderate quizzes and user roles, and monitor
            Cloudflare Free-tier D1/blob headroom.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ReportAbuseButton
            buttonLabel="New Report"
            onSubmitted={() => void Promise.all([loadReports(), loadQuota()])}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void Promise.all([
                loadQuota(),
                loadReports(),
                loadQuizzes(),
                loadUsers(),
              ])
            }
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      {actionError ? (
        <Alert variant="error" title="Moderation error">
          {actionError}
        </Alert>
      ) : null}

      {actionMessage ? (
        <Alert variant="success" title="Updated">
          {actionMessage}
        </Alert>
      ) : null}

      {/* ================================================================== */}
      {/* CLOUDFLARE FREE-TIER QUOTA TELEMETRY PANEL                         */}
      {/* ================================================================== */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Database className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                Cloudflare Free-Tier Telemetry
              </CardTitle>
              <CardDescription>
                24-hour D1 write estimate, active Durable Object rooms, and blob
                storage utilization.
              </CardDescription>
            </div>
            {quota ? (
              <div className="flex items-center gap-2">
                <Badge
                  variant={
                    quota.warningLevel === 'critical'
                      ? 'danger'
                      : quota.warningLevel === 'warning'
                        ? 'warning'
                        : 'success'
                  }
                  className="capitalize"
                >
                  Status: {quota.warningLevel}
                </Badge>
                <Badge variant={quota.r2Enabled ? 'indigo' : 'outline'}>
                  Storage: {quota.r2Enabled ? 'R2 Enabled' : 'D1 Blob Fallback'}
                </Badge>
              </div>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {quotaLoading && !quota ? (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <Skeleton className="h-24 rounded-xl" />
              <Skeleton className="h-24 rounded-xl" />
              <Skeleton className="h-24 rounded-xl" />
              <Skeleton className="h-24 rounded-xl" />
            </div>
          ) : quota ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                  <p className="text-xs font-medium text-slate-500">
                    24h D1 Rows Written (Est.)
                  </p>
                  <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">
                    {quota.d1RowsWrittenEstimate24h.toLocaleString()}
                    <span className="text-xs font-normal text-slate-500">
                      {' '}
                      / {quota.d1DailyLimit.toLocaleString()}
                    </span>
                  </p>
                  <div className="mt-2 h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        quota.warningLevel === 'critical'
                          ? 'bg-rose-600'
                          : d1Pct >= 60
                            ? 'bg-amber-500'
                            : 'bg-indigo-600'
                      }`}
                      style={{ width: `${Math.max(2, d1Pct)}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                    {d1Pct}% of daily Free-tier quota
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                  <p className="text-xs font-medium text-slate-500 flex items-center gap-1">
                    <Radio className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                    Active Quizzes &amp; Live Rooms
                  </p>
                  <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">
                    {quota.activeLiveRooms} live
                    <span className="text-sm font-normal text-slate-500">
                      {' '}
                      · {quota.activeQuizzes} active
                    </span>
                  </p>
                  <p className="mt-2 text-xs text-slate-500 tabular-nums">
                    {quota.totals.quizzes} total quizzes · {quota.totals.attempts}{' '}
                    attempts
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                  <p className="text-xs font-medium text-slate-500 flex items-center gap-1">
                    <HardDrive className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
                    Asset Blobs ({quota.storageBackend.toUpperCase()})
                  </p>
                  <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">
                    {formatBytes(quota.storedBlobBytes)}
                  </p>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-500 tabular-nums">
                      {quota.storedBlobCount} blobs ({quota.expiredBlobCount} expired)
                    </span>
                    {quota.expiredBlobCount > 0 ? (
                      <Button
                        size="sm"
                        variant="outline"
                        isLoading={purgingBlobs}
                        onClick={() => void handlePurgeExpiredBlobs()}
                        className="h-7 px-2 text-xs"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        Purge
                      </Button>
                    ) : null}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                  <p className="text-xs font-medium text-slate-500 flex items-center gap-1">
                    <Users className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
                    Platform Footprint
                  </p>
                  <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">
                    {quota.totals.users} users
                  </p>
                  <p className="mt-2 text-xs text-slate-500 tabular-nums">
                    {quota.totals.banks} banks · {quota.totals.openReports} open
                    reports
                  </p>
                </div>
              </div>

              {quota.warnings.length > 0 ? (
                <Alert
                  variant={quota.warningLevel === 'critical' ? 'error' : 'warning'}
                  title="Active Telemetry Warnings"
                >
                  <ul className="list-disc pl-4 space-y-0.5">
                    {quota.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </Alert>
              ) : (
                <div className="flex items-center gap-2 text-xs text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  All Cloudflare Free-tier quotas are operating within safe
                  thresholds.
                </div>
              )}
            </>
          ) : null}
        </CardContent>
      </Card>

      {/* ================================================================== */}
      {/* MODERATION TABS                                                    */}
      {/* ================================================================== */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="reports">
            Abuse Reports
            {reportsData && reportsData.countsByStatus.open > 0 ? (
              <Badge variant="danger" className="ml-1.5 px-1.5 py-0 text-[10px]">
                {reportsData.countsByStatus.open}
              </Badge>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="quizzes">Quizzes Moderation</TabsTrigger>
          <TabsTrigger value="users">Users &amp; Roles</TabsTrigger>
        </TabsList>

        {/* ABUSE REPORTS TAB */}
        <TabsContent value="reports" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>Abuse Report Queue</CardTitle>
                  <CardDescription>
                    Review reports submitted by participants or guests and apply
                    content moderation actions.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter report status"
                    value={reportStatusFilter}
                    onChange={(e) => {
                      setReportStatusFilter(e.target.value);
                      setReportPage(1);
                    }}
                    className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
                  >
                    <option value="all">All statuses</option>
                    <option value="open">Open</option>
                    <option value="investigating">Investigating</option>
                    <option value="resolved">Resolved</option>
                    <option value="dismissed">Dismissed</option>
                  </select>
                  <select
                    aria-label="Filter report target type"
                    value={reportTypeFilter}
                    onChange={(e) => {
                      setReportTypeFilter(e.target.value);
                      setReportPage(1);
                    }}
                    className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
                  >
                    <option value="all">All targets</option>
                    <option value="quiz">Quizzes</option>
                    <option value="question_bank">Question Banks</option>
                    <option value="user">Users</option>
                  </select>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {reportsData ? (
                <div className="flex flex-wrap gap-2 text-xs">
                  <Badge variant="danger">
                    Open: {reportsData.countsByStatus.open}
                  </Badge>
                  <Badge variant="warning">
                    Investigating: {reportsData.countsByStatus.investigating}
                  </Badge>
                  <Badge variant="success">
                    Resolved: {reportsData.countsByStatus.resolved}
                  </Badge>
                  <Badge variant="outline">
                    Dismissed: {reportsData.countsByStatus.dismissed}
                  </Badge>
                </div>
              ) : null}

              {reportsLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-20 w-full" />
                  <Skeleton className="h-20 w-full" />
                </div>
              ) : !reportsData || reportsData.reports.length === 0 ? (
                <p className="text-sm text-slate-500 py-4">
                  No abuse reports match the current filters.
                </p>
              ) : (
                <div className="space-y-3">
                  {reportsData.reports.map((rep) => (
                    <div
                      key={rep.id}
                      className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={reportStatusVariant(rep.status)} className="capitalize">
                              {rep.status}
                            </Badge>
                            <Badge variant="outline" className="capitalize">
                              {rep.targetType.replace('_', ' ')}
                            </Badge>
                            <span className="text-sm font-semibold text-slate-900">
                              {rep.targetTitle ?? rep.targetId}
                            </span>
                          </div>
                          <p className="text-sm text-slate-800 font-medium">
                            {rep.reason}
                          </p>
                          {rep.details ? (
                            <p className="text-xs text-slate-600">{rep.details}</p>
                          ) : null}
                        </div>

                        <div className="text-right text-xs text-slate-500">
                          <p>
                            Reporter:{' '}
                            {rep.reporterName
                              ? `${rep.reporterName} (${rep.reporterEmail})`
                              : 'Guest participant'}
                          </p>
                          <p>{formatDate(rep.createdAt)}</p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <span className="text-[11px] font-mono text-slate-500">
                          {rep.id} · Target: {rep.targetId}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {rep.status !== 'investigating' ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyReportId === rep.id}
                              onClick={() =>
                                void handleUpdateReport(rep.id, 'investigating')
                              }
                            >
                              Investigate
                            </Button>
                          ) : null}
                          {rep.status !== 'resolved' ? (
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={busyReportId === rep.id}
                              onClick={() =>
                                void handleUpdateReport(rep.id, 'resolved')
                              }
                            >
                              Resolve
                            </Button>
                          ) : null}
                          {rep.targetType === 'quiz' && rep.status !== 'resolved' ? (
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={busyReportId === rep.id}
                              onClick={() =>
                                void handleUpdateReport(
                                  rep.id,
                                  'resolved',
                                  'archive_quiz'
                                )
                              }
                            >
                              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                              Resolve &amp; Archive Quiz
                            </Button>
                          ) : null}
                          {rep.targetType === 'question_bank' &&
                          rep.status !== 'resolved' ? (
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={busyReportId === rep.id}
                              onClick={() =>
                                void handleUpdateReport(
                                  rep.id,
                                  'resolved',
                                  'make_bank_private'
                                )
                              }
                            >
                              Resolve &amp; Make Bank Private
                            </Button>
                          ) : null}
                          {rep.status !== 'dismissed' ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busyReportId === rep.id}
                              onClick={() =>
                                void handleUpdateReport(rep.id, 'dismissed')
                              }
                            >
                              Dismiss
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  ))}

                  <div className="flex items-center justify-between text-xs text-slate-600 pt-2">
                    <span>
                      Page {reportsData.pagination.page} of{' '}
                      {reportsData.pagination.totalPages} (
                      {reportsData.pagination.total} total)
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={reportsData.pagination.page <= 1}
                        onClick={() => setReportPage((p) => Math.max(1, p - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          reportsData.pagination.page >=
                          reportsData.pagination.totalPages
                        }
                        onClick={() => setReportPage((p) => p + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* QUIZZES MODERATION TAB */}
        <TabsContent value="quizzes" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>Platform Quizzes</CardTitle>
                  <CardDescription>
                    Inspect quiz status across creators, review flagged quizzes,
                    or close/archive problematic assessments.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search
                      className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5"
                      aria-hidden="true"
                    />
                    <Input
                      aria-label="Search quizzes"
                      value={quizQuery}
                      onChange={(e) => {
                        setQuizQuery(e.target.value);
                        setQuizPage(1);
                      }}
                      placeholder="Title, join code, creator..."
                      className="pl-8 h-8 w-52 text-xs"
                    />
                  </div>
                  <select
                    aria-label="Filter quiz status"
                    value={quizStatusFilter}
                    onChange={(e) => {
                      setQuizStatusFilter(e.target.value);
                      setQuizPage(1);
                    }}
                    className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
                  >
                    <option value="all">All statuses</option>
                    <option value="draft">Draft</option>
                    <option value="published">Published</option>
                    <option value="active">Active</option>
                    <option value="closed">Closed</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {quizzesLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : !quizzesData || quizzesData.quizzes.length === 0 ? (
                <p className="text-sm text-slate-500 py-4">
                  No quizzes found matching your filters.
                </p>
              ) : (
                <div className="space-y-4">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                          <th className="py-2 pr-3">Quiz</th>
                          <th className="py-2 pr-3">Creator</th>
                          <th className="py-2 pr-3">Mode</th>
                          <th className="py-2 pr-3 text-right">Attempts</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2 text-right">Moderation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {quizzesData.quizzes.map((q) => (
                          <tr key={q.id}>
                            <td className="py-2.5 pr-3">
                              <div className="flex items-center gap-2">
                                <span className="font-medium text-slate-900">
                                  {q.title}
                                </span>
                                {q.openReportCount > 0 ? (
                                  <Badge variant="danger" className="text-[10px]">
                                    {q.openReportCount} report
                                    {q.openReportCount === 1 ? '' : 's'}
                                  </Badge>
                                ) : null}
                              </div>
                              <p className="text-xs font-mono text-slate-500">
                                {q.joinCode} · {q.id}
                              </p>
                            </td>
                            <td className="py-2.5 pr-3">
                              <p className="text-slate-800">{q.creatorName}</p>
                              <p className="text-xs text-slate-500">
                                {q.creatorEmail}
                              </p>
                            </td>
                            <td className="py-2.5 pr-3">
                              <Badge variant="outline" className="capitalize">
                                {q.mode}
                              </Badge>
                            </td>
                            <td className="py-2.5 pr-3 text-right tabular-nums text-slate-700">
                              {q.attemptCount}
                            </td>
                            <td className="py-2.5 pr-3">
                              <Badge
                                variant={quizStatusVariant(q.status)}
                                className="capitalize"
                              >
                                {q.status}
                              </Badge>
                            </td>
                            <td className="py-2.5 text-right">
                              <div className="inline-flex items-center gap-2">
                                <Link
                                  to={`/analytics?quizId=${encodeURIComponent(q.id)}`}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:underline"
                                >
                                  <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                                  Analytics
                                </Link>
                                <select
                                  aria-label={`Change status for ${q.title}`}
                                  disabled={busyQuizId === q.id}
                                  value={q.status}
                                  onChange={(e) =>
                                    void handleQuizStatusChange(
                                      q.id,
                                      e.target.value as QuizStatus
                                    )
                                  }
                                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-800"
                                >
                                  <option value="draft">draft</option>
                                  <option value="published">published</option>
                                  <option value="active">active</option>
                                  <option value="closed">closed</option>
                                  <option value="archived">archived</option>
                                </select>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>
                      Page {quizzesData.pagination.page} of{' '}
                      {quizzesData.pagination.totalPages} (
                      {quizzesData.pagination.total} total)
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={quizzesData.pagination.page <= 1}
                        onClick={() => setQuizPage((p) => Math.max(1, p - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          quizzesData.pagination.page >=
                          quizzesData.pagination.totalPages
                        }
                        onClick={() => setQuizPage((p) => p + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* USERS & ROLES TAB */}
        <TabsContent value="users" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>User Directory &amp; Role Management</CardTitle>
                  <CardDescription>
                    Promote instructors or manage RBAC roles across workspace
                    accounts.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search
                      className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5"
                      aria-hidden="true"
                    />
                    <Input
                      aria-label="Search users"
                      value={userQuery}
                      onChange={(e) => {
                        setUserQuery(e.target.value);
                        setUserPage(1);
                      }}
                      placeholder="Name or email..."
                      className="pl-8 h-8 w-52 text-xs"
                    />
                  </div>
                  <select
                    aria-label="Filter user role"
                    value={userRoleFilter}
                    onChange={(e) => {
                      setUserRoleFilter(e.target.value);
                      setUserPage(1);
                    }}
                    className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
                  >
                    <option value="all">All roles</option>
                    <option value="creator">Creator</option>
                    <option value="participant">Participant</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {usersLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : !usersData || usersData.users.length === 0 ? (
                <p className="text-sm text-slate-500 py-4">
                  No users found matching your query.
                </p>
              ) : (
                <div className="space-y-4">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                          <th className="py-2 pr-3">User</th>
                          <th className="py-2 pr-3">Role</th>
                          <th className="py-2 pr-3 text-right">Quizzes</th>
                          <th className="py-2 pr-3 text-right">Banks</th>
                          <th className="py-2 pr-3 text-right">Attempts</th>
                          <th className="py-2 pr-3 text-right">Created</th>
                          <th className="py-2 text-right">Update Role</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {usersData.users.map((u) => {
                          const isSelf = u.id === actor?.userId;
                          return (
                            <tr key={u.id}>
                              <td className="py-2.5 pr-3">
                                <p className="font-medium text-slate-900">
                                  {u.name}{' '}
                                  {isSelf ? (
                                    <span className="text-xs text-indigo-600">
                                      (You)
                                    </span>
                                  ) : null}
                                </p>
                                <p className="text-xs text-slate-500">{u.email}</p>
                              </td>
                              <td className="py-2.5 pr-3">
                                <Badge
                                  variant={
                                    u.role === 'admin'
                                      ? 'navy'
                                      : u.role === 'creator'
                                        ? 'indigo'
                                        : 'outline'
                                  }
                                  className="capitalize"
                                >
                                  {u.role}
                                </Badge>
                              </td>
                              <td className="py-2.5 pr-3 text-right tabular-nums text-slate-700">
                                {u.quizCount}
                              </td>
                              <td className="py-2.5 pr-3 text-right tabular-nums text-slate-700">
                                {u.bankCount}
                              </td>
                              <td className="py-2.5 pr-3 text-right tabular-nums text-slate-700">
                                {u.attemptCount}
                              </td>
                              <td className="py-2.5 pr-3 text-right text-xs text-slate-500">
                                {formatDate(u.createdAt)}
                              </td>
                              <td className="py-2.5 text-right">
                                <select
                                  aria-label={`Role for ${u.email}`}
                                  disabled={busyUserId === u.id || isSelf}
                                  value={u.role}
                                  onChange={(e) =>
                                    void handleUserRoleChange(
                                      u.id,
                                      e.target.value as UserRole
                                    )
                                  }
                                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-800 disabled:opacity-60"
                                >
                                  <option value="participant">participant</option>
                                  <option value="creator">creator</option>
                                  <option value="admin">admin</option>
                                </select>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>
                      Page {usersData.pagination.page} of{' '}
                      {usersData.pagination.totalPages} ({usersData.pagination.total}{' '}
                      total)
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={usersData.pagination.page <= 1}
                        onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          usersData.pagination.page >=
                          usersData.pagination.totalPages
                        }
                        onClick={() => setUserPage((p) => p + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default AdminPage;
