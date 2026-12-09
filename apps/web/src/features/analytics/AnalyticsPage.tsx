import * as React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Flame,
  Lock,
  Printer,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import { ApiError } from '../../lib/api.js';
import { useAuth } from '../auth/AuthContext.js';
import { MathText } from '../../components/MathText.js';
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
import { adminApi } from '../admin/api.js';
import { ReportAbuseButton } from '../admin/ReportAbuseModal.js';
import {
  analyticsApi,
  type AnalyticsOverviewResponse,
  type PaginatedAttemptsResponse,
  type QuizAnalyticsResponse,
  type StudentAnalyticsResponse,
} from './api.js';
import { exportQuizToExcel, triggerJsonDownload } from './exporters.js';

const PRINT_STYLES = `
@media print {
  aside, header, .no-print {
    display: none !important;
  }
  body, html {
    background: #ffffff !important;
    color: #0f172a !important;
  }
  main {
    max-width: 100% !important;
    padding: 0 !important;
    margin: 0 !important;
  }
  .print-only {
    display: block !important;
  }
  .print-break-avoid {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .print-flat {
    box-shadow: none !important;
    border-color: #cbd5e1 !important;
  }
}
`;

function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}h ${remMins}m`;
  }
  return mins > 0 ? `${mins}m ${String(secs).padStart(2, '0')}s` : `${secs}s`;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function accuracyBarColor(rate: number): string {
  if (rate >= 0.75) return 'bg-emerald-600';
  if (rate >= 0.5) return 'bg-indigo-600';
  return 'bg-rose-600';
}

function attemptStatusVariant(status: string) {
  switch (status) {
    case 'submitted':
      return 'success' as const;
    case 'regraded':
      return 'indigo' as const;
    case 'timed_out':
      return 'warning' as const;
    default:
      return 'outline' as const;
  }
}

interface QuizOption {
  id: string;
  title: string;
  joinCode: string;
  mode: string;
  status: string;
}

export function AnalyticsPage(): React.ReactElement {
  const { actor, loading: authLoading } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const canViewCreator = actor?.role === 'creator' || actor?.role === 'admin';
  const initialTab =
    searchParams.get('tab') === 'student' || !canViewCreator
      ? 'student'
      : 'creator';
  const [activeTab, setActiveTab] = React.useState<string>(initialTab);

  React.useEffect(() => {
    const urlTab = searchParams.get('tab');
    if (urlTab === 'student') {
      setActiveTab('student');
    } else if (urlTab === 'creator' && canViewCreator) {
      setActiveTab('creator');
    } else if (!canViewCreator) {
      setActiveTab('student');
    }
  }, [canViewCreator, searchParams]);

  // Creator overview & quiz list
  const [overview, setOverview] = React.useState<AnalyticsOverviewResponse | null>(null);
  const [quizOptions, setQuizOptions] = React.useState<QuizOption[]>([]);
  const [selectedQuizId, setSelectedQuizId] = React.useState<string>(
    searchParams.get('quizId') ?? ''
  );
  const [manualQuizId, setManualQuizId] = React.useState<string>('');

  const [quizAnalytics, setQuizAnalytics] = React.useState<QuizAnalyticsResponse | null>(null);
  const [quizLoading, setQuizLoading] = React.useState(false);
  const [quizError, setQuizError] = React.useState<string | null>(null);

  // Paginated attempts state
  const [attemptsData, setAttemptsData] = React.useState<PaginatedAttemptsResponse | null>(null);
  const [attemptsLoading, setAttemptsLoading] = React.useState(false);
  const [attemptPage, setAttemptPage] = React.useState(1);
  const [attemptStatusFilter, setAttemptStatusFilter] = React.useState('all');
  const [attemptSearch, setAttemptSearch] = React.useState('');
  const [attemptSort, setAttemptSort] = React.useState('startedAt');
  const [attemptOrder, setAttemptOrder] = React.useState<'asc' | 'desc'>('desc');

  // Export feedback state
  const [exportBusy, setExportBusy] = React.useState<'xlsx' | 'csv' | 'json' | null>(null);
  const [exportError, setExportError] = React.useState<string | null>(null);

  // Student analytics state
  const [studentData, setStudentData] = React.useState<StudentAnalyticsResponse | null>(null);
  const [studentLoading, setStudentLoading] = React.useState(false);
  const [studentError, setStudentError] = React.useState<string | null>(null);

  // Load overview & quiz options for creators/admins
  React.useEffect(() => {
    if (authLoading || !actor || actor.isGuest || !canViewCreator) return;
    let cancelled = false;

    async function loadCreatorContext() {
      try {
        const ov = await analyticsApi.getOverview();
        if (cancelled) return;
        setOverview(ov);

        const merged = new Map<string, QuizOption>();
        for (const q of ov.recentQuizzes) {
          merged.set(q.id, {
            id: q.id,
            title: q.title,
            joinCode: q.joinCode,
            mode: q.mode,
            status: q.status,
          });
        }

        if (actor?.role === 'admin') {
          try {
            const adminQuizzes = await adminApi.listQuizzes({ pageSize: 50 });
            if (!cancelled) {
              for (const q of adminQuizzes.quizzes) {
                if (!merged.has(q.id)) {
                  merged.set(q.id, {
                    id: q.id,
                    title: q.title,
                    joinCode: q.joinCode,
                    mode: q.mode,
                    status: q.status,
                  });
                }
              }
            }
          } catch {
            // Non-fatal fallback
          }
        }

        const options = Array.from(merged.values());
        setQuizOptions(options);

        const urlQuizId = searchParams.get('quizId');
        if (urlQuizId) {
          setSelectedQuizId(urlQuizId);
        } else if (!selectedQuizId && options[0]) {
          setSelectedQuizId(options[0].id);
        }
      } catch (err) {
        if (!cancelled) {
          setQuizError(
            err instanceof ApiError ? err.message : 'Unable to load creator overview.'
          );
        }
      }
    }

    void loadCreatorContext();
    return () => {
      cancelled = true;
    };
  }, [actor, authLoading, canViewCreator]);

  // Load selected quiz analytics
  React.useEffect(() => {
    if (authLoading || !actor || actor.isGuest || !canViewCreator || !selectedQuizId) {
      return;
    }
    let cancelled = false;
    setQuizLoading(true);
    setQuizError(null);

    analyticsApi
      .getQuizAnalytics(selectedQuizId)
      .then((res) => {
        if (!cancelled) {
          setQuizAnalytics(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setQuizAnalytics(null);
          setQuizError(
            err instanceof ApiError
              ? err.message
              : 'Could not load quiz analytics.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setQuizLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [actor, authLoading, canViewCreator, selectedQuizId]);

  // Load paginated attempts for selected quiz
  React.useEffect(() => {
    if (authLoading || !actor || actor.isGuest || !canViewCreator || !selectedQuizId) {
      return;
    }
    let cancelled = false;
    setAttemptsLoading(true);

    analyticsApi
      .getQuizAttempts(selectedQuizId, {
        page: attemptPage,
        pageSize: 10,
        status: attemptStatusFilter,
        q: attemptSearch,
        sort: attemptSort,
        order: attemptOrder,
      })
      .then((res) => {
        if (!cancelled) setAttemptsData(res);
      })
      .catch(() => {
        if (!cancelled) setAttemptsData(null);
      })
      .finally(() => {
        if (!cancelled) setAttemptsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    actor,
    authLoading,
    canViewCreator,
    selectedQuizId,
    attemptPage,
    attemptStatusFilter,
    attemptSearch,
    attemptSort,
    attemptOrder,
  ]);

  // Load student analytics & badges
  React.useEffect(() => {
    if (authLoading || !actor || actor.isGuest) return;
    let cancelled = false;
    setStudentLoading(true);
    setStudentError(null);

    analyticsApi
      .getMe()
      .then((res) => {
        if (!cancelled) setStudentData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setStudentError(
            err instanceof ApiError
              ? err.message
              : 'Unable to load personal analytics.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setStudentLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [actor, authLoading]);

  function handleSelectQuiz(quizId: string) {
    setSelectedQuizId(quizId);
    setAttemptPage(1);
    const next = new URLSearchParams(searchParams);
    if (quizId) {
      next.set('quizId', quizId);
    } else {
      next.delete('quizId');
    }
    setSearchParams(next, { replace: true });
  }

  function handleTabChange(nextTab: string) {
    setActiveTab(nextTab);
    const next = new URLSearchParams(searchParams);
    next.set('tab', nextTab);
    setSearchParams(next, { replace: true });
  }

  async function handleExportExcel() {
    if (!selectedQuizId) return;
    setExportError(null);
    setExportBusy('xlsx');
    try {
      const payload = await analyticsApi.getQuizExportJson(selectedQuizId);
      await exportQuizToExcel(payload);
    } catch (err) {
      setExportError(
        err instanceof ApiError ? err.message : 'Excel export failed.'
      );
    } finally {
      setExportBusy(null);
    }
  }

  async function handleExportCsv() {
    if (!selectedQuizId || !quizAnalytics) return;
    setExportError(null);
    setExportBusy('csv');
    try {
      const slug = quizAnalytics.quiz.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      await analyticsApi.downloadQuizCsv(selectedQuizId, slug);
    } catch (err) {
      setExportError(
        err instanceof ApiError ? err.message : 'CSV export failed.'
      );
    } finally {
      setExportBusy(null);
    }
  }

  async function handleExportJson() {
    if (!selectedQuizId) return;
    setExportError(null);
    setExportBusy('json');
    try {
      const payload = await analyticsApi.getQuizExportJson(selectedQuizId);
      triggerJsonDownload(payload);
    } catch (err) {
      setExportError(
        err instanceof ApiError ? err.message : 'JSON export failed.'
      );
    } finally {
      setExportBusy(null);
    }
  }

  function handlePrintPdf() {
    window.print();
  }

  if (authLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  if (!actor || actor.isGuest) {
    return (
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Analytics &amp; Exports
          </h1>
          <p className="text-sm text-slate-600">
            Track assessment performance, pooled question accuracy, personal
            bests, and export reports.
          </p>
        </div>

        <Alert variant="info" title="Sign in required for analytics history">
          {actor?.isGuest
            ? 'Guest tokens are scoped to your live/practice quiz session only. Sign in with an account to track long-term analytics and badges.'
            : 'Sign in as a creator, instructor, or student to access quiz analytics, topic breakdowns, and PDF/Excel/CSV exports.'}
        </Alert>

        <div className="flex flex-wrap gap-3">
          <Link to="/login">
            <Button variant="primary">Sign In</Button>
          </Link>
          <Link to="/join">
            <Button variant="outline">Join with Code</Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <style>{PRINT_STYLES}</style>

      {/* Print-only title header */}
      {quizAnalytics && activeTab === 'creator' ? (
        <div className="hidden print-only border-b border-slate-300 pb-4 mb-4">
          <div className="flex items-baseline justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-indigo-700">
                QuizPilot Assessment Report
              </p>
              <h1 className="text-2xl font-bold text-slate-900">
                {quizAnalytics.quiz.title}
              </h1>
            </div>
            <div className="text-right text-xs text-slate-600">
              <p>Code: {quizAnalytics.quiz.joinCode}</p>
              <p>Generated: {new Date().toLocaleString()}</p>
            </div>
          </div>
        </div>
      ) : null}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Analytics &amp; Exports
          </h1>
          <p className="text-sm text-slate-600">
            Pool-accurate question telemetry, student mastery trends, badges, and
            client-side Excel/PDF/CSV exports.
          </p>
        </div>
        <ReportAbuseButton buttonLabel="Report Quiz / Bank" />
      </div>

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList className="no-print">
          {canViewCreator ? (
            <TabsTrigger value="creator">Creator Quiz Analytics</TabsTrigger>
          ) : null}
          <TabsTrigger value="student">Student Analytics &amp; Badges</TabsTrigger>
        </TabsList>

        {/* ================================================================ */}
        {/* CREATOR ANALYTICS TAB                                            */}
        {/* ================================================================ */}
        {canViewCreator ? (
          <TabsContent value="creator" className="space-y-6">
            {/* Creator Summary Strip */}
            {overview ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 no-print">
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-medium text-slate-500">
                      Authored Quizzes
                    </p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
                      {overview.metrics.totalQuizzes}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {overview.metrics.activeQuizzes} published or active
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-medium text-slate-500">
                      Question Banks
                    </p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
                      {overview.metrics.totalBanks}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {overview.metrics.totalQuestions} active questions
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-medium text-slate-500">
                      Attempts Received
                    </p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
                      {overview.metrics.completedAttemptsReceived}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {overview.metrics.totalAttemptsReceived} total started
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-medium text-slate-500">
                      Cohort Average
                    </p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-indigo-700">
                      {overview.metrics.averageScorePct}%
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Across completed quizzes
                    </p>
                  </CardContent>
                </Card>
              </div>
            ) : null}

            {/* Quiz Selector & Export Toolbar */}
            <Card className="no-print">
              <CardContent className="pt-5 pb-5 flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-[240px] flex-1 max-w-md">
                  <label
                    htmlFor="analytics-quiz-select"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Select Quiz to Inspect
                  </label>
                  {quizOptions.length > 0 ? (
                    <select
                      id="analytics-quiz-select"
                      value={selectedQuizId}
                      onChange={(e) => handleSelectQuiz(e.target.value)}
                      className="w-full h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-indigo-600"
                    >
                      {quizOptions.map((q) => (
                        <option key={q.id} value={q.id}>
                          {q.title} ({q.joinCode} · {q.mode} · {q.status})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (manualQuizId.trim()) {
                          handleSelectQuiz(manualQuizId.trim());
                        }
                      }}
                      className="flex items-center gap-2"
                    >
                      <Input
                        id="analytics-quiz-select"
                        value={manualQuizId}
                        onChange={(e) => setManualQuizId(e.target.value)}
                        placeholder="Enter Quiz ID (e.g. qz_...)"
                      />
                      <Button type="submit" size="sm" variant="outline">
                        Load
                      </Button>
                    </form>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!quizAnalytics || exportBusy !== null}
                    isLoading={exportBusy === 'xlsx'}
                    onClick={() => void handleExportExcel()}
                  >
                    <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                    Export Excel (.xlsx)
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!quizAnalytics}
                    onClick={handlePrintPdf}
                  >
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    Print / Save PDF
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!quizAnalytics || exportBusy !== null}
                    isLoading={exportBusy === 'csv'}
                    onClick={() => void handleExportCsv()}
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    CSV
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!quizAnalytics || exportBusy !== null}
                    isLoading={exportBusy === 'json'}
                    onClick={() => void handleExportJson()}
                  >
                    <FileText className="h-4 w-4" aria-hidden="true" />
                    JSON
                  </Button>
                </div>
              </CardContent>
            </Card>

            {exportError ? (
              <Alert variant="error" title="Export error" className="no-print">
                {exportError}
              </Alert>
            ) : null}

            {quizError ? (
              <Alert variant="error" title="Could not load quiz analytics">
                {quizError}
              </Alert>
            ) : null}

            {!selectedQuizId && !quizLoading ? (
              <Card>
                <CardContent className="py-10 text-center space-y-3">
                  <BarChart3
                    className="h-10 w-10 text-slate-400 mx-auto"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-slate-900">
                      No quizzes available yet
                    </p>
                    <p className="text-sm text-slate-600">
                      Publish a quiz in the Quiz Builder to see participant scores,
                      pooled question accuracy, and downloadable reports.
                    </p>
                  </div>
                  <Link to="/quizzes">
                    <Button variant="primary" size="sm">
                      Go to Quiz Builder
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            ) : null}

            {quizLoading ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <Skeleton className="h-24 rounded-xl" />
                  <Skeleton className="h-24 rounded-xl" />
                  <Skeleton className="h-24 rounded-xl" />
                  <Skeleton className="h-24 rounded-xl" />
                </div>
                <Skeleton className="h-64 w-full rounded-xl" />
              </div>
            ) : null}

            {quizAnalytics && !quizLoading ? (
              <div className="space-y-6">
                {/* Quiz Meta & KPI Cards */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 print-break-avoid">
                  <Card className="print-flat">
                    <CardContent className="pt-4 pb-4">
                      <p className="text-xs font-medium text-slate-500">
                        Completed Attempts
                      </p>
                      <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
                        {quizAnalytics.completedAttempts}
                        <span className="text-sm font-normal text-slate-500">
                          {' '}
                          / {quizAnalytics.totalAttempts}
                        </span>
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Code {quizAnalytics.quiz.joinCode} · {quizAnalytics.quiz.mode}
                      </p>
                    </CardContent>
                  </Card>

                  <Card className="print-flat">
                    <CardContent className="pt-4 pb-4">
                      <p className="text-xs font-medium text-slate-500">
                        Average Score
                      </p>
                      <p className="mt-1 text-2xl font-bold tabular-nums text-indigo-700">
                        {quizAnalytics.averageScore}
                        <span className="text-sm font-normal text-slate-500">
                          {' '}
                          / {quizAnalytics.maxPossibleScore}
                        </span>
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {quizAnalytics.maxPossibleScore > 0
                          ? `${Math.round((quizAnalytics.averageScore / quizAnalytics.maxPossibleScore) * 100)}% mean accuracy`
                          : 'No scored items'}
                      </p>
                    </CardContent>
                  </Card>

                  <Card className="print-flat">
                    <CardContent className="pt-4 pb-4">
                      <p className="text-xs font-medium text-slate-500">
                        Median · Min / Max
                      </p>
                      <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
                        {quizAnalytics.medianScore}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        Min {quizAnalytics.minScore} · Max {quizAnalytics.maxScore}
                      </p>
                    </CardContent>
                  </Card>

                  <Card className="print-flat">
                    <CardContent className="pt-4 pb-4">
                      <p className="text-xs font-medium text-slate-500">
                        Avg Completion Time
                      </p>
                      <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
                        {formatDuration(quizAnalytics.averageDurationMs)}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {quizAnalytics.difficultQuestions.length} difficult item
                        {quizAnalytics.difficultQuestions.length === 1 ? '' : 's'}
                      </p>
                    </CardContent>
                  </Card>
                </div>

                {/* Grounded D1 Insights */}
                <Alert
                  variant={
                    quizAnalytics.difficultQuestions.length > 0 ? 'warning' : 'info'
                  }
                  title={quizAnalytics.insights.headline}
                  className="print-break-avoid"
                >
                  <ul className="list-disc pl-4 space-y-0.5 mt-1">
                    {quizAnalytics.insights.highlights.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                    {quizAnalytics.insights.focusAreas.map((item) => (
                      <li key={item} className="font-medium">
                        {item}
                      </li>
                    ))}
                  </ul>
                </Alert>

                {/* Distribution & Topic Breakdown */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 print-break-avoid">
                  <Card className="print-flat">
                    <CardHeader>
                      <CardTitle>Score Distribution</CardTitle>
                      <CardDescription>
                        Completed attempts grouped by percentage score band.
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {quizAnalytics.scoreDistribution.map((bucket) => (
                        <div key={bucket.label} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-700">
                              {bucket.label}
                            </span>
                            <span className="tabular-nums text-slate-600">
                              {bucket.count} ({bucket.percentage}%)
                            </span>
                          </div>
                          <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                              style={{
                                width: `${Math.max(bucket.count > 0 ? 4 : 0, bucket.percentage)}%`,
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </CardContent>
                  </Card>

                  <Card className="print-flat">
                    <CardHeader>
                      <CardTitle>Topic Breakdown</CardTitle>
                      <CardDescription>
                        Accuracy aggregated across served question snapshots.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      {quizAnalytics.topicBreakdown.length === 0 ? (
                        <p className="text-sm text-slate-500">
                          Topic stats will appear once participants complete
                          attempts.
                        </p>
                      ) : (
                        <div className="space-y-3">
                          {quizAnalytics.topicBreakdown.map((t) => {
                            const pct = Math.round(t.accuracyRate * 100);
                            return (
                              <div
                                key={`${t.subject ?? 'General'}-${t.topic ?? 'Uncategorized'}`}
                                className="space-y-1"
                              >
                                <div className="flex items-center justify-between text-xs">
                                  <span className="font-medium text-slate-800">
                                    {t.topic ?? 'Uncategorized'}
                                    {t.subject ? (
                                      <span className="text-slate-500 font-normal">
                                        {' '}
                                        · {t.subject}
                                      </span>
                                    ) : null}
                                  </span>
                                  <span className="tabular-nums text-slate-600">
                                    {t.correct}/{t.attempted} ({pct}%)
                                  </span>
                                </div>
                                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${accuracyBarColor(t.accuracyRate)}`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>

                {/* Difficult Questions Highlight */}
                {quizAnalytics.difficultQuestions.length > 0 ? (
                  <Card className="border-amber-200 bg-amber-50/30 print-break-avoid print-flat">
                    <CardHeader>
                      <div className="flex items-center gap-2">
                        <AlertTriangle
                          className="h-4 w-4 text-amber-600"
                          aria-hidden="true"
                        />
                        <CardTitle>Difficult Questions (&lt; 50% Accuracy)</CardTitle>
                      </div>
                      <CardDescription>
                        Flagged based on accuracy across served instances (
                        <code className="text-xs">correct / servedCount</code>).
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-2.5">
                      {quizAnalytics.difficultQuestions.map((q) => (
                        <div
                          key={q.questionVersionId}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-white px-3.5 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-slate-900">
                              <MathText content={q.stemPreview} inline />
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {q.topic ?? q.subject ?? 'General'} · {q.difficulty} ·{' '}
                              {q.correctCount}/{q.servedCount} correct (
                              {q.answeredCount} answered)
                            </p>
                          </div>
                          <Badge variant="danger" className="tabular-nums">
                            {Math.round(q.accuracyRate * 100)}% accuracy
                          </Badge>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                ) : null}

                {/* Question-wise Accuracy Table */}
                <Card className="print-break-avoid print-flat">
                  <CardHeader>
                    <CardTitle>Question-wise Accuracy</CardTitle>
                    <CardDescription>
                      Pooled quizzes compute accuracy using each question&apos;s{' '}
                      <code className="text-xs">servedCount</code> from{' '}
                      <code className="text-xs">assigned_questions_json</code> as
                      the denominator.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {quizAnalytics.questionStats.length === 0 ? (
                      <p className="text-sm text-slate-500">
                        No question snapshots found on this quiz.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-sm">
                          <thead>
                            <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                              <th className="py-2.5 pr-3">#</th>
                              <th className="py-2.5 pr-4">Question Stem</th>
                              <th className="py-2.5 pr-3">Topic</th>
                              <th className="py-2.5 pr-3 text-right">Served</th>
                              <th className="py-2.5 pr-3 text-right">Answered</th>
                              <th className="py-2.5 pr-3 text-right">Correct</th>
                              <th className="py-2.5 pr-3 w-40">Accuracy</th>
                              <th className="py-2.5 text-right">Avg Time</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {quizAnalytics.questionStats.map((q, idx) => {
                              const pct = Math.round(q.accuracyRate * 100);
                              return (
                                <tr key={q.questionVersionId} className="align-top">
                                  <td className="py-2.5 pr-3 text-xs text-slate-500 tabular-nums">
                                    {idx + 1}
                                  </td>
                                  <td className="py-2.5 pr-4 max-w-sm">
                                    <div className="text-slate-900">
                                      <MathText content={q.stemPreview} inline />
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                      <Badge variant="outline" className="text-[10px]">
                                        {q.type}
                                      </Badge>
                                      {q.poolGroup ? (
                                        <Badge variant="indigo" className="text-[10px]">
                                          Pool: {q.poolGroup}
                                        </Badge>
                                      ) : null}
                                      {q.isDifficult ? (
                                        <Badge variant="danger" className="text-[10px]">
                                          Difficult
                                        </Badge>
                                      ) : null}
                                    </div>
                                  </td>
                                  <td className="py-2.5 pr-3 text-xs text-slate-600">
                                    {q.topic ?? q.subject ?? 'General'}
                                  </td>
                                  <td className="py-2.5 pr-3 text-right tabular-nums text-slate-700 font-medium">
                                    {q.servedCount}
                                  </td>
                                  <td className="py-2.5 pr-3 text-right tabular-nums text-slate-600">
                                    {q.answeredCount}
                                  </td>
                                  <td className="py-2.5 pr-3 text-right tabular-nums text-slate-700">
                                    {q.correctCount}
                                  </td>
                                  <td className="py-2.5 pr-3">
                                    {q.servedCount === 0 ? (
                                      <span className="text-xs text-slate-400">
                                        Not served
                                      </span>
                                    ) : (
                                      <div className="flex items-center gap-2">
                                        <div className="h-2 flex-1 rounded-full bg-slate-100 overflow-hidden">
                                          <div
                                            className={`h-full rounded-full ${accuracyBarColor(q.accuracyRate)}`}
                                            style={{ width: `${pct}%` }}
                                          />
                                        </div>
                                        <span className="text-xs font-medium tabular-nums w-9 text-right">
                                          {pct}%
                                        </span>
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-2.5 text-right text-xs text-slate-600 tabular-nums">
                                    {formatDuration(q.avgTimeMs)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Paginated Participant Attempts Table */}
                <Card className="print-flat">
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <CardTitle>Participant Attempts</CardTitle>
                        <CardDescription>
                          Search, filter, and inspect individual submission results
                          and activity warnings.
                        </CardDescription>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 no-print">
                        <div className="relative">
                          <Search
                            className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5"
                            aria-hidden="true"
                          />
                          <Input
                            aria-label="Search participant"
                            value={attemptSearch}
                            onChange={(e) => {
                              setAttemptSearch(e.target.value);
                              setAttemptPage(1);
                            }}
                            placeholder="Search name or email..."
                            className="pl-8 h-8 w-48 text-xs"
                          />
                        </div>
                        <select
                          aria-label="Filter attempt status"
                          value={attemptStatusFilter}
                          onChange={(e) => {
                            setAttemptStatusFilter(e.target.value);
                            setAttemptPage(1);
                          }}
                          className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
                        >
                          <option value="all">All statuses</option>
                          <option value="submitted">Submitted</option>
                          <option value="timed_out">Timed Out</option>
                          <option value="regraded">Regraded</option>
                          <option value="in_progress">In Progress</option>
                        </select>
                        <select
                          aria-label="Sort attempts"
                          value={`${attemptSort}:${attemptOrder}`}
                          onChange={(e) => {
                            const [field, ord] = e.target.value.split(':');
                            setAttemptSort(field ?? 'startedAt');
                            setAttemptOrder(ord === 'asc' ? 'asc' : 'desc');
                            setAttemptPage(1);
                          }}
                          className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
                        >
                          <option value="startedAt:desc">Newest first</option>
                          <option value="score:desc">Highest score</option>
                          <option value="score:asc">Lowest score</option>
                          <option value="displayName:asc">Name A–Z</option>
                        </select>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {attemptsLoading ? (
                      <div className="space-y-2">
                        <Skeleton className="h-10 w-full" />
                        <Skeleton className="h-10 w-full" />
                        <Skeleton className="h-10 w-full" />
                      </div>
                    ) : !attemptsData || attemptsData.attempts.length === 0 ? (
                      <p className="text-sm text-slate-500 py-4">
                        No matching participant attempts found.
                      </p>
                    ) : (
                      <div className="space-y-4">
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-sm">
                            <thead>
                              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                                <th className="py-2 pr-3">Participant</th>
                                <th className="py-2 pr-3">Status</th>
                                <th className="py-2 pr-3 text-right">Score</th>
                                <th className="py-2 pr-3 text-right">C / I / U</th>
                                <th className="py-2 pr-3 text-right">Duration</th>
                                <th className="py-2 pr-3 text-right">Flags</th>
                                <th className="py-2 text-right">Submitted</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {attemptsData.attempts.map((a) => (
                                <tr key={a.id}>
                                  <td className="py-2.5 pr-3">
                                    <p className="font-medium text-slate-900">
                                      {a.displayName}
                                    </p>
                                    <p className="text-xs text-slate-500">
                                      {a.participantEmail ?? 'Guest session'}
                                    </p>
                                  </td>
                                  <td className="py-2.5 pr-3">
                                    <Badge
                                      variant={attemptStatusVariant(a.status)}
                                      className="capitalize"
                                    >
                                      {a.status.replace('_', ' ')}
                                    </Badge>
                                  </td>
                                  <td className="py-2.5 pr-3 text-right tabular-nums">
                                    {a.score !== null ? (
                                      <span>
                                        <strong className="text-slate-900">
                                          {a.score}
                                        </strong>
                                        <span className="text-slate-500">
                                          /{a.maxScore ?? '—'}
                                        </span>
                                        {a.percentage !== null ? (
                                          <span className="block text-xs text-indigo-700">
                                            {a.percentage}%
                                          </span>
                                        ) : null}
                                      </span>
                                    ) : (
                                      <span className="text-slate-400">—</span>
                                    )}
                                  </td>
                                  <td className="py-2.5 pr-3 text-right text-xs tabular-nums text-slate-600">
                                    <span className="text-emerald-700 font-medium">
                                      {a.correctCount}
                                    </span>{' '}
                                    /{' '}
                                    <span className="text-rose-700">
                                      {a.incorrectCount}
                                    </span>{' '}
                                    / <span>{a.unansweredCount}</span>
                                  </td>
                                  <td className="py-2.5 pr-3 text-right text-xs tabular-nums text-slate-600">
                                    {formatDuration(a.durationMs)}
                                  </td>
                                  <td className="py-2.5 pr-3 text-right">
                                    {(a.activityWarnings ?? 0) > 0 ? (
                                      <Badge variant="warning">
                                        {a.activityWarnings} focus alert
                                        {a.activityWarnings === 1 ? '' : 's'}
                                      </Badge>
                                    ) : (
                                      <span className="text-xs text-slate-400">
                                        None
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2.5 text-right text-xs text-slate-500">
                                    {formatDate(a.submittedAt ?? a.startedAt)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        <div className="flex items-center justify-between text-xs text-slate-600 no-print">
                          <span>
                            Showing page {attemptsData.pagination.page} of{' '}
                            {attemptsData.pagination.totalPages} (
                            {attemptsData.pagination.total} total)
                          </span>
                          <div className="flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={attemptsData.pagination.page <= 1}
                              onClick={() =>
                                setAttemptPage((p) => Math.max(1, p - 1))
                              }
                            >
                              Previous
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={
                                attemptsData.pagination.page >=
                                attemptsData.pagination.totalPages
                              }
                              onClick={() => setAttemptPage((p) => p + 1)}
                            >
                              Next
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            ) : null}
          </TabsContent>
        ) : null}

        {/* ================================================================ */}
        {/* STUDENT ANALYTICS & BADGES TAB                                   */}
        {/* ================================================================ */}
        <TabsContent value="student" className="space-y-6">
          {studentError ? (
            <Alert variant="error" title="Could not load student analytics">
              {studentError}
            </Alert>
          ) : null}

          {studentLoading ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Skeleton className="h-24 rounded-xl" />
                <Skeleton className="h-24 rounded-xl" />
                <Skeleton className="h-24 rounded-xl" />
                <Skeleton className="h-24 rounded-xl" />
              </div>
              <Skeleton className="h-56 w-full rounded-xl" />
            </div>
          ) : studentData ? (
            <>
              {/* Student KPI Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-medium text-slate-500">
                      Quizzes Completed
                    </p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
                      {studentData.summary.completedAttempts}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {studentData.summary.totalAttempts} total started
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-medium text-slate-500">
                      Average Score
                    </p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-indigo-700">
                      {studentData.summary.averageScorePct}%
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {Math.round(studentData.summary.overallAccuracyRate * 100)}%
                      item accuracy
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-medium text-slate-500">
                      Personal Best
                    </p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">
                      {studentData.personalBests.highestScorePct}%
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                      {studentData.personalBests.highestScoreQuiz?.quizTitle ??
                        'Complete a quiz'}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-medium text-slate-500">
                      Longest Correct Streak
                    </p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-amber-600 flex items-center gap-1.5">
                      <Flame className="h-5 w-5" aria-hidden="true" />
                      {studentData.personalBests.longestCorrectStreak}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {studentData.badges.length} of{' '}
                      {studentData.badgeCatalog.length} badges earned
                    </p>
                  </CardContent>
                </Card>
              </div>

              {/* Achievements & User Badges */}
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Award
                        className="h-5 w-5 text-indigo-600"
                        aria-hidden="true"
                      />
                      <CardTitle>Achievements &amp; Badges</CardTitle>
                    </div>
                    <Badge variant="indigo">
                      {studentData.badges.length} /{' '}
                      {studentData.badgeCatalog.length} Unlocked
                    </Badge>
                  </div>
                  <CardDescription>
                    Earned automatically from completed quizzes, accuracy streaks,
                    speed, and creator milestones.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {studentData.badgeCatalog.map((badge) => (
                      <div
                        key={badge.code}
                        className={`rounded-xl border p-3.5 transition-colors ${
                          badge.earned
                            ? 'border-indigo-200 bg-indigo-50/50'
                            : 'border-slate-200 bg-slate-50/60 opacity-80'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {badge.earned ? (
                              <Trophy
                                className="h-4 w-4 text-indigo-600 shrink-0"
                                aria-hidden="true"
                              />
                            ) : (
                              <Lock
                                className="h-4 w-4 text-slate-400 shrink-0"
                                aria-hidden="true"
                              />
                            )}
                            <p className="text-sm font-semibold text-slate-900">
                              {badge.title}
                            </p>
                          </div>
                          <Badge
                            variant={badge.earned ? 'success' : 'outline'}
                            className="text-[10px]"
                          >
                            {badge.earned ? 'Earned' : 'Locked'}
                          </Badge>
                        </div>
                        <p className="mt-1.5 text-xs text-slate-600">
                          {badge.description}
                        </p>
                        <p className="mt-2 text-[11px] font-medium text-slate-500">
                          {badge.earned && badge.awardedAt
                            ? `Awarded ${formatDate(badge.awardedAt)}`
                            : `Unlock: ${badge.criteriaLabel}`}
                        </p>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              {/* Score Trends & Strongest/Weakest Topics */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card>
                  <CardHeader>
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle>Score Trend</CardTitle>
                      {studentData.trendDirection === 'improving' ? (
                        <Badge variant="success">
                          <TrendingUp className="h-3 w-3" aria-hidden="true" />
                          Improving
                        </Badge>
                      ) : studentData.trendDirection === 'declining' ? (
                        <Badge variant="warning">
                          <TrendingDown className="h-3 w-3" aria-hidden="true" />
                          Needs Focus
                        </Badge>
                      ) : (
                        <Badge variant="outline">
                          {studentData.trendDirection === 'steady'
                            ? 'Steady'
                            : 'Keep Practicing'}
                        </Badge>
                      )}
                    </div>
                    <CardDescription>
                      Chronological scores across completed attempts.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {studentData.trends.length === 0 ? (
                      <p className="text-sm text-slate-500">
                        Complete an assessment to view your score trajectory.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {studentData.trends.slice(-8).map((pt) => (
                          <div key={pt.attemptId} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-slate-800 truncate pr-2">
                                {pt.quizTitle}
                              </span>
                              <span className="tabular-nums text-slate-600 shrink-0">
                                {pt.score}/{pt.maxScore} ({pt.percentage}%)
                              </span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-indigo-600"
                                style={{
                                  width: `${Math.max(4, Math.min(100, pt.percentage))}%`,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>Strongest &amp; Weakest Topics</CardTitle>
                    <CardDescription>
                      Topic-level mastery computed from your graded responses.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {studentData.topicPerformance.length === 0 ? (
                      <p className="text-sm text-slate-500">
                        Topic breakdown will appear once you complete graded
                        questions.
                      </p>
                    ) : (
                      <>
                        <div>
                          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 mb-2 flex items-center gap-1">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Strongest Topics
                          </p>
                          <div className="space-y-2">
                            {studentData.strongestTopics.slice(0, 3).map((t) => (
                              <div
                                key={`strong-${t.subject ?? ''}-${t.topic ?? ''}`}
                                className="flex items-center justify-between rounded-lg bg-emerald-50/70 border border-emerald-200 px-3 py-2 text-xs"
                              >
                                <span className="font-medium text-emerald-950">
                                  {t.topic ?? t.subject ?? 'General'}
                                </span>
                                <span className="tabular-nums font-semibold text-emerald-800">
                                  {Math.round(t.accuracyRate * 100)}% ({t.correct}/
                                  {t.attempted})
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div>
                          <p className="text-xs font-semibold uppercase tracking-wider text-amber-700 mb-2 flex items-center gap-1">
                            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                            Recommended Focus Topics
                          </p>
                          <div className="space-y-2">
                            {studentData.weakestTopics.slice(0, 3).map((t) => (
                              <div
                                key={`weak-${t.subject ?? ''}-${t.topic ?? ''}`}
                                className="flex items-center justify-between rounded-lg bg-amber-50/70 border border-amber-200 px-3 py-2 text-xs"
                              >
                                <span className="font-medium text-amber-950">
                                  {t.topic ?? t.subject ?? 'General'}
                                </span>
                                <span className="tabular-nums font-semibold text-amber-900">
                                  {Math.round(t.accuracyRate * 100)}% ({t.correct}/
                                  {t.attempted})
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* Personal Bests & Attempt History */}
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle>Attempt History &amp; Personal Bests</CardTitle>
                      <CardDescription>
                        Review past quiz scores, duration, and status.
                      </CardDescription>
                    </div>
                    {studentData.personalBests.fastestPerfectAttempt ? (
                      <Badge variant="indigo">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        Fastest 80%+:{' '}
                        {formatDuration(
                          studentData.personalBests.fastestPerfectAttempt.durationMs
                        )}
                      </Badge>
                    ) : null}
                  </div>
                </CardHeader>
                <CardContent>
                  {studentData.history.length === 0 ? (
                    <div className="py-6 text-center space-y-3">
                      <p className="text-sm text-slate-500">
                        You haven&apos;t taken any quizzes yet.
                      </p>
                      <Link to="/join">
                        <Button variant="primary" size="sm">
                          Join a Quiz with Code
                        </Button>
                      </Link>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                            <th className="py-2 pr-3">Quiz</th>
                            <th className="py-2 pr-3">Mode</th>
                            <th className="py-2 pr-3">Status</th>
                            <th className="py-2 pr-3 text-right">Score</th>
                            <th className="py-2 pr-3 text-right">Duration</th>
                            <th className="py-2 pr-3 text-right">Date</th>
                            <th className="py-2 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {studentData.history.map((item) => (
                            <tr key={item.attemptId}>
                              <td className="py-2.5 pr-3">
                                <p className="font-medium text-slate-900">
                                  {item.quizTitle}
                                </p>
                                <p className="text-xs font-mono text-slate-500">
                                  {item.joinCode}
                                </p>
                              </td>
                              <td className="py-2.5 pr-3">
                                <Badge variant="outline" className="capitalize">
                                  {item.mode}
                                </Badge>
                              </td>
                              <td className="py-2.5 pr-3">
                                <Badge
                                  variant={attemptStatusVariant(item.status)}
                                  className="capitalize"
                                >
                                  {item.status.replace('_', ' ')}
                                </Badge>
                              </td>
                              <td className="py-2.5 pr-3 text-right tabular-nums">
                                {item.score !== null ? (
                                  <span>
                                    <strong>{item.score}</strong>/
                                    {item.maxScore ?? '—'}{' '}
                                    {item.percentage !== null ? (
                                      <span className="text-xs text-indigo-700">
                                        ({item.percentage}%)
                                      </span>
                                    ) : null}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="py-2.5 pr-3 text-right text-xs tabular-nums text-slate-600">
                                {formatDuration(item.durationMs)}
                              </td>
                              <td className="py-2.5 pr-3 text-right text-xs text-slate-500">
                                {formatDate(item.submittedAt ?? item.startedAt)}
                              </td>
                              <td className="py-2.5 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  <Link
                                    to={`/attempt/${encodeURIComponent(item.quizId)}`}
                                    className="text-xs font-medium text-indigo-700 hover:underline"
                                  >
                                    View
                                  </Link>
                                  <ReportAbuseButton
                                    targetType="quiz"
                                    targetId={item.quizId}
                                    targetLabel={item.quizTitle}
                                    buttonLabel="Report"
                                    variant="ghost"
                                  />
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          ) : null}
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default AnalyticsPage;
