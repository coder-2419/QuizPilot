import * as React from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Award,
  Bookmark,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudOff,
  Flag,
  Grid,
  Lock,
  Maximize2,
  RefreshCw,
  Send,
  Wifi,
} from 'lucide-react';
import type { PublicQuizQuestion, SubmittedAnswerValue } from '@quizpilot/shared';
import { MathText } from '../../components/MathText.js';
import { ShapeMarker } from '../../components/ShapeMarker.js';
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
  Label,
  Skeleton,
} from '../../components/ui/index.js';
import {
  clearAttemptQueue,
  countPendingAttemptAnswers,
  enqueueAttemptAnswer,
  flushAttemptQueue,
  getPendingAttemptAnswers,
} from '../../lib/attemptQueue.js';
import { useAuth } from '../auth/AuthContext.js';
import { getConfiguredApiBase } from '../../lib/localDemoEngine.js';
import {
  attemptApi,
  type AttemptResultsResponse,
  type AttemptSessionResponse,
  type QuizInfoResponse,
} from './api.js';
import { CalculatorWidget } from './CalculatorWidget.js';

function getAttemptAssetBase(): string {
  return getConfiguredApiBase();
}

function formatCountdown(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function formatAnswerPreview(val: SubmittedAnswerValue | null): string {
  if (!val) return 'Unanswered';
  switch (val.type) {
    case 'single_mcq':
      return `Option ${val.optionId.toUpperCase()}`;
    case 'multi_mcq':
      return val.optionIds.length > 0
        ? val.optionIds.map((o) => o.toUpperCase()).join(', ')
        : 'Unanswered';
    case 'true_false':
      return val.value ? 'True' : 'False';
    case 'short_answer':
      return val.text.trim() || 'Unanswered';
    case 'numeric':
      return `${val.value}${val.unit ? ` ${val.unit}` : ''}`;
  }
}

export function AttemptPage(): React.ReactElement {
  const { quizId } = useParams<{ quizId: string }>();
  const { actor, loading: authLoading } = useAuth();

  const [quizInfo, setQuizInfo] = React.useState<QuizInfoResponse | null>(null);
  const [session, setSession] = React.useState<AttemptSessionResponse | null>(null);
  const [results, setResults] = React.useState<AttemptResultsResponse | null>(null);

  const [answersMap, setAnswersMap] = React.useState<
    Record<string, SubmittedAnswerValue | null>
  >({});
  const [markedSet, setMarkedSet] = React.useState<Set<string>>(new Set());
  const [currentIndex, setCurrentIndex] = React.useState(0);

  // Access prompt fields on Instructions screen
  const [passcode, setPasscode] = React.useState('');
  const [identifier, setIdentifier] = React.useState('');

  // Clock offset & timer
  const [clockOffsetMs, setClockOffsetMs] = React.useState(0);
  const [remainingMs, setRemainingMs] = React.useState<number | null>(null);

  // Sync & offline queue state
  const [isOnline, setIsOnline] = React.useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingQueueCount, setPendingQueueCount] = React.useState(0);
  const [savingState, setSavingState] = React.useState<'idle' | 'saving' | 'saved' | 'queued'>(
    'idle'
  );

  // UI toggles
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [calculatorOpen, setCalculatorOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const autoSubmitTriggeredRef = React.useRef(false);
  const hiddenStartMsRef = React.useRef<number | null>(null);
  const saveTimerRef = React.useRef<number | null>(null);

  const loadQuizOverview = React.useCallback(async () => {
    if (!quizId || !actor) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const info = await attemptApi.getQuizInfo(quizId);
      setQuizInfo(info);
      setClockOffsetMs(info.serverNowMs - Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load quiz instructions.');
    } finally {
      setLoading(false);
    }
  }, [quizId, actor]);

  React.useEffect(() => {
    if (!authLoading) {
      void loadQuizOverview();
    }
  }, [authLoading, loadQuizOverview]);

  const flushQueueForAttempt = React.useCallback(async (attemptId: string) => {
    try {
      setSavingState('saving');
      const res = await flushAttemptQueue(attemptId, async (items) => {
        await attemptApi.saveAnswers(attemptId, items);
      });
      setPendingQueueCount(res.remainingCount);
      setSavingState(res.remainingCount === 0 ? 'saved' : 'queued');
    } catch {
      const count = await countPendingAttemptAnswers(attemptId);
      setPendingQueueCount(count);
      setSavingState('queued');
    }
  }, []);

  async function hydrateActiveSession(data: AttemptSessionResponse) {
    setClockOffsetMs(data.serverNowMs - Date.now());
    const initialAnswers: Record<string, SubmittedAnswerValue | null> = {};
    for (const ans of data.answers) {
      initialAnswers[ans.questionVersionId] = ans.answer;
    }

    // Merge any unsynced local IndexedDB answers on top
    const localPending = await getPendingAttemptAnswers(data.attempt.id);
    for (const rec of localPending) {
      initialAnswers[rec.questionVersionId] = rec.answer;
    }

    setAnswersMap(initialAnswers);
    setPendingQueueCount(localPending.length);

    if (data.attempt.status !== 'in_progress') {
      const res = await attemptApi.getResults(data.attempt.id);
      setResults(res);
      setSession(null);
      return;
    }

    setSession(data);
    setResults(null);
    setCurrentIndex(0);
    autoSubmitTriggeredRef.current = false;

    if (localPending.length > 0 && navigator.onLine) {
      void flushQueueForAttempt(data.attempt.id);
    }
  }

  async function handleStartOrResume() {
    if (!quizId) return;
    setError(null);
    setLoading(true);
    try {
      const data = await attemptApi.startAttempt({
        quizId,
        passcode: passcode.trim() || undefined,
        identifier: identifier.trim() || undefined,
      });

      if (data.quiz.config.requireFullscreen && document.documentElement.requestFullscreen) {
        try {
          await document.documentElement.requestFullscreen();
        } catch {
          // Non-blocking: browsers may deny fullscreen without direct gesture or policy.
        }
      }

      await hydrateActiveSession(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start assessment.');
    } finally {
      setLoading(false);
    }
  }

  const handleSubmit = React.useCallback(
    async (isAutoSubmit = false) => {
      if (!session || submitting) return;
      setSubmitting(true);
      setError(null);
      const attemptId = session.attempt.id;

      try {
        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }

        const pending = await getPendingAttemptAnswers(attemptId);
        const finalPayload =
          pending.length > 0
            ? pending.map((p) => ({
                questionVersionId: p.questionVersionId,
                answer: p.answer,
              }))
            : undefined;

        await attemptApi.submitAttempt(attemptId, finalPayload);
        await clearAttemptQueue(attemptId);
        const res = await attemptApi.getResults(attemptId);
        setResults(res);
        setSession(null);
      } catch (err) {
        if (isAutoSubmit) {
          setError(
            'Time expired while offline or disconnected. Reconnect and click Submit to finalize.'
          );
        } else {
          setError(err instanceof Error ? err.message : 'Submission failed.');
        }
      } finally {
        setSubmitting(false);
      }
    },
    [session, submitting]
  );

  // Server clock-offset countdown timer
  React.useEffect(() => {
    if (!session || !session.serverDeadlineAt) {
      setRemainingMs(null);
      return;
    }
    const deadlineMs = Date.parse(session.serverDeadlineAt);
    const update = () => {
      const serverNow = Date.now() + clockOffsetMs;
      const rem = deadlineMs - serverNow;
      setRemainingMs(rem);
      if (rem <= 0 && !autoSubmitTriggeredRef.current) {
        autoSubmitTriggeredRef.current = true;
        void handleSubmit(true);
      }
    };
    update();
    const id = window.setInterval(update, 500);
    return () => window.clearInterval(id);
  }, [session, clockOffsetMs, handleSubmit]);

  // Online/offline listeners + auto-flush IndexedDB queue on reconnect
  React.useEffect(() => {
    if (!session) return;
    const attemptId = session.attempt.id;

    const onOnline = () => {
      setIsOnline(true);
      void attemptApi.logActivity(attemptId, { eventType: 'reconnected' }).catch(() => {});
      void flushQueueForAttempt(attemptId);
    };

    const onOffline = () => {
      setIsOnline(false);
      setSavingState('queued');
      void attemptApi
        .logActivity(attemptId, { eventType: 'offline_queued' })
        .catch(() => {});
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [session, flushQueueForAttempt]);

  // Non-blocking visibilitychange + fullscreenchange advisory telemetry
  React.useEffect(() => {
    if (!session) return;
    const attemptId = session.attempt.id;

    const onVisibilityChange = () => {
      if (document.hidden) {
        hiddenStartMsRef.current = Date.now();
        void attemptApi
          .logActivity(attemptId, { eventType: 'visibility_hidden' })
          .catch(() => {});
      } else {
        const durationMs =
          hiddenStartMsRef.current !== null ? Date.now() - hiddenStartMsRef.current : null;
        hiddenStartMsRef.current = null;
        void attemptApi
          .logActivity(attemptId, { eventType: 'visibility_visible', durationMs })
          .catch(() => {});
      }
    };

    const onFullscreenChange = () => {
      if (!document.fullscreenElement && session.quiz.config.requireFullscreen) {
        void attemptApi
          .logActivity(attemptId, { eventType: 'fullscreen_exit' })
          .catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, [session]);

  function handleAnswerChange(qvid: string, value: SubmittedAnswerValue | null) {
    if (!session) return;
    const attemptId = session.attempt.id;
    setAnswersMap((prev) => ({ ...prev, [qvid]: value }));
    setSavingState('saving');

    void enqueueAttemptAnswer(attemptId, qvid, value).then(async () => {
      const cnt = await countPendingAttemptAnswers(attemptId);
      setPendingQueueCount(cnt);

      if (!navigator.onLine) {
        setSavingState('queued');
        return;
      }

      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        void flushQueueForAttempt(attemptId);
      }, 350);
    });
  }

  function toggleMarkForReview(qvid: string) {
    setMarkedSet((prev) => {
      const next = new Set(prev);
      if (next.has(qvid)) next.delete(qvid);
      else next.add(qvid);
      return next;
    });
  }

  if (authLoading || loading) {
    return (
      <div className="max-w-3xl mx-auto space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-56 w-full rounded-xl" />
      </div>
    );
  }

  if (!actor) {
    return (
      <Card className="max-w-lg mx-auto">
        <CardHeader>
          <CardTitle>Sign In or Enter Join Code</CardTitle>
          <CardDescription>
            Authenticate with your account or enter a quiz join code to begin this
            assessment.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Link to="/join">
            <Button>Join with Code</Button>
          </Link>
          <Link to="/login">
            <Button variant="outline">Account Sign In</Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  // Results View (Gated or Released)
  if (results) {
    return (
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {results.quizTitle}
            </h1>
            <p className="text-sm text-slate-600">
              Attempt status:{' '}
              <span className="capitalize font-medium">
                {results.attempt.status.replace('_', ' ')}
              </span>
            </p>
          </div>
          <Link to="/">
            <Button variant="outline" size="sm">
              Back to Dashboard
            </Button>
          </Link>
        </div>

        {!results.resultsReleased ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Lock className="h-5 w-5 text-indigo-600" />
                Submission Recorded — Results Gated
              </CardTitle>
              <CardDescription>
                {results.releaseMode === 'after_close'
                  ? `Scores and explanations will be released once the exam window closes${results.endsAt ? ` (${new Date(results.endsAt).toLocaleString()})` : ''}.`
                  : 'Your instructor will release scores and answer explanations manually.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                Submitted at{' '}
                <strong>
                  {results.attempt.submittedAt
                    ? new Date(results.attempt.submittedAt).toLocaleString()
                    : 'just now'}
                </strong>
                .
              </div>
              <Button
                variant="outline"
                onClick={async () => {
                  const refreshed = await attemptApi.getResults(results.attempt.id);
                  setResults(refreshed);
                }}
              >
                <RefreshCw className="h-4 w-4" />
                Check Release Status
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Assessment Results</CardTitle>
                <CardDescription>
                  Deterministic server-side grading summary
                </CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-lg border border-slate-200 p-3">
                  <p className="text-xs text-slate-500">Score</p>
                  <p className="text-xl font-bold text-slate-900 tabular-nums">
                    {results.attempt.score ?? 0} / {results.attempt.maxScore ?? 0}
                  </p>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
                  <p className="text-xs text-emerald-700">Correct</p>
                  <p className="text-xl font-bold text-emerald-900 tabular-nums">
                    {results.attempt.correctCount}
                  </p>
                </div>
                <div className="rounded-lg border border-rose-200 bg-rose-50/50 p-3">
                  <p className="text-xs text-rose-700">Incorrect</p>
                  <p className="text-xl font-bold text-rose-900 tabular-nums">
                    {results.attempt.incorrectCount}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs text-slate-500">Unanswered</p>
                  <p className="text-xl font-bold text-slate-800 tabular-nums">
                    {results.attempt.unansweredCount}
                  </p>
                </div>
              </CardContent>
            </Card>

            {results.badges.length > 0 ? (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Award className="h-4 w-4 text-indigo-600" />
                    Earned Badges
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-2">
                  {results.badges.map((b) => (
                    <Badge key={b.id} variant="indigo" className="py-1 px-3">
                      {b.title}
                    </Badge>
                  ))}
                </CardContent>
              </Card>
            ) : null}

            <div className="space-y-3">
              {(results.breakdown ?? []).map((item, idx) => (
                <Card key={item.questionVersionId}>
                  <CardHeader className="pb-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline">Q{idx + 1}</Badge>
                        <Badge variant={item.isCorrect ? 'success' : 'danger'}>
                          {item.isCorrect ? 'Correct' : 'Incorrect / Review'}
                        </Badge>
                      </div>
                      <span className="text-xs font-semibold text-slate-700 tabular-nums">
                        {item.effectiveMarks} / {item.marks} marks
                        {item.manualOverride !== null ? ' (Manual override)' : ''}
                      </span>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm">
                    <MathText content={item.stemMd} />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                        <span className="block text-slate-500 mb-0.5">Your Answer</span>
                        <span className="font-medium text-slate-900">
                          {formatAnswerPreview(item.submittedAnswer)}
                        </span>
                      </div>
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5">
                        <span className="block text-emerald-700 mb-0.5">
                          Accepted Answer
                        </span>
                        <span className="font-medium text-emerald-950">
                          {item.answerKey?.type === 'single_mcq'
                            ? `Option ${item.answerKey.correctOptionId.toUpperCase()}`
                            : item.answerKey?.type === 'multi_mcq'
                              ? item.answerKey.correctOptionIds
                                  .map((id) => id.toUpperCase())
                                  .join(', ')
                              : item.answerKey?.type === 'true_false'
                                ? item.answerKey.correctBoolean
                                  ? 'True'
                                  : 'False'
                                : item.answerKey?.type === 'short_answer'
                                  ? item.answerKey.acceptedAnswers.join(' | ')
                                  : item.answerKey?.type === 'numeric'
                                    ? `${item.answerKey.targetValue} ± ${item.answerKey.tolerance}${item.answerKey.unit ? ` ${item.answerKey.unit}` : ''}`
                                    : 'Manual review'}
                        </span>
                      </div>
                    </div>

                    {item.explanationMd ? (
                      <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3">
                        <p className="text-xs font-semibold text-indigo-900 mb-1">
                          Explanation
                        </p>
                        <MathText content={item.explanationMd} className="text-xs" />
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              ))}
            </div>
          </>
        )}
      </div>
    );
  }

  // Active Exam Runner
  if (session) {
    const questions = session.questions;
    const currentQ: PublicQuizQuestion | undefined = questions[currentIndex];
    const currentAns = currentQ ? answersMap[currentQ.questionVersionId] ?? null : null;
    const isUrgent = remainingMs !== null && remainingMs < 60_000;
    const canNavigate = session.quiz.config.allowNavigation;

    return (
      <div className="max-w-6xl mx-auto space-y-4 pb-16">
        {/* Top Sticky Runner Bar */}
        <div className="sticky top-15 z-20 rounded-xl border border-slate-200 bg-white/95 backdrop-blur-xs px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-xs">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900">
              {session.quiz.title}
            </p>
            <p className="text-xs text-slate-500 tabular-nums">
              Question {currentIndex + 1} of {questions.length}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Sync & Offline Status */}
            <Badge
              variant={
                !isOnline || pendingQueueCount > 0
                  ? 'warning'
                  : savingState === 'saved'
                    ? 'success'
                    : 'outline'
              }
              className="tabular-nums"
            >
              {!isOnline ? (
                <>
                  <CloudOff className="h-3 w-3" />
                  Offline ({pendingQueueCount} queued)
                </>
              ) : pendingQueueCount > 0 || savingState === 'saving' ? (
                <>Saving ({pendingQueueCount})...</>
              ) : (
                <>
                  <Wifi className="h-3 w-3" />
                  Saved
                </>
              )}
            </Badge>

            {remainingMs !== null ? (
              <Badge
                variant={isUrgent ? 'danger' : 'navy'}
                className="font-mono text-xs py-1 px-2.5 tabular-nums"
              >
                <Clock className="h-3.5 w-3.5" />
                {formatCountdown(remainingMs)}
              </Badge>
            ) : null}

            {session.quiz.config.showCalculator ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCalculatorOpen((o) => !o)}
              >
                <Calculator className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Calc</span>
              </Button>
            ) : null}

            {session.quiz.config.requireFullscreen && !document.fullscreenElement ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void document.documentElement.requestFullscreen?.().catch(() => {})}
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Fullscreen</span>
              </Button>
            ) : null}

            {canNavigate ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPaletteOpen((o) => !o)}
                className="lg:hidden"
              >
                <Grid className="h-3.5 w-3.5" />
                Palette
              </Button>
            ) : null}

            <Button
              size="sm"
              variant="primary"
              isLoading={submitting}
              onClick={() => void handleSubmit(false)}
            >
              <Send className="h-3.5 w-3.5" />
              Submit
            </Button>
          </div>
        </div>

        {error ? (
          <Alert variant="error" title="Action needed">
            {error}
          </Alert>
        ) : null}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Active Question Card */}
          <div className="lg:col-span-8 space-y-4">
            {currentQ ? (
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="indigo" className="tabular-nums">
                        Question {currentIndex + 1}
                      </Badge>
                      <Badge variant="outline" className="tabular-nums">
                        +{currentQ.marks}
                        {currentQ.negativeMarks > 0
                          ? ` / -${currentQ.negativeMarks}`
                          : ' marks'}
                      </Badge>
                    </div>

                    {session.quiz.config.allowMarkForReview ? (
                      <Button
                        variant={
                          markedSet.has(currentQ.questionVersionId)
                            ? 'secondary'
                            : 'outline'
                        }
                        size="sm"
                        onClick={() => toggleMarkForReview(currentQ.questionVersionId)}
                      >
                        <Bookmark className="h-3.5 w-3.5" />
                        {markedSet.has(currentQ.questionVersionId)
                          ? 'Marked'
                          : 'Mark for Review'}
                      </Button>
                    ) : null}
                  </div>
                </CardHeader>

                <CardContent className="space-y-4">
                  {currentQ.stimulusMd ? (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm">
                      <MathText content={currentQ.stimulusMd} />
                    </div>
                  ) : null}

                  {currentQ.cropAssetKey ? (
                    <div className="rounded-lg border border-slate-200 bg-white p-2 flex justify-center">
                      <img
                        src={`${getAttemptAssetBase()}/api/attempts/${encodeURIComponent(session.attempt.id)}/assets?key=${encodeURIComponent(currentQ.cropAssetKey)}`}
                        alt="Question diagram"
                        className="max-h-72 object-contain rounded"
                      />
                    </div>
                  ) : null}

                  <MathText content={currentQ.stemMd} className="text-base" />

                  {/* Single MCQ */}
                  {currentQ.type === 'single_mcq' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" role="radiogroup">
                      {currentQ.options.map((opt, oIdx) => {
                        const checked =
                          currentAns?.type === 'single_mcq' &&
                          currentAns.optionId === opt.id;
                        const badgeColors = [
                          'bg-blue-600 text-white border-blue-600',
                          'bg-teal-600 text-white border-teal-600',
                          'bg-amber-500 text-white border-amber-500',
                          'bg-rose-600 text-white border-rose-600',
                        ];
                        const chosenRings = [
                          'border-blue-600 bg-blue-50 text-blue-950 shadow-[0_3px_0_0_#2563eb]',
                          'border-teal-600 bg-teal-50 text-teal-950 shadow-[0_3px_0_0_#0d9488]',
                          'border-amber-500 bg-amber-50 text-amber-950 shadow-[0_3px_0_0_#d97706]',
                          'border-rose-600 bg-rose-50 text-rose-950 shadow-[0_3px_0_0_#e11d48]',
                        ];
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={checked}
                            onClick={() =>
                              handleAnswerChange(currentQ.questionVersionId, {
                                type: 'single_mcq',
                                optionId: opt.id,
                              })
                            }
                            className={`w-full min-h-14 flex items-center gap-3 rounded-2xl border-2 px-4 py-3.5 text-left transition-all cursor-pointer ${
                              checked
                                ? chosenRings[oIdx % chosenRings.length]
                                : 'border-violet-200 bg-white hover:border-violet-400 hover:bg-violet-50/40 shadow-[0_2px_0_0_#ede9fe]'
                            }`}
                          >
                            <span
                              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border text-xs font-extrabold ${
                                badgeColors[oIdx % badgeColors.length]
                              }`}
                            >
                              <ShapeMarker index={oIdx} className="h-3.5 w-3.5" />
                            </span>
                            <div className="min-w-0 flex-1 text-sm font-medium">
                              <MathText content={opt.textMd} inline />
                            </div>
                          </button>
                        );
                      })}
                      {currentAns ? (
                        <div className="sm:col-span-2">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              handleAnswerChange(currentQ.questionVersionId, null)
                            }
                          >
                            Clear selection
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Multi MCQ */}
                  {currentQ.type === 'multi_mcq' ? (
                    <div className="space-y-2.5">
                      <p className="text-xs text-slate-500">
                        Select all options that apply.
                      </p>
                      {currentQ.options.map((opt, oIdx) => {
                        const selectedList =
                          currentAns?.type === 'multi_mcq' ? currentAns.optionIds : [];
                        const checked = selectedList.includes(opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            onClick={() => {
                              const nextIds = checked
                                ? selectedList.filter((id) => id !== opt.id)
                                : [...selectedList, opt.id];
                              handleAnswerChange(
                                currentQ.questionVersionId,
                                nextIds.length > 0
                                  ? { type: 'multi_mcq', optionIds: nextIds }
                                  : null
                              );
                            }}
                            className={`w-full min-h-12 flex items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors cursor-pointer ${
                              checked
                                ? 'border-indigo-600 bg-indigo-50/70 text-indigo-950'
                                : 'border-slate-200 bg-white hover:bg-slate-50'
                            }`}
                          >
                            <span
                              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border text-xs font-semibold ${
                                checked
                                  ? 'border-indigo-600 bg-indigo-600 text-white'
                                  : 'border-slate-300 text-slate-700'
                              }`}
                            >
                              {String.fromCharCode(65 + oIdx)}
                            </span>
                            <div className="min-w-0 flex-1 text-sm">
                              <MathText content={opt.textMd} inline />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  {/* True / False */}
                  {currentQ.type === 'true_false' ? (
                    <div className="grid grid-cols-2 gap-3">
                      {[true, false].map((val) => {
                        const checked =
                          currentAns?.type === 'true_false' && currentAns.value === val;
                        return (
                          <button
                            key={String(val)}
                            type="button"
                            onClick={() =>
                              handleAnswerChange(currentQ.questionVersionId, {
                                type: 'true_false',
                                value: val,
                              })
                            }
                            className={`min-h-12 rounded-xl border px-4 py-3 text-sm font-semibold transition-colors cursor-pointer ${
                              checked
                                ? 'border-indigo-600 bg-indigo-50/70 text-indigo-950'
                                : 'border-slate-200 bg-white hover:bg-slate-50'
                            }`}
                          >
                            {val ? 'True' : 'False'}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  {/* Short Answer */}
                  {currentQ.type === 'short_answer' ? (
                    <div>
                      <Label htmlFor="runner-short-answer">Your Answer</Label>
                      <Input
                        id="runner-short-answer"
                        placeholder="Type your response..."
                        value={currentAns?.type === 'short_answer' ? currentAns.text : ''}
                        onChange={(e) => {
                          const text = e.target.value;
                          handleAnswerChange(
                            currentQ.questionVersionId,
                            text.length > 0 ? { type: 'short_answer', text } : null
                          );
                        }}
                        className="h-11"
                      />
                    </div>
                  ) : null}

                  {/* Numeric */}
                  {currentQ.type === 'numeric' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <Label htmlFor="runner-num-val">Numeric Value</Label>
                        <Input
                          id="runner-num-val"
                          type="number"
                          step="any"
                          placeholder="Enter numeric value..."
                          value={
                            currentAns?.type === 'numeric'
                              ? String(currentAns.value)
                              : ''
                          }
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (!raw.trim()) {
                              handleAnswerChange(currentQ.questionVersionId, null);
                              return;
                            }
                            const num = Number(raw);
                            if (Number.isFinite(num)) {
                              handleAnswerChange(currentQ.questionVersionId, {
                                type: 'numeric',
                                value: num,
                                unit:
                                  currentAns?.type === 'numeric'
                                    ? currentAns.unit
                                    : undefined,
                              });
                            }
                          }}
                          className="h-11 font-mono"
                        />
                      </div>
                      <div>
                        <Label htmlFor="runner-num-unit">Unit (if applicable)</Label>
                        <Input
                          id="runner-num-unit"
                          placeholder="e.g. m/s, kg"
                          value={
                            currentAns?.type === 'numeric'
                              ? (currentAns.unit ?? '')
                              : ''
                          }
                          onChange={(e) => {
                            if (currentAns?.type !== 'numeric') return;
                            handleAnswerChange(currentQ.questionVersionId, {
                              ...currentAns,
                              unit: e.target.value || null,
                            });
                          }}
                          className="h-11"
                        />
                      </div>
                    </div>
                  ) : null}

                  {/* Bottom Prev / Next Controls */}
                  <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                    <Button
                      variant="outline"
                      disabled={!canNavigate || currentIndex === 0}
                      onClick={() => {
                        setCurrentIndex((i) => Math.max(0, i - 1));
                        void flushQueueForAttempt(session.attempt.id);
                      }}
                    >
                      <ChevronLeft className="h-4 w-4" />
                      Previous
                    </Button>

                    {currentIndex < questions.length - 1 ? (
                      <Button
                        onClick={() => {
                          setCurrentIndex((i) => Math.min(questions.length - 1, i + 1));
                          void flushQueueForAttempt(session.attempt.id);
                        }}
                      >
                        Next
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    ) : (
                      <Button
                        isLoading={submitting}
                        onClick={() => void handleSubmit(false)}
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        Finish &amp; Submit
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ) : null}
          </div>

          {/* Question Palette (Desktop + Mobile Drawer) */}
          {canNavigate ? (
            <div
              className={`lg:col-span-4 ${paletteOpen ? 'block' : 'hidden lg:block'}`}
            >
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Question Navigator</CardTitle>
                  <CardDescription className="text-xs">
                    Jump between questions or check review flags.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-5 gap-2">
                    {questions.map((q, idx) => {
                      const answered = Boolean(answersMap[q.questionVersionId]);
                      const marked = markedSet.has(q.questionVersionId);
                      const isCurrent = idx === currentIndex;
                      return (
                        <button
                          key={q.questionVersionId}
                          type="button"
                          onClick={() => {
                            setCurrentIndex(idx);
                            setPaletteOpen(false);
                          }}
                          className={`relative h-10 rounded-lg border text-xs font-semibold tabular-nums cursor-pointer transition-colors ${
                            isCurrent
                              ? 'border-indigo-600 bg-indigo-600 text-white'
                              : answered
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {idx + 1}
                          {marked ? (
                            <Flag className="h-2.5 w-2.5 text-amber-500 absolute top-1 right-1 fill-amber-500" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap gap-3 text-[11px] text-slate-600 pt-1 border-t border-slate-100">
                    <span className="flex items-center gap-1">
                      <span className="h-2.5 w-2.5 rounded bg-indigo-600 inline-block" />
                      Current
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-2.5 w-2.5 rounded bg-emerald-200 inline-block" />
                      Answered
                    </span>
                    <span className="flex items-center gap-1">
                      <Flag className="h-2.5 w-2.5 text-amber-500 fill-amber-500" />
                      Marked
                    </span>
                  </div>
                </CardContent>
              </Card>
            </div>
          ) : null}
        </div>

        {calculatorOpen ? (
          <CalculatorWidget onClose={() => setCalculatorOpen(false)} />
        ) : null}
      </div>
    );
  }

  // Pre-start Instructions Screen
  const quiz = quizInfo?.quiz;

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      {error ? (
        <Alert variant="error" title="Could not load assessment">
          {error}
        </Alert>
      ) : null}

      {quiz ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-xl">{quiz.title}</CardTitle>
              <Badge variant="indigo" className="capitalize">
                {quiz.mode}
              </Badge>
            </div>
            {quiz.description ? (
              <CardDescription>{quiz.description}</CardDescription>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
              <div className="rounded-lg border border-slate-200 p-3">
                <span className="block text-xs text-slate-500">Questions</span>
                <span className="font-semibold text-slate-900 tabular-nums">
                  {quiz.questionCount}
                </span>
              </div>
              <div className="rounded-lg border border-slate-200 p-3">
                <span className="block text-xs text-slate-500">Time Limit</span>
                <span className="font-semibold text-slate-900 tabular-nums">
                  {quiz.durationSec
                    ? `${Math.round(quiz.durationSec / 60)} min`
                    : 'Untimed'}
                </span>
              </div>
              <div className="rounded-lg border border-slate-200 p-3">
                <span className="block text-xs text-slate-500">Results</span>
                <span className="font-semibold text-slate-900 capitalize">
                  {quiz.resultsReleaseMode.replace('_', ' ')}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5 text-xs text-slate-700">
              <p className="font-semibold text-slate-900">Assessment Guidelines</p>
              <ul className="list-disc pl-4 space-y-1">
                <li>
                  Your answers are buffered offline in IndexedDB and synced automatically on
                  reconnect.
                </li>
                <li>
                  {quiz.config.allowNavigation
                    ? 'You can navigate freely between questions and mark items for review.'
                    : 'Linear mode: answer questions in sequence.'}
                </li>
                {quiz.config.requireFullscreen ? (
                  <li>
                    Fullscreen mode is recommended during this assessment; window switches are
                    logged as advisory telemetry.
                  </li>
                ) : null}
              </ul>
            </div>

            {!quizInfo.activeAttempt &&
            !actor.isGuest &&
            quiz.accessMode === 'passcode' ? (
              <div>
                <Label htmlFor="start-passcode">Quiz Passcode</Label>
                <Input
                  id="start-passcode"
                  type="password"
                  placeholder="Enter passcode from instructor"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                />
              </div>
            ) : null}

            {!quizInfo.activeAttempt &&
            !actor.isGuest &&
            quiz.accessMode === 'roster_verified' ? (
              <div>
                <Label htmlFor="start-roster-id">
                  Roster Identifier (if different from {actor.email})
                </Label>
                <Input
                  id="start-roster-id"
                  placeholder={actor.email ?? 'Student ID or email'}
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                />
              </div>
            ) : null}

            <Button
              size="lg"
              className="w-full"
              onClick={() => void handleStartOrResume()}
            >
              {quizInfo.activeAttempt ? 'Resume Active Attempt' : 'Start Assessment'}
            </Button>

            {quizInfo.previousAttempts.length > 0 ? (
              <div className="border-t border-slate-200 pt-4 space-y-2">
                <p className="text-xs font-semibold text-slate-700">
                  Your Previous Attempts
                </p>
                {quizInfo.previousAttempts.map((prev) => (
                  <div
                    key={prev.id}
                    className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="capitalize font-medium">
                        {prev.status.replace('_', ' ')}
                      </span>
                      {' · '}
                      <span className="text-slate-500">
                        {new Date(prev.startedAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {quizInfo.resultsReleased ? (
                        <Badge variant="indigo" className="tabular-nums">
                          {prev.score ?? 0} / {prev.maxScore ?? 0}
                        </Badge>
                      ) : (
                        <Badge variant="outline">Results gated</Badge>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          const r = await attemptApi.getResults(prev.id);
                          setResults(r);
                        }}
                      >
                        View
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

export default AttemptPage;
