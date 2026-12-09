import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  Ban,
  CheckCircle2,
  Clock,
  Loader2,
  PauseCircle,
  Send,
  Trophy,
  Users,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import type {
  AnswerKey,
  LiveRoomStatus,
  SubmittedAnswerValue,
} from '@quizpilot/shared';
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
  Label,
} from '../../components/ui/index.js';
import { cn } from '../../lib/cn.js';
import { liveAssetUrl, type LiveStateResponse } from './api.js';
import { LeaderboardPanel } from './LeaderboardPanel.js';
import type { UseLiveSocketResult } from './useLiveSocket.js';

export interface ParticipantRunnerProps {
  quizMeta: LiveStateResponse['quiz'];
  socket: UseLiveSocketResult;
  initialDisplayName: string;
  onDisplayNameChange: (name: string) => void;
}

function formatMs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function describeCorrectAnswer(key: AnswerKey | null, options: Array<{ id: string; textMd: string }>): string {
  if (!key) return 'Graded manually by instructor';
  switch (key.type) {
    case 'single_mcq': {
      const idx = options.findIndex((o) => o.id === key.correctOptionId);
      const opt = options[idx];
      return idx >= 0 && opt
        ? `${String.fromCharCode(65 + idx)} — ${opt.textMd}`
        : key.correctOptionId;
    }
    case 'multi_mcq': {
      return key.correctOptionIds
        .map((id) => {
          const idx = options.findIndex((o) => o.id === id);
          return idx >= 0 ? String.fromCharCode(65 + idx) : id;
        })
        .join(', ');
    }
    case 'true_false':
      return key.correctBoolean ? 'True' : 'False';
    case 'short_answer':
      return key.acceptedAnswers.join(' / ');
    case 'numeric':
      return `${key.targetValue}${key.tolerance > 0 ? ` (±${key.tolerance})` : ''}${key.unit ? ` ${key.unit}` : ''}`;
  }
}

