import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  Ban,
  CheckCircle2,
  Clock,
  Flame,
  Loader2,
  PauseCircle,
  Send,
  Sparkles,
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
} from '../../components/ui/index.js';
import { cn } from '../../lib/cn.js';
import { gameSounds } from '../../lib/soundFx.js';
import { liveAssetUrl, type LiveStateResponse } from './api.js';
import { LeaderboardPanel } from './LeaderboardPanel.js';
import type { UseLiveSocketResult } from './useLiveSocket.js';

export interface ParticipantRunnerProps {
  quizMeta: LiveStateResponse['quiz'];
  socket: UseLiveSocketResult;
  initialDisplayName: string;
  onDisplayNameChange: (name: string) => void;
}

const TILE_THEMES = [
  {
    base: 'bg-blue-600 hover:bg-blue-500 border-blue-400/50 shadow-[0_5px_0_0_#1e3a8a] active:translate-y-[3px] active:shadow-[0_2px_0_0_#1e3a8a]',
    badge: 'bg-blue-800/80 text-white border-white/25',
  },
  {
    base: 'bg-teal-600 hover:bg-teal-500 border-teal-400/50 shadow-[0_5px_0_0_#115e59] active:translate-y-[3px] active:shadow-[0_2px_0_0_#115e59]',
    badge: 'bg-teal-800/80 text-white border-white/25',
  },
  {
    base: 'bg-amber-500 hover:bg-amber-400 border-amber-300/60 shadow-[0_5px_0_0_#b45309] active:translate-y-[3px] active:shadow-[0_2px_0_0_#b45309]',
    badge: 'bg-amber-700/80 text-white border-white/25',
  },
  {
    base: 'bg-rose-600 hover:bg-rose-500 border-rose-400/50 shadow-[0_5px_0_0_#9f1239] active:translate-y-[3px] active:shadow-[0_2px_0_0_#9f1239]',
    badge: 'bg-rose-800/80 text-white border-white/25',
  },
  {
    base: 'bg-violet-600 hover:bg-violet-500 border-violet-400/50 shadow-[0_5px_0_0_#4c1d95] active:translate-y-[3px] active:shadow-[0_2px_0_0_#4c1d95]',
    badge: 'bg-violet-800/80 text-white border-white/25',
  },
  {
    base: 'bg-indigo-600 hover:bg-indigo-500 border-indigo-400/50 shadow-[0_5px_0_0_#312e81] active:translate-y-[3px] active:shadow-[0_2px_0_0_#312e81]',
    badge: 'bg-indigo-800/80 text-white border-white/25',
  },
];

