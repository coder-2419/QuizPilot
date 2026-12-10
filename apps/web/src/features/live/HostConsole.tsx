import * as React from 'react';
import {
  Ban,
  Check,
  Clock,
  Copy,
  Eye,
  KeyRound,
  Pause,
  Play,
  RefreshCw,
  SkipForward,
  Square,
  UserMinus,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { LiveRoomStatus } from '@quizpilot/shared';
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
} from '../../components/ui/index.js';
import { ApiError } from '../../lib/api.js';
import { cn } from '../../lib/cn.js';
import { liveApi, liveAssetUrl, type LiveStateResponse } from './api.js';
import { LeaderboardPanel } from './LeaderboardPanel.js';
import type { UseLiveSocketResult } from './useLiveSocket.js';

export interface HostConsoleProps {
  quizMeta: LiveStateResponse['quiz'];
  socket: UseLiveSocketResult;
  initialCohostToken: string | null;
}

const STATUS_LABELS: Record<LiveRoomStatus, { label: string; variant: 'default' | 'indigo' | 'warning' | 'success' | 'navy' }> = {
  lobby: { label: 'Waiting Lobby', variant: 'indigo' },
  question_active: { label: 'Question Live', variant: 'success' },
  paused: { label: 'Paused', variant: 'warning' },
  question_review: { label: 'Answer Revealed', variant: 'navy' },
  ended: { label: 'Ended & Flushed', variant: 'default' },
};