export function ParticipantRunner({
  quizMeta,
  socket,
  initialDisplayName,
  onDisplayNameChange,
}: ParticipantRunnerProps): React.ReactElement {
  const [nameInput, setNameInput] = React.useState(initialDisplayName);
  const [singleChoice, setSingleChoice] = React.useState<string>('');
  const [multiChoices, setMultiChoices] = React.useState<string[]>([]);
  const [boolChoice, setBoolChoice] = React.useState<boolean | null>(null);
  const [textChoice, setTextChoice] = React.useState('');
  const [numChoice, setNumChoice] = React.useState('');
  const [unitChoice, setUnitChoice] = React.useState('');
  const [remainingMs, setRemainingMs] = React.useState(0);

  const status: LiveRoomStatus = socket.roomState?.status ?? 'lobby';
  const question = socket.currentQuestion?.question ?? null;
  const currentIndex = socket.currentQuestion?.currentIndex ?? socket.roomState?.currentIndex ?? -1;
  const totalQuestions =
    socket.currentQuestion?.totalQuestions ?? socket.roomState?.totalQuestions ?? 0;
  const phaseDeadlineMs =
    socket.currentQuestion?.phaseDeadlineMs ?? socket.roomState?.phaseDeadlineMs ?? null;

  // Reset local draft inputs whenever a new question pushes
  React.useEffect(() => {
    setSingleChoice('');
    setMultiChoices([]);
    setBoolChoice(null);
    setTextChoice('');
    setNumChoice('');
    setUnitChoice('');
  }, [question?.questionVersionId]);

  React.useEffect(() => {
    if (status === 'paused') {
      setRemainingMs(socket.pausedRemainingMs ?? 0);
      return;
    }
    if (status !== 'question_active' || phaseDeadlineMs === null) {
      setRemainingMs(0);
      return;
    }
    const tick = () => {
      const serverNow = Date.now() + socket.clockOffsetMs;
      setRemainingMs(Math.max(0, phaseDeadlineMs - serverNow));
    };
    tick();
    const id = window.setInterval(tick, 150);
    return () => window.clearInterval(id);
  }, [status, phaseDeadlineMs, socket.pausedRemainingMs, socket.clockOffsetMs]);

  if (socket.kickedInfo) {
    return (
      <div className="max-w-lg mx-auto py-8">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2 text-rose-700">
              <Ban className="h-5 w-5" aria-hidden="true" />
              <CardTitle>
                {socket.kickedInfo.banned ? 'Removed & Banned' : 'Removed from Session'}
              </CardTitle>
            </div>
            <CardDescription>{socket.kickedInfo.reason}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            {!socket.kickedInfo.banned ? (
              <Button variant="primary" onClick={socket.reconnectNow}>
                Rejoin Session
              </Button>
            ) : null}
            <Link to="/join">
              <Button variant="outline">Back to Join Code</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const isLocked =
    socket.submission !== null &&
    question !== null &&
    socket.submission.questionVersionId === question.questionVersionId &&
    (socket.submission.status === 'optimistic' || socket.submission.status === 'accepted');

  const canSubmit =
    status === 'question_active' &&
    question !== null &&
    !isLocked &&
    remainingMs > 0;

  function handleAnswerSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!question || !canSubmit) return;

    let payload: SubmittedAnswerValue | null = null;
    if (question.type === 'single_mcq' && singleChoice) {
      payload = { type: 'single_mcq', optionId: singleChoice };
    } else if (question.type === 'multi_mcq' && multiChoices.length > 0) {
      payload = { type: 'multi_mcq', optionIds: multiChoices };
    } else if (question.type === 'true_false' && boolChoice !== null) {
      payload = { type: 'true_false', value: boolChoice };
    } else if (question.type === 'short_answer' && textChoice.trim()) {
      payload = { type: 'short_answer', text: textChoice.trim() };
    } else if (question.type === 'numeric' && numChoice.trim() !== '') {
      const parsed = Number(numChoice);
      if (Number.isFinite(parsed)) {
        payload = {
          type: 'numeric',
          value: parsed,
          unit: unitChoice.trim() || undefined,
        };
      }
    }

    if (!payload) return;
    socket.submitAnswer(question.questionVersionId, payload);
  }

  function handleNameUpdateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = nameInput.trim();
    if (!cleaned) return;
    onDisplayNameChange(cleaned);
    socket.joinWithDisplayName(cleaned);
  }

  const totalResponses = socket.review
    ? Object.values(socket.review.optionCounts).reduce((a, b) => a + b, 0)
    : 0;

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      {/* Compact Sticky Runner Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="min-w-0">
          <h1 className="truncate text-base sm:text-lg font-semibold text-slate-900">
            {quizMeta.title}
          </h1>
          <p className="text-xs text-slate-600">
            Code <span className="font-mono font-semibold">{quizMeta.joinCode}</span>
            {totalQuestions > 0 && currentIndex >= 0
              ? ` · Q${currentIndex + 1}/${totalQuestions}`
              : ''}
            {socket.selfScore !== null ? ` · ${socket.selfScore} pts` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Badge
            variant={
              socket.connectionStatus === 'connected'
                ? 'success'
                : socket.connectionStatus === 'reconnecting'
                  ? 'warning'
                  : 'outline'
            }
          >
            {socket.connectionStatus === 'connected' ? (
              <Wifi className="h-3 w-3" aria-hidden="true" />
            ) : (
              <WifiOff className="h-3 w-3" aria-hidden="true" />
            )}
            {socket.connectionStatus === 'connected'
              ? 'Connected'
              : socket.connectionStatus === 'reconnecting'
                ? `Reconnecting (#${socket.reconnectAttempt})`
                : socket.connectionStatus}
          </Badge>
        </div>
      </div>

      {socket.connectionStatus === 'reconnecting' ? (
        <Alert variant="warning" title="Reconnecting to live room">
          Your connection dropped. Retrying automatically with backoff — any pending answer will sync on reconnect.
        </Alert>
      ) : null}

      {socket.errorMessage ? (
        <Alert variant="error" title="Session notice">
          <div className="space-y-3">
            <p>{socket.errorMessage}</p>
            {socket.errorCode === 'PROFANITY_DETECTED' ? (
              <form onSubmit={handleNameUpdateSubmit} className="flex flex-col sm:flex-row gap-2">
                <Input
                  required
                  maxLength={48}
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="Enter a clean display name"
                />
                <Button type="submit" size="sm" variant="primary">
                  Update Name &amp; Join
                </Button>
              </form>
            ) : null}
          </div>
        </Alert>
      ) : null}

      {/* Waiting Lobby */}
      {status === 'lobby' ? (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <CardTitle>Waiting Lobby</CardTitle>
              <Badge variant="indigo" className="tabular-nums">
                <Users className="h-3 w-3" aria-hidden="true" />
                {socket.participantCount} joined
              </Badge>
            </div>
            <CardDescription>
              You are checked in as <strong className="text-slate-900">{initialDisplayName}</strong>. The first question will appear automatically when the host starts.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-2.5 rounded-lg border border-indigo-200 bg-indigo-50/60 px-3.5 py-3 text-sm text-indigo-950">
              <Loader2 className="h-4 w-4 animate-spin shrink-0 text-indigo-600" aria-hidden="true" />
              <span>Waiting for host to start the quiz...</span>
            </div>

            {socket.lobby.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {socket.lobby.slice(0, 30).map((p) => (
                  <Badge key={p.participantId} variant={p.isConnected ? 'outline' : 'default'}>
                    {p.displayName}
                  </Badge>
                ))}
                {socket.lobby.length > 30 ? (
                  <Badge variant="default">+{socket.lobby.length - 30} more</Badge>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {/* Active Question / Pause Overlay */}
      {(status === 'question_active' || status === 'paused') && question ? (
        <div className="relative">
          <Card>
            <CardHeader className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <Badge variant="indigo" className="tabular-nums">
                  Question {currentIndex + 1} of {totalQuestions}
                </Badge>
                <div
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-semibold tabular-nums',
                    status === 'paused'
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : remainingMs <= 5000
                        ? 'border-rose-200 bg-rose-50 text-rose-900'
                        : 'border-slate-200 bg-slate-50 text-slate-900'
                  )}
                >
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatMs(remainingMs)}</span>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-5">
              {question.stimulusMd ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm">
                  <MathText content={question.stimulusMd} />
                </div>
              ) : null}

              {question.cropAssetKey || question.mediaAssetKey ? (
                <img
                  src={liveAssetUrl(
                    quizMeta.joinCode,
                    (question.cropAssetKey ?? question.mediaAssetKey)!
                  )}
                  alt="Question diagram"
                  className="max-h-72 w-full rounded-lg border border-slate-200 object-contain bg-white"
                />
              ) : null}

              <div className="text-base sm:text-lg font-medium text-slate-900">
                <MathText content={question.stemMd} />
              </div>

              <form onSubmit={handleAnswerSubmit} className="space-y-4">
                {question.type === 'single_mcq' ? (
                  <div className="space-y-2.5" role="radiogroup" aria-label="Answer options">
                    {question.options.map((opt, idx) => {
                      const selected = singleChoice === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={!canSubmit}
                          onClick={() => setSingleChoice(opt.id)}
                          className={cn(
                            'w-full min-h-[48px] flex items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm sm:text-base transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-75',
                            selected
                              ? 'border-indigo-600 bg-indigo-50 text-indigo-950 font-medium'
                              : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50'
                          )}
                        >
                          <span
                            className={cn(
                              'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-semibold',
                              selected
                                ? 'bg-indigo-600 text-white'
                                : 'bg-slate-100 text-slate-700'
                            )}
                          >
                            {String.fromCharCode(65 + idx)}
                          </span>
                          <span className="min-w-0 flex-1">
                            <MathText content={opt.textMd} inline />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {question.type === 'multi_mcq' ? (
                  <div className="space-y-2.5">
                    <p className="text-xs font-medium text-slate-600">
                      Select all options that apply
                    </p>
                    {question.options.map((opt, idx) => {
                      const selected = multiChoices.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={!canSubmit}
                          onClick={() =>
                            setMultiChoices((prev) =>
                              prev.includes(opt.id)
                                ? prev.filter((id) => id !== opt.id)
                                : [...prev, opt.id]
                            )
                          }
                          className={cn(
                            'w-full min-h-[48px] flex items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm sm:text-base transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-75',
                            selected
                              ? 'border-indigo-600 bg-indigo-50 text-indigo-950 font-medium'
                              : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50'
                          )}
                        >
                          <span
                            className={cn(
                              'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-semibold',
                              selected
                                ? 'bg-indigo-600 text-white'
                                : 'bg-slate-100 text-slate-700'
                            )}
                          >
                            {String.fromCharCode(65 + idx)}
                          </span>
                          <span className="min-w-0 flex-1">
                            <MathText content={opt.textMd} inline />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {question.type === 'true_false' ? (
                  <div className="grid grid-cols-2 gap-3">
                    {([true, false] as const).map((val) => {
                      const selected = boolChoice === val;
                      return (
                        <button
                          key={String(val)}
                          type="button"
                          disabled={!canSubmit}
                          onClick={() => setBoolChoice(val)}
                          className={cn(
                            'min-h-[56px] rounded-xl border px-4 py-3 text-base font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-75',
                            selected
                              ? 'border-indigo-600 bg-indigo-50 text-indigo-950'
                              : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                          )}
                        >
                          {val ? 'True' : 'False'}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {question.type === 'short_answer' ? (
                  <div>
                    <Label htmlFor="live-short-answer">Your Answer</Label>
                    <Input
                      id="live-short-answer"
                      disabled={!canSubmit}
                      value={textChoice}
                      onChange={(e) => setTextChoice(e.target.value)}
                      placeholder="Type your response..."
                      className="h-11 text-base"
                    />
                  </div>
                ) : null}

                {question.type === 'numeric' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <Label htmlFor="live-numeric-answer">Numeric Value</Label>
                      <Input
                        id="live-numeric-answer"
                        type="number"
                        step="any"
                        disabled={!canSubmit}
                        value={numChoice}
                        onChange={(e) => setNumChoice(e.target.value)}
                        placeholder="e.g. 3.14"
                        className="h-11 text-base tabular-nums"
                      />
                    </div>
                    <div>
                      <Label htmlFor="live-numeric-unit">Unit (optional)</Label>
                      <Input
                        id="live-numeric-unit"
                        disabled={!canSubmit}
                        value={unitChoice}
                        onChange={(e) => setUnitChoice(e.target.value)}
                        placeholder="e.g. m/s"
                        className="h-11 text-base"
                      />
                    </div>
                  </div>
                ) : null}

                {socket.submission &&
                socket.submission.questionVersionId === question.questionVersionId ? (
                  <Alert
                    variant={
                      socket.submission.status === 'accepted'
                        ? 'success'
                        : socket.submission.status === 'rejected'
                          ? 'error'
                          : 'info'
                    }
                    title={
                      socket.submission.status === 'accepted'
                        ? 'Answer locked'
                        : socket.submission.status === 'rejected'
                          ? 'Submission not accepted'
                          : 'Submitting answer...'
                    }
                  >
                    {socket.submission.status === 'accepted'
                      ? 'Your response has been recorded. Waiting for the host to reveal the answer.'
                      : socket.submission.status === 'rejected'
                        ? 'This submission could not be recorded (already submitted or time expired).'
                        : 'Confirming with the live room...'}
                  </Alert>
                ) : (
                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    disabled={!canSubmit}
                    className="w-full"
                  >
                    <Send className="h-4 w-4" />
                    {remainingMs <= 0 && status === 'question_active'
                      ? 'Time Expired'
                      : 'Lock In Answer'}
                  </Button>
                )}
              </form>
            </CardContent>
          </Card>

          {status === 'paused' ? (
            <div className="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-slate-900/70 backdrop-blur-xs p-6 text-center">
              <div className="max-w-sm rounded-xl bg-white p-6 shadow-lg space-y-2">
                <PauseCircle className="h-8 w-8 text-amber-600 mx-auto" aria-hidden="true" />
                <h2 className="text-lg font-semibold text-slate-900">Quiz Paused by Host</h2>
                <p className="text-sm text-slate-600">
                  Timer frozen at{' '}
                  <span className="font-semibold tabular-nums text-slate-900">
                    {formatMs(remainingMs)}
                  </span>
                  . Submissions will resume shortly.
                </p>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Reveal Breakdown */}
      {status === 'question_review' && socket.review ? (
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Question {currentIndex + 1} Results</CardTitle>
                {socket.selfRank !== null && socket.selfScore !== null ? (
                  <Badge variant="indigo" className="tabular-nums">
                    Rank #{socket.selfRank} · {socket.selfScore} pts
                  </Badge>
                ) : null}
              </div>
              <CardDescription>
                Correct Answer:{' '}
                <strong className="text-slate-900">
                  {describeCorrectAnswer(
                    socket.review.correctAnswer,
                    question?.options ?? []
                  )}
                </strong>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {question && question.options.length > 0 ? (
                <div className="space-y-2">
                  {question.options.map((opt, idx) => {
                    const count = socket.review?.optionCounts[opt.id] ?? 0;
                    const pct =
                      totalResponses > 0 ? Math.round((count / totalResponses) * 100) : 0;
                    const isCorrect =
                      socket.review?.correctAnswer?.type === 'single_mcq'
                        ? socket.review.correctAnswer.correctOptionId === opt.id
                        : socket.review?.correctAnswer?.type === 'multi_mcq'
                          ? socket.review.correctAnswer.correctOptionIds.includes(opt.id)
                          : false;

                    return (
                      <div
                        key={opt.id}
                        className={cn(
                          'rounded-lg border px-3.5 py-2.5 text-sm',
                          isCorrect
                            ? 'border-emerald-300 bg-emerald-50/70'
                            : 'border-slate-200 bg-white'
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {isCorrect ? (
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                            ) : (
                              <XCircle className="h-4 w-4 shrink-0 text-slate-300" aria-hidden="true" />
                            )}
                            <span className="font-semibold text-xs text-slate-600">
                              {String.fromCharCode(65 + idx)}.
                            </span>
                            <MathText content={opt.textMd} inline />
                          </div>
                          <span className="text-xs font-medium text-slate-700 tabular-nums shrink-0">
                            {count} ({pct}%)
                          </span>
                        </div>
                        <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={cn(
                              'h-full rounded-full',
                              isCorrect ? 'bg-emerald-600' : 'bg-indigo-600'
                            )}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {socket.review.explanationMd ? (
                <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3.5 text-sm">
                  <p className="font-semibold text-indigo-950 mb-1">Explanation</p>
                  <MathText content={socket.review.explanationMd} />
                </div>
              ) : null}
            </CardContent>
          </Card>

          <LeaderboardPanel
            leaderboard={socket.leaderboard}
            selfParticipantId={socket.roomState?.selfParticipantId ?? null}
            selfRank={socket.selfRank}
            selfScore={socket.selfScore}
          />
        </div>
      ) : null}

      {/* Quiz Ended */}
      {status === 'ended' ? (
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2 text-indigo-700">
                <Trophy className="h-5 w-5" aria-hidden="true" />
                <CardTitle>Live Quiz Completed</CardTitle>
              </div>
              <CardDescription>
                {socket.selfRank !== null && socket.selfScore !== null
                  ? `You finished at Rank #${socket.selfRank} with ${socket.selfScore} points.`
                  : 'Final results have been saved.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-3">
              {socket.quizEnded?.flushedAttemptId ? (
                <Badge variant="success">
                  Saved Attempt ID: {socket.quizEnded.flushedAttemptId}
                </Badge>
              ) : null}
              <Link to={`/attempt/${encodeURIComponent(quizMeta.id)}`}>
                <Button variant="outline" size="sm">
                  View Quiz Results
                </Button>
              </Link>
              <Link to="/join">
                <Button variant="primary" size="sm">
                  Join Another Quiz
                </Button>
              </Link>
            </CardContent>
          </Card>

          <LeaderboardPanel
            leaderboard={socket.leaderboard}
            selfParticipantId={socket.roomState?.selfParticipantId ?? null}
            selfRank={socket.selfRank}
            selfScore={socket.selfScore}
            title="Final Leaderboard"
          />
        </div>
      ) : null}
    </div>
  );
}
