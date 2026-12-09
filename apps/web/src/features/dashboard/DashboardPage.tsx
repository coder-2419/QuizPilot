import * as React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  BarChart3,
  BookOpen,
  ClipboardList,
  FileUp,
  LogIn,
  Radio,
  Sparkles,
  Ticket,
  Trophy,
} from 'lucide-react';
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
} from '../../components/ui/index.js';
import {
  analyticsApi,
  type AnalyticsOverviewResponse,
  type StudentAnalyticsResponse,
} from '../analytics/api.js';
import { ReportAbuseButton } from '../admin/ReportAbuseModal.js';

const SAMPLE_MATH_STEM = String.raw`Evaluate the definite integral and identify the exact value:

$$\int_{0}^{\pi} \sin(x)\,dx = 2$$

Inline symbolic expressions like $E = mc^2$ and $\nabla \cdot \mathbf{E} = \frac{\rho}{\varepsilon_0}$ render via KaTeX with DOMPurify sanitization.`;

const QUICK_WORKFLOWS = [
  {
    title: 'Question Banks',
    description:
      'Create versioned banks, shared reading stimuli, and search across tags and topics.',
    to: '/banks',
    icon: BookOpen,
    roles: ['creator', 'admin'],
  },
  {
    title: 'Universal Import',
    description:
      'Extract questions and crop diagrams locally from PDF, DOCX, and scanned images.',
    to: '/import',
    icon: FileUp,
    roles: ['creator', 'admin'],
  },
  {
    title: 'AI Studio',
    description:
      'Optional BYOK or local Ollama question generation, quality checks, and explanations.',
    to: '/ai',
    icon: Sparkles,
    roles: ['creator', 'admin'],
  },
  {
    title: 'Quiz Builder',
    description:
      'Build practice, scheduled, or live quizzes with immutable version snapshots.',
    to: '/quizzes',
    icon: ClipboardList,
    roles: ['creator', 'admin'],
  },
  {
    title: 'Live Sessions',
    description:
      'Run or join synchronized classroom quizzes backed by WebSocket Hibernation.',
    to: '/live',
    icon: Radio,
    roles: ['creator', 'admin', 'participant'],
  },
  {
    title: 'Analytics & Exports',
    description:
      'Inspect pool-accurate question telemetry, badges, and Excel/PDF/CSV reports.',
    to: '/analytics',
    icon: BarChart3,
    roles: ['creator', 'admin', 'participant'],
  },
];