function formatMs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function describeCorrectAnswer(
  key: AnswerKey | null,
  options: Array<{ id: string; textMd: string }>
): string {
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

function checkSubmittedWasCorrect(
  submitted: SubmittedAnswerValue | null | undefined,
  correctKey: AnswerKey | null
): boolean | null {
  if (!submitted || !correctKey) return null;
  if (submitted.type === 'single_mcq' && correctKey.type === 'single_mcq') {
    return submitted.optionId === correctKey.correctOptionId;
  }
  if (submitted.type === 'true_false' && correctKey.type === 'true_false') {
    return submitted.value === correctKey.correctBoolean;
  }
  if (submitted.type === 'multi_mcq' && correctKey.type === 'multi_mcq') {
    return (
      submitted.optionIds.length === correctKey.correctOptionIds.length &&
      correctKey.correctOptionIds.every((id) => submitted.optionIds.includes(id))
    );
  }
  return null;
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
  const [phaseTotalMs, setPhaseTotalMs] = React.useState(30_000);
  const [streak, setStreak] = React.useState(0);
  const [lastOutcome, setLastOutcome] = React.useState<boolean | null>(null);
  const reviewedQvidRef = React.useRef<string | null>(null);
  const endedSoundPlayedRef = React.useRef(false);

  const status: LiveRoomStatus = socket.roomState?.status ?? 'lobby';
  const question = socket.currentQuestion?.question ?? null;
  const currentIndex =
    socket.currentQuestion?.currentIndex ?? socket.roomState?.currentIndex ?? -1;
  const totalQuestions =
    socket.currentQuestion?.totalQuestions ?? socket.roomState?.totalQuestions ?? 0;
  const phaseDeadlineMs =
    socket.currentQuestion?.phaseDeadlineMs ?? socket.roomState?.phaseDeadlineMs ?? null;

  React.useEffect(() => {
    setSingleChoice('');
    setMultiChoices([]);
    setBoolChoice(null);
    setTextChoice('');
    setNumChoice('');
    setUnitChoice('');
    setLastOutcome(null);
    if (socket.currentQuestion?.phaseDeadlineMs) {
      const serverNow = Date.now() + socket.clockOffsetMs;
      setPhaseTotalMs(
        Math.max(5000, socket.currentQuestion.phaseDeadlineMs - serverNow)
      );
    }
  }, [question?.questionVersionId]);

  React.useEffect(() => {
    if (
      status === 'question_review' &&
      socket.review &&
      reviewedQvidRef.current !== socket.review.questionVersionId
    ) {
      reviewedQvidRef.current = socket.review.questionVersionId;
      const verdict = checkSubmittedWasCorrect(
        socket.submission?.questionVersionId === socket.review.questionVersionId
          ? socket.submission.answer
          : null,
        socket.review.correctAnswer
      );
      setLastOutcome(verdict);
      if (verdict === true) {
        setStreak((s) => s + 1);
        gameSounds.correct();
      } else if (verdict === false) {
        setStreak(0);
        gameSounds.wrong();
      }
    }
  }, [status, socket.review, socket.submission]);

  React.useEffect(() => {
    if (status === 'ended' && !endedSoundPlayedRef.current) {
      endedSoundPlayedRef.current = true;
      gameSounds.podium();
    }
  }, [status]);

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

  // Keyboard shortcuts 1-4 for MCQ options
  React.useEffect(() => {
    if (!canSubmit || !question || question.type !== 'single_mcq') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      const num = Number(e.key);
      if (num >= 1 && num <= question.options.length) {
        const opt = question.options[num - 1];
        if (opt) {
          gameSounds.click();
          setSingleChoice(opt.id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canSubmit, question]);

  if (socket.kickedInfo) {
    return (
      <div className="max-w-lg mx-auto py-8">
        <Card className="border-2 border-rose-300">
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
    gameSounds.click();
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
  const timerPct =
    phaseTotalMs > 0 ? Math.min(100, Math.max(0, (remainingMs / phaseTotalMs) * 100)) : 0;

  return (
    <div className="game-arena-bg rounded-3xl p-4 sm:p-6 shadow-[0_24px_60px_-15px_rgba(22,9,54,0.6)] text-white max-w-4xl mx-auto space-y-5">
      {/* Top Game Show HUD */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 px-4 py-3">
        <div className="min-w-0">
          <h1 className="font-display truncate text-base sm:text-lg font-extrabold text-white">
            {quizMeta.title}
          </h1>
          <p className="text-xs text-violet-200 flex flex-wrap items-center gap-2">
            <span className="font-mono font-bold bg-black/25 px-2 py-0.5 rounded">
              PIN {quizMeta.joinCode}
            </span>
            {totalQuestions > 0 && currentIndex >= 0 ? (
              <span>
                Q{currentIndex + 1}/{totalQuestions}
              </span>
            ) : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {streak > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-orange-500 to-amber-400 px-3 py-1 text-xs font-extrabold text-slate-950 shadow-sm">
              <Flame className="h-3.5 w-3.5" aria-hidden="true" />
              {streak}x Streak
            </span>
          ) : null}

          {socket.selfScore !== null ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 text-slate-950 px-3 py-1 text-xs font-extrabold tabular-nums">
              <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
              {socket.selfScore} pts{socket.selfRank ? ` · #${socket.selfRank}` : ''}
            </span>
          ) : null}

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
              ? 'Live'
              : socket.connectionStatus === 'reconnecting'
                ? `Reconnecting (#${socket.reconnectAttempt})`
                : socket.connectionStatus}
          </Badge>
        </div>
      </div>

      {socket.connectionStatus === 'reconnecting' ? (
        <Alert variant="warning" title="Reconnecting to live room">
          Your connection dropped. Retrying automatically with backoff — pending answers sync on reconnect.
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
        <div className="rounded-3xl bg-white/10 backdrop-blur-md border border-white/20 p-6 sm:p-8 text-center space-y-5 animate-pop-in">
          <div className="inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 text-slate-950 shadow-lg animate-float-slow mx-auto">
            <Sparkles className="h-8 w-8" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
              You&apos;re in the Arena!
            </h2>
            <p className="text-sm text-violet-200">
              Playing as <strong className="text-amber-300">{initialDisplayName}</strong>. Look at the screen when the host starts!
            </p>
          </div>

          <div className="inline-flex items-center gap-2 rounded-full bg-white/15 border border-white/20 px-4 py-2 text-sm font-semibold text-white">
            <Loader2 className="h-4 w-4 animate-spin text-amber-300" aria-hidden="true" />
            <span>Waiting for host to launch...</span>
            <Badge variant="indigo" className="ml-1 tabular-nums">
              <Users className="h-3 w-3" aria-hidden="true" />
              {socket.participantCount} joined
            </Badge>
          </div>

          {socket.lobby.length > 0 ? (
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              {socket.lobby.slice(0, 30).map((p) => (
                <span
                  key={p.participantId}
                  className="rounded-full bg-white/15 border border-white/20 px-3 py-1 text-xs font-bold text-white"
                >
                  {p.displayName}
                </span>
              ))}
              {socket.lobby.length > 30 ? (
                <span className="rounded-full bg-white/10 px-3 py-1 text-xs text-violet-200">
                  +{socket.lobby.length - 30} more
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Active Question / Pause Overlay */}
      {(status === 'question_active' || status === 'paused') && question ? (
        <div className="relative space-y-4 animate-pop-in">
          {/* Timer Progress Strip & Circular Ring */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="text-violet-200">
                Question {currentIndex + 1} of {totalQuestions}
              </span>
              <span
                className={cn(
                  'inline-flex items-center gap-2 rounded-full px-3 py-1 tabular-nums',
                  status === 'paused'
                    ? 'bg-amber-400 text-slate-950'
                    : remainingMs <= 5000
                      ? 'bg-rose-500 text-white animate-pulse'
                      : 'bg-white/15 text-white'
                )}
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4 -rotate-90" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="3" />
                  <circle
                    cx="12"
                    cy="12"
                    r="9"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeDasharray={56.55}
                    strokeDashoffset={56.55 * (1 - timerPct / 100)}
                    strokeLinecap="round"
                  />
                </svg>
                <Clock className="h-3.5 w-3.5 hidden" aria-hidden="true" />
                {formatMs(remainingMs)}
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-white/15 overflow-hidden">
              <div
                className={cn(
                  'h-full rounded-full transition-all duration-150',
                  remainingMs <= 5000
                    ? 'bg-rose-500'
                    : 'bg-gradient-to-r from-teal-400 via-amber-400 to-fuchsia-500'
                )}
                style={{ width: `${timerPct}%` }}
              />
            </div>
          </div>

          {/* Crisp Question Prompt Card */}
          <div className="rounded-3xl bg-white text-slate-900 p-5 sm:p-7 shadow-xl space-y-4">
            {question.stimulusMd ? (
              <div className="rounded-2xl border border-violet-200 bg-violet-50/50 p-4 text-sm">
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
                className="max-h-72 w-full rounded-2xl border border-violet-200 object-contain bg-white"
              />
            ) : null}

            <div className="font-display text-lg sm:text-xl font-bold text-slate-900 text-center py-2">
              <MathText content={question.stemMd} />
            </div>
          </div>

          {/* 4-Color Tactile Answer Grid */}
          <form onSubmit={handleAnswerSubmit} className="space-y-4">
            {question.type === 'single_mcq' ? (
              <div
                className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                role="radiogroup"
                aria-label="Answer options"
              >
                {question.options.map((opt, idx) => {
                  const selected = singleChoice === opt.id;
                  const theme = TILE_THEMES[idx % TILE_THEMES.length]!;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!canSubmit}
                      onClick={() => {
                        gameSounds.click();
                        setSingleChoice(opt.id);
                      }}
                      className={cn(
                        'min-h-[74px] flex items-center gap-3.5 rounded-2xl border-2 px-4 py-3.5 text-left text-white transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-75',
                        theme.base,
                        selected && 'ring-4 ring-white scale-[1.01]'
                      )}
                    >
                      <span
                        className={cn(
                          'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-xs font-extrabold gap-0.5',
                          theme.badge
                        )}
                      >
                        <ShapeMarker index={idx} className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1 text-sm sm:text-base font-semibold">
                        <MathText content={opt.textMd} inline className="tile-prose text-white" />
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {question.type === 'multi_mcq' ? (
              <div className="space-y-3">
                <p className="text-xs font-bold uppercase tracking-wider text-violet-200">
                  Select all options that apply
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {question.options.map((opt, idx) => {
                    const selected = multiChoices.includes(opt.id);
                    const theme = TILE_THEMES[idx % TILE_THEMES.length]!;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!canSubmit}
                        onClick={() => {
                          gameSounds.click();
                          setMultiChoices((prev) =>
                            prev.includes(opt.id)
                              ? prev.filter((id) => id !== opt.id)
                              : [...prev, opt.id]
                          );
                        }}
                        className={cn(
                          'min-h-[74px] flex items-center gap-3.5 rounded-2xl border-2 px-4 py-3.5 text-left text-white transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-75',
                          theme.base,
                          selected && 'ring-4 ring-white scale-[1.01]'
                        )}
                      >
                        <span
                          className={cn(
                            'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-sm font-extrabold',
                            theme.badge
                          )}
                        >
                          {String.fromCharCode(65 + idx)}
                        </span>
                        <span className="min-w-0 flex-1 text-sm sm:text-base font-semibold">
                          <MathText content={opt.textMd} inline className="tile-prose text-white" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {question.type === 'true_false' ? (
              <div className="grid grid-cols-2 gap-3.5">
                {([true, false] as const).map((val, idx) => {
                  const selected = boolChoice === val;
                  const theme = TILE_THEMES[idx === 0 ? 1 : 3]!;
                  return (
                    <button
                      key={String(val)}
                      type="button"
                      disabled={!canSubmit}
                      onClick={() => {
                        gameSounds.click();
                        setBoolChoice(val);
                      }}
                      className={cn(
                        'min-h-[76px] rounded-2xl border-2 px-4 py-4 font-display text-lg font-extrabold text-white transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-75',
                        theme.base,
                        selected && 'ring-4 ring-white scale-[1.01]'
                      )}
                    >
                      {val ? 'True' : 'False'}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {question.type === 'short_answer' ? (
              <div className="rounded-2xl bg-white p-4 text-slate-900">
                <Label htmlFor="live-short-answer">Your Answer</Label>
                <Input
                  id="live-short-answer"
                  disabled={!canSubmit}
                  value={textChoice}
                  onChange={(e) => setTextChoice(e.target.value)}
                  placeholder="Type your response..."
                  className="h-12 text-base mt-1"
                />
              </div>
            ) : null}

            {question.type === 'numeric' ? (
              <div className="rounded-2xl bg-white p-4 text-slate-900 grid grid-cols-1 sm:grid-cols-3 gap-3">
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
                  ? 'Your response is locked in! Waiting for the answer reveal.'
                  : socket.submission.status === 'rejected'
                    ? 'This submission could not be recorded (already submitted or time expired).'
                    : 'Confirming with the live room...'}
              </Alert>
            ) : (
              <Button
                type="submit"
                variant="gold"
                size="lg"
                disabled={!canSubmit}
                className="w-full h-13 text-base"
              >
                <Send className="h-4 w-4" />
                {remainingMs <= 0 && status === 'question_active'
                  ? 'Time Expired'
                  : 'Lock In Answer'}
              </Button>
            )}
          </form>

          {status === 'paused' ? (
            <div className="absolute inset-0 z-10 flex items-center justify-center rounded-3xl bg-indigo-950/80 backdrop-blur-sm p-6 text-center">
              <div className="max-w-sm rounded-2xl bg-white p-6 text-slate-900 shadow-2xl space-y-2">
                <PauseCircle className="h-9 w-9 text-amber-500 mx-auto" aria-hidden="true" />
                <h2 className="font-display text-lg font-extrabold">Quiz Paused by Host</h2>
                <p className="text-sm text-slate-600">
                  Timer frozen at{' '}
                  <span className="font-bold tabular-nums text-slate-900">
                    {formatMs(remainingMs)}
                  </span>
                  . Get ready to resume!
                </p>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Reveal Breakdown */}
      {status === 'question_review' && socket.review ? (
        <div className="space-y-5 animate-pop-in">
          {lastOutcome !== null ? (
            <div
              className={cn(
                'rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-3 border-2 shadow-lg',
                lastOutcome
                  ? 'bg-emerald-500 border-emerald-300 text-white animate-bounce-pop'
                  : 'bg-rose-600 border-rose-300 text-white animate-shake'
              )}
            >
              <div className="flex items-center gap-2.5">
                {lastOutcome ? (
                  <CheckCircle2 className="h-6 w-6" />
                ) : (
                  <XCircle className="h-6 w-6" />
                )}
                <div>
                  <p className="font-display text-lg font-extrabold">
                    {lastOutcome ? 'Awesome! Correct Answer!' : 'Not quite this round!'}
                  </p>
                  <p className="text-xs opacity-90">
                    {lastOutcome && streak > 1
                      ? `You're on a ${streak}x streak!`
                      : 'Check the answer breakdown below.'}
                  </p>
                </div>
              </div>
              {socket.selfScore !== null ? (
                <span className="rounded-full bg-black/25 px-3.5 py-1 text-sm font-extrabold tabular-nums">
                  {socket.selfScore} pts
                </span>
              ) : null}
            </div>
          ) : null}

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
                <div className="space-y-2.5">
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
                          'rounded-xl border-2 px-3.5 py-2.5 text-sm',
                          isCorrect
                            ? 'border-emerald-400 bg-emerald-50/70'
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
                            <span className="font-bold text-xs text-slate-600">
                              {String.fromCharCode(65 + idx)}.
                            </span>
                            <MathText content={opt.textMd} inline />
                          </div>
                          <span className="text-xs font-bold text-slate-700 tabular-nums shrink-0">
                            {count} ({pct}%)
                          </span>
                        </div>
                        <div className="mt-2 h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={cn(
                              'h-full rounded-full transition-all',
                              isCorrect ? 'bg-emerald-500' : 'bg-violet-500'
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
                <div className="rounded-xl border border-violet-200 bg-violet-50/60 p-3.5 text-sm">
                  <p className="font-bold text-violet-950 mb-1">Explanation</p>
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

      {/* Quiz Ended Celebration */}
      {status === 'ended' ? (
        <div className="space-y-5 animate-pop-in">
          <div className="rounded-3xl bg-white/10 backdrop-blur-md border border-white/20 p-6 text-center space-y-3 relative overflow-hidden">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-28 overflow-hidden" aria-hidden="true">
              {[
                { left: '10%', delay: '0s', bg: 'bg-amber-400' },
                { left: '24%', delay: '0.3s', bg: 'bg-teal-400' },
                { left: '42%', delay: '0.6s', bg: 'bg-rose-400' },
                { left: '60%', delay: '0.2s', bg: 'bg-sky-400' },
                { left: '76%', delay: '0.5s', bg: 'bg-fuchsia-400' },
                { left: '90%', delay: '0.1s', bg: 'bg-emerald-400' },
              ].map((dot, i) => (
                <span
                  key={i}
                  className={`confetti-dot absolute top-0 h-2.5 w-2.5 rounded-sm ${dot.bg}`}
                  style={{ left: dot.left, animationDelay: dot.delay }}
                />
              ))}
            </div>
            <div className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-400 text-slate-950 shadow-lg mx-auto relative z-10">
              <Trophy className="h-7 w-7" aria-hidden="true" />
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
              Live Quiz Completed!
            </h2>
            <p className="text-sm text-violet-200">
              {socket.selfRank !== null && socket.selfScore !== null
                ? `You finished at Rank #${socket.selfRank} with ${socket.selfScore} points.`
                : 'Final results have been saved.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {socket.quizEnded?.flushedAttemptId ? (
                <Badge variant="success">
                  Saved Attempt ID: {socket.quizEnded.flushedAttemptId}
                </Badge>
              ) : null}
              <Link to={`/attempt/${encodeURIComponent(quizMeta.id)}`}>
                <Button variant="gold" size="sm">
                  View Quiz Results
                </Button>
              </Link>
              <Link to="/join">
                <Button variant="arcade" size="sm">
                  Join Another Quiz
                </Button>
              </Link>
            </div>
          </div>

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