function formatMs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function HostConsole({
  quizMeta,
  socket,
  initialCohostToken,
}: HostConsoleProps): React.ReactElement {
  const [cohostToken, setCohostToken] = React.useState<string | null>(initialCohostToken);
  const [rotatingToken, setRotatingToken] = React.useState(false);
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const [tokenError, setTokenError] = React.useState<string | null>(null);
  const [remainingMs, setRemainingMs] = React.useState<number>(0);

  const status: LiveRoomStatus = socket.roomState?.status ?? 'lobby';
  const currentIndex = socket.currentQuestion?.currentIndex ?? socket.roomState?.currentIndex ?? -1;
  const totalQuestions =
    socket.currentQuestion?.totalQuestions ?? socket.roomState?.totalQuestions ?? 0;
  const phaseDeadlineMs =
    socket.currentQuestion?.phaseDeadlineMs ?? socket.roomState?.phaseDeadlineMs ?? null;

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

  async function copyValue(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard blocked
    }
  }

  async function handleRotateCohostToken() {
    setTokenError(null);
    setRotatingToken(true);
    try {
      const res = await liveApi.rotateCohostToken(quizMeta.joinCode);
      setCohostToken(res.cohostToken);
    } catch (err) {
      setTokenError(err instanceof ApiError ? err.message : 'Failed to rotate co-host token.');
    } finally {
      setRotatingToken(false);
    }
  }

  const joinUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${import.meta.env.BASE_URL}${
          import.meta.env.VITE_ROUTER_MODE === 'hash' ||
          window.location.hostname.endsWith('.github.io')
            ? '#/'
            : ''
        }live?code=${encodeURIComponent(quizMeta.joinCode)}`
      : `/live?code=${quizMeta.joinCode}`;

  const statusMeta = STATUS_LABELS[status];
  const activeQuestion = socket.currentQuestion?.question ?? null;
  const isLastQuestion = totalQuestions > 0 && currentIndex >= totalQuestions - 1;

  const totalOptionResponses = socket.review
    ? Object.values(socket.review.optionCounts).reduce((acc, val) => acc + val, 0)
    : 0;

  return (
    <div className="space-y-6">
      {/* Top Control Header */}
      <div className="studio-hero-bg rounded-3xl p-5 sm:p-6 text-white shadow-lg flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-white">
              {quizMeta.title}
            </h1>
            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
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
                ? 'Live Sync Connected'
                : socket.connectionStatus === 'reconnecting'
                  ? `Reconnecting (#${socket.reconnectAttempt})`
                  : socket.connectionStatus}
            </Badge>
          </div>
          <p className="text-sm text-violet-100 flex flex-wrap items-center gap-2">
            <span>Host Console</span>
            <span className="rounded-lg bg-amber-400 text-slate-950 font-mono font-extrabold px-2.5 py-0.5 tracking-widest">
              PIN {quizMeta.joinCode}
            </span>
            <span>
              · {socket.participantCount} participant{socket.participantCount === 1 ? '' : 's'}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="gold"
            size="sm"
            onClick={() => void copyValue('code', quizMeta.joinCode)}
          >
            {copiedKey === 'code' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            Copy Code
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void copyValue('link', joinUrl)}
          >
            {copiedKey === 'link' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            Copy Join Link
          </Button>
        </div>
      </div>

      {socket.errorMessage ? (
        <Alert variant="error" title="Live session notice">
          <div className="flex items-center justify-between gap-3">
            <span>{socket.errorMessage}</span>
            <Button variant="ghost" size="sm" onClick={socket.clearError}>
              Dismiss
            </Button>
          </div>
        </Alert>
      ) : null}

      {/* Primary Live Stage Controls */}
      <Card>
        <CardHeader className="flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <CardTitle>Session Controls</CardTitle>
            <CardDescription>
              {status === 'lobby'
                ? 'Share the join code with participants, moderate the lobby, and start when ready.'
                : status === 'ended'
                  ? 'Quiz ended and buffered DO SQLite answers have been flushed to D1.'
                  : `Question ${currentIndex + 1} of ${totalQuestions}`}
            </CardDescription>
          </div>

          {status === 'question_active' || status === 'paused' ? (
            <div
              className={cn(
                'inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-base font-semibold tabular-nums',
                status === 'paused'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : remainingMs <= 5000
                    ? 'border-rose-200 bg-rose-50 text-rose-900'
                    : 'border-slate-200 bg-slate-50 text-slate-900'
              )}
            >
              <Clock className="h-4 w-4" aria-hidden="true" />
              <span>{formatMs(remainingMs)}</span>
              {status === 'paused' ? (
                <span className="text-xs font-medium uppercase tracking-wide">Frozen</span>
              ) : null}
            </div>
          ) : null}
        </CardHeader>

        <CardContent className="flex flex-wrap items-center gap-2.5">
          {status === 'lobby' ? (
            <Button
              variant="primary"
              size="lg"
              disabled={socket.connectionStatus !== 'connected'}
              onClick={() => socket.sendCommand({ type: 'host_start' })}
            >
              <Play className="h-4 w-4" />
              Start Live Quiz
            </Button>
          ) : null}

          {status === 'question_active' ? (
            <>
              <Button
                variant="outline"
                size="md"
                onClick={() => socket.sendCommand({ type: 'host_pause' })}
              >
                <Pause className="h-4 w-4" />
                Pause Timer
              </Button>
              <Button
                variant="primary"
                size="md"
                onClick={() => socket.sendCommand({ type: 'host_reveal' })}
              >
                <Eye className="h-4 w-4" />
                Reveal Answer
              </Button>
            </>
          ) : null}

          {status === 'paused' ? (
            <>
              <Button
                variant="primary"
                size="md"
                onClick={() => socket.sendCommand({ type: 'host_resume' })}
              >
                <Play className="h-4 w-4" />
                Resume Timer
              </Button>
              <Button
                variant="outline"
                size="md"
                onClick={() => socket.sendCommand({ type: 'host_reveal' })}
              >
                <Eye className="h-4 w-4" />
                Reveal Answer
              </Button>
            </>
          ) : null}

          {status === 'question_review' ? (
            <Button
              variant="primary"
              size="lg"
              onClick={() => socket.sendCommand({ type: 'host_next' })}
            >
              <SkipForward className="h-4 w-4" />
              {isLastQuestion ? 'Finish & Save Attempts' : 'Next Question'}
            </Button>
          ) : null}

          {status !== 'lobby' && status !== 'ended' ? (
            <Button
              variant="destructive"
              size="md"
              onClick={() => socket.sendCommand({ type: 'host_end' })}
            >
              <Square className="h-4 w-4" />
              End Quiz Now
            </Button>
          ) : null}
        </CardContent>
      </Card>

      {/* Main Two-Column Console Body */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Active Question / Review Breakdown */}
          {activeQuestion && status !== 'ended' ? (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-3">
                  <CardTitle>
                    Question {currentIndex + 1} of {totalQuestions}
                  </CardTitle>
                  <Badge variant="outline" className="tabular-nums">
                    {activeQuestion.marks} pt{activeQuestion.marks === 1 ? '' : 's'}
                    {activeQuestion.negativeMarks > 0
                      ? ` · -${activeQuestion.negativeMarks} penalty`
                      : ''}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {activeQuestion.stimulusMd ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm">
                    <MathText content={activeQuestion.stimulusMd} />
                  </div>
                ) : null}

                {activeQuestion.cropAssetKey || activeQuestion.mediaAssetKey ? (
                  <img
                    src={liveAssetUrl(
                      quizMeta.joinCode,
                      (activeQuestion.cropAssetKey ?? activeQuestion.mediaAssetKey)!
                    )}
                    alt="Question diagram"
                    className="max-h-72 rounded-lg border border-slate-200 object-contain bg-white"
                  />
                ) : null}

                <div className="text-base font-medium text-slate-900">
                  <MathText content={activeQuestion.stemMd} />
                </div>

                {activeQuestion.options.length > 0 ? (
                  <div className="space-y-2">
                    {activeQuestion.options.map((opt, idx) => {
                      const count = socket.review?.optionCounts[opt.id] ?? 0;
                      const pct =
                        totalOptionResponses > 0
                          ? Math.round((count / totalOptionResponses) * 100)
                          : 0;
                      const isCorrectOpt =
                        socket.review?.correctAnswer?.type === 'single_mcq'
                          ? socket.review.correctAnswer.correctOptionId === opt.id
                          : socket.review?.correctAnswer?.type === 'multi_mcq'
                            ? socket.review.correctAnswer.correctOptionIds.includes(opt.id)
                            : false;

                      const barColors = [
                        'bg-blue-600',
                        'bg-teal-600',
                        'bg-amber-500',
                        'bg-rose-600',
                      ];
                      return (
                        <div
                          key={opt.id}
                          className={cn(
                            'rounded-xl border-2 px-3.5 py-2.5 text-sm',
                            isCorrectOpt
                              ? 'border-emerald-400 bg-emerald-50/80'
                              : 'border-violet-200 bg-white'
                          )}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className={cn(
                                  'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold text-white',
                                  barColors[idx % barColors.length]
                                )}
                              >
                                <ShapeMarker index={idx} className="h-3.5 w-3.5" />
                              </span>
                              <MathText content={opt.textMd} inline />
                            </div>
                            {socket.review ? (
                              <span className="shrink-0 text-xs font-bold text-slate-700 tabular-nums">
                                {count} ({pct}%)
                              </span>
                            ) : null}
                          </div>
                          {socket.review ? (
                            <div className="mt-2 h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className={cn(
                                  'h-full rounded-full transition-all duration-300',
                                  isCorrectOpt
                                    ? 'bg-emerald-500'
                                    : barColors[idx % barColors.length]
                                )}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {socket.review?.explanationMd ? (
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3.5 text-sm">
                    <p className="font-semibold text-indigo-950 mb-1">Explanation</p>
                    <MathText content={socket.review.explanationMd} />
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {/* Leaderboard */}
          <LeaderboardPanel
            leaderboard={socket.leaderboard}
            selfParticipantId={null}
            selfRank={null}
            selfScore={null}
            title={status === 'ended' ? 'Final Leaderboard' : 'Top 20 Standings'}
          />
        </div>

        {/* Sidebar: Lobby Roster & Co-Host Handoff */}
        <div className="space-y-6">
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                <CardTitle>Participants ({socket.lobby.length})</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              {socket.lobby.length === 0 ? (
                <p className="text-sm text-slate-600 py-3">
                  Waiting for participants to join with code{' '}
                  <span className="font-mono font-semibold">{quizMeta.joinCode}</span>.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                  {socket.lobby.map((p) => (
                    <div
                      key={p.participantId}
                      className="flex items-center justify-between gap-2 py-2.5 text-sm"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={cn(
                            'h-2 w-2 rounded-full shrink-0',
                            p.isConnected ? 'bg-emerald-500' : 'bg-slate-300'
                          )}
                          title={p.isConnected ? 'Connected' : 'Disconnected'}
                        />
                        <span className="truncate font-medium text-slate-800">
                          {p.displayName}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Kick participant"
                          aria-label={`Kick ${p.displayName}`}
                          onClick={() =>
                            socket.sendCommand({
                              type: 'host_kick',
                              participantId: p.participantId,
                            })
                          }
                        >
                          <UserMinus className="h-3.5 w-3.5 text-slate-600" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Ban participant"
                          aria-label={`Ban ${p.displayName}`}
                          onClick={() =>
                            socket.sendCommand({
                              type: 'host_ban',
                              participantId: p.participantId,
                            })
                          }
                        >
                          <Ban className="h-3.5 w-3.5 text-rose-600" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                <CardTitle>Co-Host Handoff</CardTitle>
              </div>
              <CardDescription>
                Share this token with a co-host so they can take over controls if your connection drops.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {cohostToken ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 flex items-center justify-between gap-2">
                  <code className="text-xs font-mono text-slate-800 truncate">
                    {cohostToken}
                  </code>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void copyValue('cohost', cohostToken)}
                  >
                    {copiedKey === 'cohost' ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Copy
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-slate-600">
                  Rotate to generate a fresh co-host handoff token for this room.
                </p>
              )}

              {tokenError ? (
                <Alert variant="error">{tokenError}</Alert>
              ) : null}

              <Button
                variant="outline"
                size="sm"
                className="w-full"
                isLoading={rotatingToken}
                onClick={() => void handleRotateCohostToken()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {cohostToken ? 'Rotate Co-Host Token' : 'Generate Co-Host Token'}
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