function quizStatusVariant(status: string) {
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

export function DashboardPage(): React.ReactElement {
  const { actor, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  const [joinCodeInput, setJoinCodeInput] = React.useState('');
  const [overview, setOverview] = React.useState<AnalyticsOverviewResponse | null>(null);
  const [studentMe, setStudentMe] = React.useState<StudentAnalyticsResponse | null>(null);
  const [dataLoading, setDataLoading] = React.useState(false);

  const isCreatorOrAdmin =
    Boolean(actor && !actor.isGuest && (actor.role === 'creator' || actor.role === 'admin'));
  const isAuthenticatedUser = Boolean(actor && !actor.isGuest && actor.userId);

  React.useEffect(() => {
    if (authLoading || !isAuthenticatedUser) {
      setOverview(null);
      setStudentMe(null);
      return;
    }

    let cancelled = false;
    setDataLoading(true);

    const loadOverview = isCreatorOrAdmin
      ? analyticsApi.getOverview().catch(() => null)
      : Promise.resolve(null);
    const loadMe = analyticsApi.getMe().catch(() => null);

    Promise.all([loadOverview, loadMe])
      .then(([ov, me]) => {
        if (cancelled) return;
        setOverview(ov);
        setStudentMe(me);
      })
      .finally(() => {
        if (!cancelled) setDataLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authLoading, isAuthenticatedUser, isCreatorOrAdmin]);

  function handleQuickJoin(event: React.FormEvent) {
    event.preventDefault();
    const code = joinCodeInput.trim().toUpperCase();
    if (!code) {
      navigate('/join');
      return;
    }
    navigate(`/join?code=${encodeURIComponent(code)}`);
  }

  const visibleWorkflows = actor?.role
    ? QUICK_WORKFLOWS.filter((w) => w.roles.includes(actor.role))
    : QUICK_WORKFLOWS;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Workspace Dashboard
          </h1>
          <p className="text-sm text-slate-600">
            Manage question banks, publish assessments, monitor analytics, or join a
            live session.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <ReportAbuseButton buttonLabel="Report Quiz / Bank" />
          <Link to="/join">
            <Button variant="outline">
              <Ticket className="h-4 w-4 text-indigo-600" aria-hidden="true" />
              Join with Code
            </Button>
          </Link>
          {!authLoading && !actor ? (
            <Link to="/login">
              <Button variant="primary">
                <LogIn className="h-4 w-4" aria-hidden="true" />
                Sign In
              </Button>
            </Link>
          ) : null}
        </div>
      </div>

      {/* Inline Join-by-Code + Landing CTA */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2 bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950 text-white border-slate-800">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge variant="indigo" className="bg-indigo-500/20 text-indigo-200 border-indigo-400/30">
                {actor
                  ? actor.isGuest
                    ? 'Active Guest Session'
                    : `Signed in · ${actor.role}`
                  : 'Zero-Cost Assessment Engine'}
              </Badge>
              {actor ? (
                <span className="text-xs text-slate-300">
                  {actor.name}
                  {actor.email ? ` (${actor.email})` : ''}
                </span>
              ) : null}
            </div>
            <CardTitle className="text-xl text-white pt-1">
              {actor
                ? `Welcome back, ${actor.name}`
                : 'Build, Import, and Host Live & Scheduled Quizzes'}
            </CardTitle>
            <CardDescription className="text-slate-300">
              {actor?.isGuest
                ? 'Your guest token is scoped to your active quiz. Resume your session or enter a new code.'
                : actor
                  ? 'Jump back into recent assessments, inspect live analytics, or create a new question bank.'
                  : 'Create versioned STEM banks, extract questions from PDF/DOCX/images, or join any quiz immediately as a guest.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2.5">
            {!authLoading && !actor ? (
              <>
                <Link to="/login">
                  <Button variant="primary">
                    <LogIn className="h-4 w-4" aria-hidden="true" />
                    Sign In / Get Started
                  </Button>
                </Link>
                <Link to="/join">
                  <Button
                    variant="outline"
                    className="border-slate-600 bg-slate-800/70 text-white hover:bg-slate-800"
                  >
                    Enter Quiz as Guest
                  </Button>
                </Link>
              </>
            ) : actor?.isGuest && actor.scopedQuizId ? (
              <>
                <Link to={`/attempt/${encodeURIComponent(actor.scopedQuizId)}`}>
                  <Button variant="primary">
                    Resume Quiz Attempt
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </Link>
                <Link to="/live">
                  <Button
                    variant="outline"
                    className="border-slate-600 bg-slate-800/70 text-white hover:bg-slate-800"
                  >
                    Open Live Room
                  </Button>
                </Link>
              </>
            ) : isCreatorOrAdmin ? (
              <>
                <Link to="/quizzes">
                  <Button variant="primary">
                    <ClipboardList className="h-4 w-4" aria-hidden="true" />
                    Create / Manage Quizzes
                  </Button>
                </Link>
                <Link to="/banks">
                  <Button
                    variant="outline"
                    className="border-slate-600 bg-slate-800/70 text-white hover:bg-slate-800"
                  >
                    Open Question Banks
                  </Button>
                </Link>
              </>
            ) : (
              <>
                <Link to="/analytics?tab=student">
                  <Button variant="primary">
                    <BarChart3 className="h-4 w-4" aria-hidden="true" />
                    View My Progress &amp; Badges
                  </Button>
                </Link>
                <Link to="/live">
                  <Button
                    variant="outline"
                    className="border-slate-600 bg-slate-800/70 text-white hover:bg-slate-800"
                  >
                    Join Live Room
                  </Button>
                </Link>
              </>
            )}
          </CardContent>
        </Card>

        {/* Quick Join-by-Code Card */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Ticket className="h-4 w-4 text-indigo-600" aria-hidden="true" />
              Join by Code
            </CardTitle>
            <CardDescription>
              Have an instructor join code? Jump straight into the session.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleQuickJoin} className="space-y-3">
              <Input
                aria-label="Quiz join code"
                maxLength={12}
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                placeholder="e.g. MATH101"
                className="font-mono uppercase tracking-wider"
              />
              <Button type="submit" variant="secondary" className="w-full">
                Continue to Session
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      {/* Live Metrics for Authenticated Users */}
      {isAuthenticatedUser ? (
        dataLoading ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
          </div>
        ) : (
          <div className="space-y-6">
            {/* Creator Metrics Row */}
            {isCreatorOrAdmin && overview ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-medium text-slate-500">
                      Question Banks
                    </p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
                      {overview.metrics.totalBanks}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {overview.metrics.totalQuestions} active items
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-medium text-slate-500">
                      Total Quizzes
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
                      Participant Attempts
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
                    <Link
                      to="/analytics"
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:underline mt-0.5"
                    >
                      Open Analytics
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </CardContent>
                </Card>
              </div>
            ) : null}

            {/* Student Metrics Row (for participants or creators who also practice) */}
            {studentMe && (!isCreatorOrAdmin || studentMe.summary.totalAttempts > 0) ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-medium text-slate-500">
                      My Completed Quizzes
                    </p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
                      {studentMe.summary.completedAttempts}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {studentMe.summary.totalAttempts} total attempts
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-medium text-slate-500">
                      My Average Score
                    </p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-indigo-700">
                      {studentMe.summary.averageScorePct}%
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {Math.round(studentMe.summary.overallAccuracyRate * 100)}%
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
                      {studentMe.personalBests.highestScorePct}%
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                      {studentMe.personalBests.highestScoreQuiz?.quizTitle ?? '—'}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-medium text-slate-500">
                      Earned Badges
                    </p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900 flex items-center gap-1.5">
                      <Trophy className="h-5 w-5 text-amber-500" aria-hidden="true" />
                      {studentMe.badges.length}
                    </p>
                    <Link
                      to="/analytics?tab=student"
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:underline mt-0.5"
                    >
                      View Badges
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </CardContent>
                </Card>
              </div>
            ) : null}

            {/* Recent Quizzes & Recent Question Banks */}
            {isCreatorOrAdmin && overview ? (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card>
                  <CardHeader className="flex-row items-center justify-between space-y-0">
                    <div>
                      <CardTitle>Recent Quizzes</CardTitle>
                      <CardDescription>
                        Your latest assessments and participation stats.
                      </CardDescription>
                    </div>
                    <Link
                      to="/quizzes"
                      className="text-xs font-medium text-indigo-700 hover:underline"
                    >
                      Manage all
                    </Link>
                  </CardHeader>
                  <CardContent>
                    {overview.recentQuizzes.length === 0 ? (
                      <div className="py-4 text-sm text-slate-500 space-y-2">
                        <p>No quizzes created yet.</p>
                        <Link to="/quizzes">
                          <Button size="sm" variant="outline">
                            Create your first quiz
                          </Button>
                        </Link>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {overview.recentQuizzes.slice(0, 5).map((q) => (
                          <div
                            key={q.id}
                            className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-slate-900 truncate">
                                {q.title}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                <Badge
                                  variant={quizStatusVariant(q.status)}
                                  className="text-[10px] capitalize"
                                >
                                  {q.status}
                                </Badge>
                                <Badge variant="outline" className="text-[10px] font-mono">
                                  {q.joinCode}
                                </Badge>
                                <span className="text-xs text-slate-500 tabular-nums">
                                  {q.completedCount}/{q.attemptCount} attempts
                                  {q.averageScorePct !== null
                                    ? ` · ${q.averageScorePct}% avg`
                                    : ''}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Link
                                to={`/analytics?quizId=${encodeURIComponent(q.id)}`}
                              >
                                <Button size="sm" variant="ghost">
                                  Analytics
                                </Button>
                              </Link>
                              {q.mode === 'live' ? (
                                <Link
                                  to={`/live?code=${encodeURIComponent(q.joinCode)}`}
                                >
                                  <Button size="sm" variant="outline">
                                    Host
                                  </Button>
                                </Link>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="flex-row items-center justify-between space-y-0">
                    <div>
                      <CardTitle>Recent Question Banks</CardTitle>
                      <CardDescription>
                        Versioned repositories ready for quiz snapshots.
                      </CardDescription>
                    </div>
                    <Link
                      to="/banks"
                      className="text-xs font-medium text-indigo-700 hover:underline"
                    >
                      Open banks
                    </Link>
                  </CardHeader>
                  <CardContent>
                    {overview.recentBanks.length === 0 ? (
                      <div className="py-4 text-sm text-slate-500 space-y-2">
                        <p>No question banks yet.</p>
                        <div className="flex flex-wrap gap-2">
                          <Link to="/banks">
                            <Button size="sm" variant="outline">
                              Create Bank
                            </Button>
                          </Link>
                          <Link to="/import">
                            <Button size="sm" variant="ghost">
                              Import PDF / DOCX
                            </Button>
                          </Link>
                        </div>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {overview.recentBanks.slice(0, 5).map((b) => (
                          <div
                            key={b.id}
                            className="py-2.5 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-slate-900 truncate">
                                {b.title}
                              </p>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                {b.subject ? (
                                  <Badge variant="outline" className="text-[10px]">
                                    {b.subject}
                                  </Badge>
                                ) : null}
                                <Badge
                                  variant={b.isPublic ? 'indigo' : 'default'}
                                  className="text-[10px]"
                                >
                                  {b.isPublic ? 'Public' : 'Private'}
                                </Badge>
                                <span className="text-xs text-slate-500 tabular-nums">
                                  {b.questionCount} question
                                  {b.questionCount === 1 ? '' : 's'}
                                </span>
                              </div>
                            </div>
                            <Link to="/banks">
                              <Button size="sm" variant="ghost">
                                Browse
                              </Button>
                            </Link>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            ) : null}

            {/* Recent Attempts & Badges Card */}
            {studentMe && (studentMe.history.length > 0 || studentMe.badges.length > 0) ? (
              <Card>
                <CardHeader className="flex-row items-center justify-between space-y-0">
                  <div>
                    <CardTitle>Recent Quiz Attempts &amp; Badges</CardTitle>
                    <CardDescription>
                      Your latest submissions and unlocked achievements.
                    </CardDescription>
                  </div>
                  <Link
                    to="/analytics?tab=student"
                    className="text-xs font-medium text-indigo-700 hover:underline"
                  >
                    Full history
                  </Link>
                </CardHeader>
                <CardContent className="space-y-4">
                  {studentMe.badges.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {studentMe.badges.map((badge) => (
                        <Badge key={badge.id} variant="indigo" className="py-1 px-2.5">
                          <Award className="h-3 w-3" aria-hidden="true" />
                          {badge.title}
                        </Badge>
                      ))}
                    </div>
                  ) : null}

                  {studentMe.history.length > 0 ? (
                    <div className="divide-y divide-slate-100">
                      {studentMe.history.slice(0, 5).map((item) => (
                        <div
                          key={item.attemptId}
                          className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div>
                            <p className="text-sm font-medium text-slate-900">
                              {item.quizTitle}
                            </p>
                            <p className="text-xs text-slate-500">
                              <span className="font-mono">{item.joinCode}</span> ·{' '}
                              <span className="capitalize">{item.mode}</span> ·{' '}
                              {item.status.replace('_', ' ')}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            {item.score !== null ? (
                              <Badge variant="success" className="tabular-nums">
                                {item.score}/{item.maxScore ?? '—'}
                                {item.percentage !== null
                                  ? ` (${item.percentage}%)`
                                  : ''}
                              </Badge>
                            ) : (
                              <Badge variant="outline">In progress</Badge>
                            )}
                            <Link
                              to={`/attempt/${encodeURIComponent(item.quizId)}`}
                              className="text-xs font-medium text-indigo-700 hover:underline"
                            >
                              Open
                            </Link>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ) : null}
          </div>
        )
      ) : null}

      {!authLoading && !actor ? (
        <Alert variant="info" title="Sign in or join as a guest">
          You are browsing in anonymous preview mode. Use{' '}
          <Link to="/login" className="font-medium underline">
            Account Sign-In
          </Link>{' '}
          (local dev login, magic link, or OAuth) to create banks and quizzes, or
          enter a quiz code above to participate immediately.
        </Alert>
      ) : null}

      {/* Quick Workflows */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {visibleWorkflows.map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.to} className="flex flex-col justify-between">
              <CardHeader>
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-800">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <CardTitle>{item.title}</CardTitle>
                </div>
                <CardDescription className="pt-1">
                  {item.description}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Link
                  to={item.to}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700 hover:text-indigo-900"
                >
                  Open {item.title}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* STEM Preview */}
      <Card>
        <CardHeader>
          <CardTitle>STEM &amp; Markdown Rendering Preview</CardTitle>
          <CardDescription>
            Verified KaTeX + DOMPurify pipeline for stems, shared stimuli, and
            answer explanations.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
            <MathText content={SAMPLE_MATH_STEM} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default DashboardPage;
