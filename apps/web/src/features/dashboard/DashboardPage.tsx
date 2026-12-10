import * as React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  BarChart3,
  BookOpen,
  ClipboardList,
  FileUp,
  Flame,
  Gamepad2,
  LogIn,
  Play,
  Radio,
  Sparkles,
  Ticket,
  Trophy,
  Zap,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext.js';
import { MathText } from '../../components/MathText.js';
import { isStaticDemoMode } from '../../lib/localDemoEngine.js';
import { gameSounds } from '../../lib/soundFx.js';
import {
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

Inline symbolic expressions like $E = mc^2$ and $\nabla \cdot \mathbf{E} = \frac{\rho}{\varepsilon_0}$ render via KaTeX.`;

const QUICK_WORKFLOWS = [
  {
    title: 'Host Live Arena',
    description:
      'Run synchronized Wayground-style multiplayer game shows with streaks, power timers & podiums.',
    to: '/live',
    icon: Radio,
    accent: 'from-rose-500 to-pink-600 shadow-rose-200',
    roles: ['creator', 'admin', 'participant'],
  },
  {
    title: 'Question Banks',
    description:
      'Build versioned STEM banks, reading groups, and instant duplicate checks across 300+ items.',
    to: '/banks',
    icon: BookOpen,
    accent: 'from-violet-600 to-indigo-600 shadow-violet-200',
    roles: ['creator', 'admin'],
  },
  {
    title: 'Universal Import',
    description:
      'Extract questions and crop diagrams locally from PDF, DOCX, and scanned images via Web Workers.',
    to: '/import',
    icon: FileUp,
    accent: 'from-teal-500 to-emerald-600 shadow-teal-200',
    roles: ['creator', 'admin'],
  },
  {
    title: 'AI Studio',
    description:
      'Optional Cloud BYOK or browser-direct local Ollama generator, explainer & quality reviewer.',
    to: '/ai',
    icon: Sparkles,
    accent: 'from-amber-500 to-orange-500 shadow-amber-200',
    roles: ['creator', 'admin'],
  },
  {
    title: 'Quiz Builder',
    description:
      'Compose practice, scheduled, or live games with stratified pools and immutable snapshots.',
    to: '/quizzes',
    icon: ClipboardList,
    accent: 'from-sky-500 to-blue-600 shadow-sky-200',
    roles: ['creator', 'admin'],
  },
  {
    title: 'Analytics & Exports',
    description:
      'Explore pool-accurate question telemetry, earned badges, and Excel/PDF/CSV reports.',
    to: '/analytics',
    icon: BarChart3,
    accent: 'from-fuchsia-600 to-purple-600 shadow-fuchsia-200',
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
  const demoMode = isStaticDemoMode();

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
    gameSounds.click();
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
    <div className="space-y-6 animate-pop-in">
      {/* Top Bar Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
              Dashboard
            </h1>
            {demoMode ? (
              <Badge variant="warning">Interactive Demo</Badge>
            ) : null}
          </div>
          <p className="text-sm text-slate-600">
            Host high-energy quiz games, build versioned STEM banks, or jump straight in with a PIN.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <ReportAbuseButton buttonLabel="Report Quiz / Bank" />
          <Link to="/join">
            <Button variant="gold">
              <Ticket className="h-4 w-4" aria-hidden="true" />
              Enter Game PIN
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

      {/* Wayground-Inspired Hero Launchpad + Quick PIN Entry */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 studio-hero-bg rounded-3xl p-6 sm:p-7 text-white shadow-[0_14px_38px_-12px_rgba(46,16,101,0.5)] relative overflow-hidden flex flex-col justify-between gap-5">
          <div className="relative z-10 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 backdrop-blur-xs border border-white/20 px-3 py-1 text-xs font-semibold text-amber-200">
                <Zap className="h-3.5 w-3.5 text-amber-300" />
                {actor
                  ? actor.isGuest
                    ? `Player Mode · ${actor.name}`
                    : `${actor.role.toUpperCase()} STUDIO · ${actor.name}`
                  : 'ARCADE QUIZ & EXAM PLATFORM'}
              </span>
              {demoMode ? (
                <span className="text-[11px] font-medium text-violet-200 bg-black/25 px-2.5 py-1 rounded-full">
                  GitHub Pages Static Mode
                </span>
              ) : null}
            </div>

            <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              {actor
                ? `Ready to launch, ${actor.name}?`
                : 'Turn Any Paper or Topic Into a Live Game Show'}
            </h2>
            <p className="text-sm text-violet-100/90 max-w-xl leading-relaxed">
              {actor?.isGuest
                ? 'Your scoped guest ticket is ready. Jump back into your live game or timed assessment.'
                : 'Import PDFs, DOCX, or scanned tests in your browser, craft optional AI questions, and host synchronized multiplayer quizzes.'}
            </p>
          </div>

          <div className="relative z-10 flex flex-wrap items-center gap-3">
            {!authLoading && !actor ? (
              <>
                <Link to="/login">
                  <Button variant="gold" size="lg">
                    <LogIn className="h-4 w-4" />
                    Sign In / Host Game
                  </Button>
                </Link>
                <Link to="/join">
                  <Button variant="arcade" size="lg">
                    <Gamepad2 className="h-4 w-4" />
                    Play with PIN
                  </Button>
                </Link>
              </>
            ) : actor?.isGuest && actor.scopedQuizId ? (
              <>
                <Link to={`/attempt/${encodeURIComponent(actor.scopedQuizId)}`}>
                  <Button variant="gold" size="lg">
                    <Play className="h-4 w-4" />
                    Resume Assessment
                  </Button>
                </Link>
                <Link to="/live">
                  <Button variant="arcade" size="lg">
                    Open Live Arena
                  </Button>
                </Link>
              </>
            ) : isCreatorOrAdmin ? (
              <>
                <Link to={demoMode ? '/live?code=SPACE24' : '/live'}>
                  <Button variant="gold" size="lg">
                    <Radio className="h-4 w-4" />
                    {demoMode ? 'Host Demo Game (SPACE24)' : 'Host Live Game'}
                  </Button>
                </Link>
                <Link to="/quizzes">
                  <Button variant="arcade" size="lg">
                    <ClipboardList className="h-4 w-4" />
                    Quiz Builder
                  </Button>
                </Link>
                <Link to="/import">
                  <Button
                    variant="outline"
                    size="lg"
                    className="border-white/30 bg-white/10 text-white hover:bg-white/20 shadow-none"
                  >
                    <FileUp className="h-4 w-4" />
                    Import PDF / DOCX
                  </Button>
                </Link>
              </>
            ) : (
              <>
                <Link to="/join">
                  <Button variant="gold" size="lg">
                    <Gamepad2 className="h-4 w-4" />
                    Join Live Game
                  </Button>
                </Link>
                <Link to="/analytics?tab=student">
                  <Button variant="arcade" size="lg">
                    <Trophy className="h-4 w-4" />
                    My Progress &amp; Badges
                  </Button>
                </Link>
              </>
            )}
          </div>
        </div>

        {/* Arcade PIN Quick-Join Card */}
        <Card className="border-2 border-violet-200 bg-white shadow-[0_8px_28px_-8px_rgba(109,40,217,0.18)] flex flex-col justify-between">
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2 text-lg">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                  <Ticket className="h-4 w-4" aria-hidden="true" />
                </div>
                Join a Game
              </CardTitle>
              <Badge variant="indigo">No signup needed</Badge>
            </div>
            <CardDescription>
              Enter the room PIN shared by your host to enter immediately.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form onSubmit={handleQuickJoin} className="space-y-3">
              <Input
                aria-label="Quiz join code"
                maxLength={12}
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                placeholder="ENTER GAME PIN"
                className="h-12 text-center text-lg font-extrabold font-mono uppercase tracking-[0.2em] border-2 border-violet-200 bg-violet-50/40 focus:border-violet-600"
              />
              <Button type="submit" variant="primary" size="lg" className="w-full">
                Enter Arena
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </form>

            {demoMode ? (
              <div className="pt-1 space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                  Instant Demo PINs
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { code: 'SPACE24', label: 'SPACE24 · Live' },
                    { code: 'CALC101', label: 'CALC101 · Practice' },
                    { code: 'EXAM99', label: 'EXAM99 · Exam' },
                  ].map((item) => (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() => {
                        gameSounds.click();
                        navigate(`/join?code=${item.code}`);
                      }}
                      className="rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-bold text-violet-800 hover:bg-violet-100 cursor-pointer transition-colors"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {/* Live Metrics for Authenticated Users */}
      {isAuthenticatedUser ? (
        dataLoading ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-24 rounded-2xl" />
          </div>
        ) : (
          <div className="space-y-6">
            {isCreatorOrAdmin && overview ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                <Card className="border-l-4 border-l-violet-600">
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                      Question Banks
                    </p>
                    <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-slate-900">
                      {overview.metrics.totalBanks}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {overview.metrics.totalQuestions} active questions
                    </p>
                  </CardContent>
                </Card>
                <Card className="border-l-4 border-l-teal-500">
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                      Total Quizzes
                    </p>
                    <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-slate-900">
                      {overview.metrics.totalQuizzes}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {overview.metrics.activeQuizzes} ready to play
                    </p>
                  </CardContent>
                </Card>
                <Card className="border-l-4 border-l-amber-500">
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                      Player Attempts
                    </p>
                    <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-slate-900">
                      {overview.metrics.completedAttemptsReceived}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {overview.metrics.totalAttemptsReceived} total started
                    </p>
                  </CardContent>
                </Card>
                <Card className="border-l-4 border-l-rose-500">
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                      Cohort Average
                    </p>
                    <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-violet-700">
                      {overview.metrics.averageScorePct}%
                    </p>
                    <Link
                      to="/analytics"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 hover:underline mt-0.5"
                    >
                      Open Analytics
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </CardContent>
                </Card>
              </div>
            ) : null}

            {studentMe && (!isCreatorOrAdmin || studentMe.summary.totalAttempts > 0) ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-semibold text-slate-500">Completed Runs</p>
                    <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-slate-900">
                      {studentMe.summary.completedAttempts}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {studentMe.summary.totalAttempts} total attempts
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-semibold text-slate-500">Average Score</p>
                    <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-violet-700">
                      {studentMe.summary.averageScorePct}%
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {Math.round(studentMe.summary.overallAccuracyRate * 100)}% item accuracy
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-semibold text-slate-500">Personal Best</p>
                    <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-emerald-600 flex items-center gap-1.5">
                      <Flame className="h-5 w-5 text-orange-500" aria-hidden="true" />
                      {studentMe.personalBests.highestScorePct}%
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                      {studentMe.personalBests.highestScoreQuiz?.quizTitle ?? '—'}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-4">
                    <p className="text-xs font-semibold text-slate-500">Trophy Badges</p>
                    <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-slate-900 flex items-center gap-1.5">
                      <Trophy className="h-5 w-5 text-amber-500" aria-hidden="true" />
                      {studentMe.badges.length}
                    </p>
                    <Link
                      to="/analytics?tab=student"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 hover:underline mt-0.5"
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
                      <CardTitle>Ready-to-Launch Quizzes</CardTitle>
                      <CardDescription>
                        Host a live room or jump into practice/exam testing.
                      </CardDescription>
                    </div>
                    <Link
                      to="/quizzes"
                      className="text-xs font-semibold text-violet-700 hover:underline"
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
                      <div className="divide-y divide-violet-100">
                        {overview.recentQuizzes.slice(0, 5).map((q) => (
                          <div
                            key={q.id}
                            className="py-3 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-slate-900 truncate">
                                {q.title}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 mt-1">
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
                              {q.mode === 'live' ? (
                                <Link
                                  to={`/live?code=${encodeURIComponent(q.joinCode)}`}
                                >
                                  <Button size="sm" variant="gold">
                                    <Radio className="h-3.5 w-3.5" />
                                    Host Live
                                  </Button>
                                </Link>
                              ) : (
                                <Link
                                  to={`/attempt/${encodeURIComponent(q.id)}`}
                                >
                                  <Button size="sm" variant="arcade">
                                    <Play className="h-3.5 w-3.5" />
                                    Play
                                  </Button>
                                </Link>
                              )}
                              <Link
                                to={`/analytics?quizId=${encodeURIComponent(q.id)}`}
                              >
                                <Button size="sm" variant="ghost">
                                  Stats
                                </Button>
                              </Link>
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
                      <CardTitle>Question Repositories</CardTitle>
                      <CardDescription>
                        Versioned banks ready for immutable quiz snapshots.
                      </CardDescription>
                    </div>
                    <Link
                      to="/banks"
                      className="text-xs font-semibold text-violet-700 hover:underline"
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
                      <div className="divide-y divide-violet-100">
                        {overview.recentBanks.slice(0, 5).map((b) => (
                          <div
                            key={b.id}
                            className="py-3 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-slate-900 truncate">
                                {b.title}
                              </p>
                              <div className="flex items-center gap-1.5 mt-1">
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
                              <Button size="sm" variant="outline">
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

            {/* Recent Earned Badges */}
            {studentMe && studentMe.badges.length > 0 ? (
              <Card>
                <CardHeader className="flex-row items-center justify-between space-y-0">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <Award className="h-4 w-4 text-amber-500" aria-hidden="true" />
                      Earned Badges &amp; Milestones
                    </CardTitle>
                    <CardDescription>
                      Unlocked through deterministic grading and live streak runs.
                    </CardDescription>
                  </div>
                  <Link
                    to="/analytics?tab=student"
                    className="text-xs font-semibold text-violet-700 hover:underline"
                  >
                    See all badges
                  </Link>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-2">
                  {studentMe.badges.map((badge) => (
                    <Badge key={badge.id} variant="indigo" className="py-1.5 px-3 text-xs">
                      <Trophy className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                      {badge.title}
                    </Badge>
                  ))}
                </CardContent>
              </Card>
            ) : null}
          </div>
        )
      ) : null}

      {/* Core Platform Modes Grid */}
      <section aria-label="Platform capabilities" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-extrabold text-slate-900">
            Studio Modes &amp; Tools
          </h2>
          <Badge variant="outline">Free-First Open Source</Badge>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleWorkflows.map((item) => {
            const Icon = item.icon;
            return (
              <Link key={item.to} to={item.to} className="group block">
                <Card className="h-full transition-all duration-150 group-hover:-translate-y-1 group-hover:border-violet-400 group-hover:shadow-[0_12px_28px_-10px_rgba(109,40,217,0.22)]">
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <div
                        className={`flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br ${item.accent} text-white shadow-md`}
                      >
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <ArrowRight
                        className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-1 group-hover:text-violet-600"
                        aria-hidden="true"
                      />
                    </div>
                    <CardTitle className="pt-2 text-base font-bold group-hover:text-violet-800">
                      {item.title}
                    </CardTitle>
                    <CardDescription>{item.description}</CardDescription>
                  </CardHeader>
                </Card>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Rich KaTeX Preview */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Built-In STEM &amp; LaTeX Math Rendering</CardTitle>
          <CardDescription>
            Equations, formulas, and code blocks render cleanly across game tiles, bank editors, and exam reviews.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="rounded-xl border border-violet-200 bg-violet-50/40 p-4 text-sm">
            <MathText content={SAMPLE_MATH_STEM} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default DashboardPage;
