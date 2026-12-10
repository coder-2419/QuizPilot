import * as React from 'react';
import type {
  LeaderboardEntry,
  LiveClientMessage,
  LiveServerMessage,
  SubmittedAnswerValue,
} from '@quizpilot/shared';
import { ApiError } from '../../lib/api.js';
import {
  getDemoQuizSnapshotsByCode,
  isStaticDemoMode,
  recordDemoLiveAttempts,
} from '../../lib/localDemoEngine.js';
import { buildLiveWebSocketUrl, liveApi } from './api.js';

export type LiveConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

export interface SubmissionState {
  questionVersionId: string;
  answer: SubmittedAnswerValue;
  idempotencyKey: string;
  status: 'optimistic' | 'accepted' | 'rejected';
}

export interface UseLiveSocketOptions {
  joinCode: string;
  enabled: boolean;
  displayName: string;
  passcode?: string;
  identifier?: string;
  cohostToken?: string;
  initialWsUrl?: string | null;
}

export interface UseLiveSocketResult {
  connectionStatus: LiveConnectionStatus;
  reconnectAttempt: number;
  clockOffsetMs: number;
  roomState: Extract<LiveServerMessage, { type: 'room_state' }> | null;
  lobby: Array<{ participantId: string; displayName: string; isConnected: boolean }>;
  participantCount: number;
  currentQuestion: Extract<LiveServerMessage, { type: 'question_push' }> | null;
  pausedRemainingMs: number | null;
  review: Extract<LiveServerMessage, { type: 'question_review' }> | null;
  leaderboard: LeaderboardEntry[];
  selfRank: number | null;
  selfScore: number | null;
  quizEnded: Extract<LiveServerMessage, { type: 'quiz_ended' }> | null;
  kickedInfo: { banned: boolean; reason: string } | null;
  errorMessage: string | null;
  errorCode: string | null;
  submission: SubmissionState | null;
  clearError: () => void;
  sendCommand: (msg: LiveClientMessage) => boolean;
  joinWithDisplayName: (nextName: string) => void;
  submitAnswer: (questionVersionId: string, answer: SubmittedAnswerValue) => void;
  reconnectNow: () => void;
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `idem_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `idem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

const TERMINAL_CLOSE_CODES = new Set([4001, 4003, 4004, 4005]);

export function useLiveSocket(options: UseLiveSocketOptions): UseLiveSocketResult {
  const {
    joinCode,
    enabled,
    displayName,
    passcode,
    identifier,
    cohostToken,
    initialWsUrl,
  } = options;

  const [connectionStatus, setConnectionStatus] =
    React.useState<LiveConnectionStatus>('idle');
  const [reconnectAttempt, setReconnectAttempt] = React.useState(0);
  const [clockOffsetMs, setClockOffsetMs] = React.useState(0);
  const [roomState, setRoomState] = React.useState<
    Extract<LiveServerMessage, { type: 'room_state' }> | null
  >(null);
  const [lobby, setLobby] = React.useState<
    Array<{ participantId: string; displayName: string; isConnected: boolean }>
  >([]);
  const [participantCount, setParticipantCount] = React.useState(0);
  const [currentQuestion, setCurrentQuestion] = React.useState<
    Extract<LiveServerMessage, { type: 'question_push' }> | null
  >(null);
  const [pausedRemainingMs, setPausedRemainingMs] = React.useState<number | null>(null);
  const [review, setReview] = React.useState<
    Extract<LiveServerMessage, { type: 'question_review' }> | null
  >(null);
  const [leaderboard, setLeaderboard] = React.useState<LeaderboardEntry[]>([]);
  const [selfRank, setSelfRank] = React.useState<number | null>(null);
  const [selfScore, setSelfScore] = React.useState<number | null>(null);
  const [quizEnded, setQuizEnded] = React.useState<
    Extract<LiveServerMessage, { type: 'quiz_ended' }> | null
  >(null);
  const [kickedInfo, setKickedInfo] = React.useState<{
    banned: boolean;
    reason: string;
  } | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [errorCode, setErrorCode] = React.useState<string | null>(null);
  const [submission, setSubmission] = React.useState<SubmissionState | null>(null);

  const wsRef = React.useRef<WebSocket | null>(null);
  const reconnectTimerRef = React.useRef<number | null>(null);
  const pingIntervalRef = React.useRef<number | null>(null);
  const attemptRef = React.useRef(0);
  const terminalStopRef = React.useRef(false);
  const hasRttPongRef = React.useRef(false);
  const initialWsUrlUsedRef = React.useRef(false);
  const activeNameRef = React.useRef(displayName);
  const pendingRetryRef = React.useRef<{
    questionVersionId: string;
    answer: SubmittedAnswerValue;
    idempotencyKey: string;
  } | null>(null);
  const connectFnRef = React.useRef<(() => void) | null>(null);
  const demoCommandHandlerRef = React.useRef<((msg: LiveClientMessage) => boolean) | null>(null);

  React.useEffect(() => {
    activeNameRef.current = displayName;
  }, [displayName]);

  const clearTimers = React.useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingIntervalRef.current !== null) {
      window.clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }
  }, []);

  const sendRaw = React.useCallback((msg: LiveClientMessage): boolean => {
    if (isStaticDemoMode() && demoCommandHandlerRef.current) {
      return demoCommandHandlerRef.current(msg);
    }
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    ws.send(JSON.stringify(msg));
    return true;
  }, []);

  React.useEffect(() => {
    if (!enabled || !joinCode.trim()) {
      setConnectionStatus('idle');
      return;
    }

    // Interactive Client-Side Live Game Simulator for GitHub Pages / Static Demo Mode
    if (isStaticDemoMode()) {
      const { quiz, snapshots, actor } = getDemoQuizSnapshotsByCode(joinCode);
      if (!quiz || snapshots.length === 0) {
        setConnectionStatus('disconnected');
        setErrorCode('QUIZ_NOT_FOUND');
        setErrorMessage(`No live demo quiz found for code ${joinCode}.`);
        return;
      }

      const isHost = Boolean(actor && !actor.isGuest && actor.role !== 'participant');
      const selfId = actor?.userId ?? actor?.guestId ?? 'demo_self';
      const botProfiles = [
        { participantId: 'bot_ada', displayName: 'Ada Lovelace', skill: 0.88 },
        { participantId: 'bot_euler', displayName: 'Leonhard Euler', skill: 0.82 },
        { participantId: 'bot_turing', displayName: 'Alan Turing', skill: 0.76 },
        { participantId: 'bot_noether', displayName: 'Emmy Noether', skill: 0.7 },
        { participantId: 'bot_gauss', displayName: 'Carl Gauss', skill: 0.64 },
      ];

      let status: 'lobby' | 'question_active' | 'paused' | 'question_review' | 'ended' = 'lobby';
      let currentIdx = -1;
      let phaseDeadlineMs: number | null = null;
      let pausedRemainingMsLocal: number | null = null;
      const questionDurationMs = Math.max(10, quiz.durationSec ?? 25) * 1000;
      const scores = new Map<string, { displayName: string; score: number; correctCount: number; totalTimeMs: number }>();

      if (!isHost) {
        scores.set(selfId, {
          displayName: activeNameRef.current.trim() || actor?.name || 'Player',
          score: 0,
          correctCount: 0,
          totalTimeMs: 0,
        });
      }
      for (const bot of botProfiles) {
        scores.set(bot.participantId, {
          displayName: bot.displayName,
          score: 0,
          correctCount: 0,
          totalTimeMs: 0,
        });
      }

      const buildLeaderboard = (): LeaderboardEntry[] => {
        const sorted = Array.from(scores.entries()).sort((a, b) => {
          if (b[1].score !== a[1].score) return b[1].score - a[1].score;
          return a[1].totalTimeMs - b[1].totalTimeMs;
        });
        return sorted.map(([participantId, s], idx) => ({
          rank: idx + 1,
          participantId,
          displayName: s.displayName,
          score: s.score,
          correctCount: s.correctCount,
          totalTimeMs: s.totalTimeMs,
        }));
      };

      const syncStandings = () => {
        const lb = buildLeaderboard();
        setLeaderboard(lb);
        const selfEntry = lb.find((e) => e.participantId === selfId) ?? null;
        setSelfRank(selfEntry?.rank ?? null);
        setSelfScore(selfEntry?.score ?? null);
        return lb;
      };

      const pushQuestion = (idx: number) => {
        const snap = snapshots[idx]!;
        currentIdx = idx;
        status = 'question_active';
        phaseDeadlineMs = Date.now() + questionDurationMs;
        pausedRemainingMsLocal = null;
        setPausedRemainingMs(null);
        setReview(null);
        setSubmission(null);
        setCurrentQuestion({
          type: 'question_push',
          currentIndex: idx,
          totalQuestions: snapshots.length,
          question: {
            questionVersionId: snap.questionVersionId,
            orderIndex: idx,
            type: snap.snapshot.type,
            stemMd: snap.snapshot.stemMd,
            stimulusMd: null,
            mediaAssetKey: null,
            cropAssetKey: snap.snapshot.cropAssetKey,
            options: snap.snapshot.options,
            marks: snap.marksOverride ?? snap.snapshot.marks,
            negativeMarks: snap.negativeMarksOverride ?? snap.snapshot.negativeMarks,
          },
          phaseDeadlineMs,
          serverNowMs: Date.now(),
        });
        setRoomState({
          type: 'room_state',
          quizId: quiz.id,
          status: 'question_active',
          currentIndex: idx,
          totalQuestions: snapshots.length,
          phaseDeadlineMs,
          pausedRemainingMs: null,
          serverNowMs: Date.now(),
          participantCount: scores.size,
          selfParticipantId: selfId,
          isHost,
        });
      };

      const currentOptionCounts: Record<string, number> = {};

      const revealQuestion = () => {
        const snap = snapshots[currentIdx];
        if (!snap) return;
        status = 'question_review';
        const counts: Record<string, number> = { ...currentOptionCounts };
        for (const bot of botProfiles) {
          const isBotRight = Math.random() < bot.skill;
          const bScore = scores.get(bot.participantId)!;
          if (isBotRight) {
            bScore.score += snap.marksOverride ?? snap.snapshot.marks;
            bScore.correctCount += 1;
          }
          bScore.totalTimeMs += 2500 + Math.round(Math.random() * 6000);
          if (snap.snapshot.options.length > 0) {
            const correctId =
              snap.snapshot.answerKey?.type === 'single_mcq'
                ? snap.snapshot.answerKey.correctOptionId
                : snap.snapshot.options[0]!.id;
            const chosenId = isBotRight
              ? correctId
              : snap.snapshot.options[Math.floor(Math.random() * snap.snapshot.options.length)]!.id;
            counts[chosenId] = (counts[chosenId] ?? 0) + 1;
          }
        }
        const lb = syncStandings();
        const selfEntry = lb.find((e) => e.participantId === selfId) ?? null;
        setReview({
          type: 'question_review',
          questionVersionId: snap.questionVersionId,
          correctAnswer: snap.snapshot.answerKey,
          explanationMd: snap.snapshot.explanationMd,
          optionCounts: counts,
          leaderboard: lb,
          selfRank: selfEntry?.rank ?? null,
          selfScore: selfEntry?.score ?? null,
        });
        setRoomState((prev) => (prev ? { ...prev, status: 'question_review', phaseDeadlineMs: null } : prev));
        for (const k of Object.keys(currentOptionCounts)) delete currentOptionCounts[k];
      };

      const endQuiz = () => {
        status = 'ended';
        const lb = syncStandings();
        const selfEntry = lb.find((e) => e.participantId === selfId) ?? null;
        const maxPossible = snapshots.reduce((s, x) => s + (x.marksOverride ?? x.snapshot.marks), 0);
        const flushedId = recordDemoLiveAttempts(
          quiz.id,
          lb.map((entry) => ({
            participantId: entry.participantId,
            displayName: entry.displayName,
            score: entry.score,
            maxScore: maxPossible,
            correctCount: entry.correctCount,
            incorrectCount: Math.max(0, snapshots.length - entry.correctCount),
            unansweredCount: 0,
          }))
        );
        setQuizEnded({
          type: 'quiz_ended',
          leaderboard: lb,
          selfRank: selfEntry?.rank ?? null,
          selfScore: selfEntry?.score ?? null,
          flushedAttemptId: flushedId,
        });
        setRoomState((prev) => (prev ? { ...prev, status: 'ended', phaseDeadlineMs: null } : prev));
      };

      setConnectionStatus('connected');
      setErrorCode(null);
      setErrorMessage(null);
      setLobby(
        Array.from(scores.entries()).map(([participantId, s]) => ({
          participantId,
          displayName: s.displayName,
          isConnected: true,
        }))
      );
      setParticipantCount(scores.size);
      setRoomState({
        type: 'room_state',
        quizId: quiz.id,
        status: 'lobby',
        currentIndex: -1,
        totalQuestions: snapshots.length,
        phaseDeadlineMs: null,
        pausedRemainingMs: null,
        serverNowMs: Date.now(),
        participantCount: scores.size,
        selfParticipantId: selfId,
        isHost,
      });
      syncStandings();

      let autoRevealTimer: number | null = null;
      let autoNextTimer: number | null = null;

      // If a participant joins a demo live game directly, auto-start after 2.2s so they experience the game show!
      const autoStartTimer = !isHost
        ? window.setTimeout(() => {
            if (status === 'lobby') pushQuestion(0);
          }, 2200)
        : null;

      demoCommandHandlerRef.current = (msg: LiveClientMessage): boolean => {
        switch (msg.type) {
          case 'host_start':
            pushQuestion(0);
            return true;
          case 'host_pause':
            if (status === 'question_active' && phaseDeadlineMs !== null) {
              pausedRemainingMsLocal = Math.max(0, phaseDeadlineMs - Date.now());
              status = 'paused';
              setPausedRemainingMs(pausedRemainingMsLocal);
              setRoomState((prev) => (prev ? { ...prev, status: 'paused', pausedRemainingMs: pausedRemainingMsLocal } : prev));
            }
            return true;
          case 'host_resume':
            if (status === 'paused') {
              status = 'question_active';
              phaseDeadlineMs = Date.now() + (pausedRemainingMsLocal ?? 15_000);
              pausedRemainingMsLocal = null;
              setPausedRemainingMs(null);
              setCurrentQuestion((prev) => (prev && phaseDeadlineMs ? { ...prev, phaseDeadlineMs } : prev));
              setRoomState((prev) => (prev ? { ...prev, status: 'question_active', phaseDeadlineMs, pausedRemainingMs: null } : prev));
            }
            return true;
          case 'host_reveal':
            revealQuestion();
            return true;
          case 'host_next':
            if (currentIdx + 1 < snapshots.length) {
              pushQuestion(currentIdx + 1);
            } else {
              endQuiz();
            }
            return true;
          case 'host_end':
            endQuiz();
            return true;
          case 'submit_answer': {
            const snap = snapshots[currentIdx];
            if (!snap || status !== 'question_active') return false;
            if (msg.answer.type === 'single_mcq') {
              currentOptionCounts[msg.answer.optionId] = (currentOptionCounts[msg.answer.optionId] ?? 0) + 1;
            }
            const submittedAns = msg.answer;
            let right = false;
            const ak = snap.snapshot.answerKey;
            if (ak?.type === 'single_mcq' && submittedAns.type === 'single_mcq') {
              right = ak.correctOptionId === submittedAns.optionId;
            } else if (ak?.type === 'true_false' && submittedAns.type === 'true_false') {
              right = ak.correctBoolean === submittedAns.value;
            } else if (ak?.type === 'multi_mcq' && submittedAns.type === 'multi_mcq') {
              right =
                ak.correctOptionIds.length === submittedAns.optionIds.length &&
                ak.correctOptionIds.every((id) => submittedAns.optionIds.includes(id));
            }
            const selfEntry = scores.get(selfId);
            if (selfEntry && right) {
              selfEntry.score += snap.marksOverride ?? snap.snapshot.marks;
              selfEntry.correctCount += 1;
            }
            if (selfEntry) {
              selfEntry.totalTimeMs += 3000;
            }
            setSubmission({
              questionVersionId: msg.questionVersionId,
              answer: msg.answer,
              idempotencyKey: msg.idempotencyKey,
              status: 'accepted',
            });
            syncStandings();
            if (!isHost) {
              autoRevealTimer = window.setTimeout(() => {
                revealQuestion();
                autoNextTimer = window.setTimeout(() => {
                  if (currentIdx + 1 < snapshots.length) pushQuestion(currentIdx + 1);
                  else endQuiz();
                }, 2600);
              }, 800);
            }
            return true;
          }
          default:
            return true;
        }
      };

      return () => {
        demoCommandHandlerRef.current = null;
        if (autoStartTimer !== null) window.clearTimeout(autoStartTimer);
        if (autoRevealTimer !== null) window.clearTimeout(autoRevealTimer);
        if (autoNextTimer !== null) window.clearTimeout(autoNextTimer);
      };
    }

    let cancelled = false;
    terminalStopRef.current = false;
    initialWsUrlUsedRef.current = false;

    const scheduleReconnect = () => {
      if (cancelled || terminalStopRef.current) {
        setConnectionStatus('disconnected');
        return;
      }
      const nextAttempt = attemptRef.current + 1;
      attemptRef.current = nextAttempt;
      setReconnectAttempt(nextAttempt);
      setConnectionStatus('reconnecting');

      const baseDelay = Math.min(15_000, 500 * Math.pow(2, nextAttempt - 1));
      const jitter = 0.7 + Math.random() * 0.6;
      const delayMs = Math.round(baseDelay * jitter);

      reconnectTimerRef.current = window.setTimeout(() => {
        if (!cancelled && !terminalStopRef.current) {
          void connect();
        }
      }, delayMs);
    };

    const connect = async () => {
      clearTimers();
      if (wsRef.current) {
        try {
          wsRef.current.close(1000, 'Reconnecting');
        } catch {
          // Ignore
        }
        wsRef.current = null;
      }

      if (cancelled || terminalStopRef.current) return;
      setConnectionStatus(attemptRef.current > 0 ? 'reconnecting' : 'connecting');

      let targetRelativeWsUrl = '';
      if (!initialWsUrlUsedRef.current && initialWsUrl) {
        initialWsUrlUsedRef.current = true;
        targetRelativeWsUrl = initialWsUrl;
      } else {
        try {
          const ticketRes = await liveApi.createTicket(joinCode, {
            passcode: passcode || undefined,
            identifier: identifier || undefined,
            cohostToken: cohostToken || undefined,
          });
          targetRelativeWsUrl = ticketRes.wsUrl;
        } catch (err) {
          if (cancelled) return;
          if (err instanceof ApiError) {
            setErrorCode(err.code);
            setErrorMessage(err.message);
            if (
              err.code === 'BANNED' ||
              err.code === 'LATE_JOIN_DISABLED' ||
              err.code === 'QUIZ_ENDED' ||
              err.code === 'INVALID_PASSCODE' ||
              err.code === 'NOT_ON_ROSTER' ||
              err.code === 'INVALID_COHOST_TOKEN'
            ) {
              terminalStopRef.current = true;
              setConnectionStatus('disconnected');
              return;
            }
          } else {
            setErrorMessage('Network unreachable while requesting live ticket.');
          }
          scheduleReconnect();
          return;
        }
      }

      if (cancelled || terminalStopRef.current) return;

      const ws = new WebSocket(buildLiveWebSocketUrl(targetRelativeWsUrl));
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close(1000);
          return;
        }
        attemptRef.current = 0;
        setReconnectAttempt(0);
        setConnectionStatus('connected');
        setErrorMessage(null);
        setErrorCode(null);

        ws.send(JSON.stringify({ type: 'ping', clientTimeMs: Date.now() }));
        pingIntervalRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping', clientTimeMs: Date.now() }));
          }
        }, 20_000);

        if (activeNameRef.current.trim()) {
          ws.send(
            JSON.stringify({
              type: 'join',
              displayName: activeNameRef.current.trim(),
              passcode: passcode || undefined,
            } satisfies LiveClientMessage)
          );
        }
      };

      ws.onmessage = (event) => {
        if (cancelled || typeof event.data !== 'string') return;
        let msg: LiveServerMessage;
        try {
          msg = JSON.parse(event.data) as LiveServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'pong': {
            const now = Date.now();
            const midpoint = (msg.clientTimeMs + now) / 2;
            hasRttPongRef.current = true;
            setClockOffsetMs(Math.round(msg.serverNowMs - midpoint));
            break;
          }

          case 'room_state': {
            if (!hasRttPongRef.current) {
              setClockOffsetMs(msg.serverNowMs - Date.now());
            }
            setRoomState(msg);
            setParticipantCount(msg.participantCount);
            if (msg.status !== 'paused') {
              setPausedRemainingMs(msg.pausedRemainingMs);
            }
            break;
          }

          case 'lobby_update': {
            setLobby(msg.participants);
            setParticipantCount(msg.participantCount);
            break;
          }

          case 'question_push': {
            if (!hasRttPongRef.current) {
              setClockOffsetMs(msg.serverNowMs - Date.now());
            }
            setCurrentQuestion(msg);
            setReview(null);
            setPausedRemainingMs(null);
            setRoomState((prev) =>
              prev
                ? {
                    ...prev,
                    status: 'question_active',
                    currentIndex: msg.currentIndex,
                    totalQuestions: msg.totalQuestions,
                    phaseDeadlineMs: msg.phaseDeadlineMs,
                    pausedRemainingMs: null,
                    serverNowMs: msg.serverNowMs,
                  }
                : prev
            );

            setSubmission((prev) => {
              if (prev && prev.questionVersionId === msg.question.questionVersionId) {
                return prev;
              }
              return null;
            });

            if (
              pendingRetryRef.current &&
              pendingRetryRef.current.questionVersionId === msg.question.questionVersionId &&
              ws.readyState === WebSocket.OPEN
            ) {
              ws.send(
                JSON.stringify({
                  type: 'submit_answer',
                  ...pendingRetryRef.current,
                } satisfies LiveClientMessage)
              );
            } else if (
              pendingRetryRef.current &&
              pendingRetryRef.current.questionVersionId !== msg.question.questionVersionId
            ) {
              pendingRetryRef.current = null;
            }
            break;
          }

          case 'paused': {
            setPausedRemainingMs(msg.pausedRemainingMs);
            setRoomState((prev) =>
              prev
                ? {
                    ...prev,
                    status: 'paused',
                    phaseDeadlineMs: null,
                    pausedRemainingMs: msg.pausedRemainingMs,
                  }
                : prev
            );
            break;
          }

          case 'resumed': {
            setPausedRemainingMs(null);
            setCurrentQuestion((prev) =>
              prev ? { ...prev, phaseDeadlineMs: msg.phaseDeadlineMs } : prev
            );
            setRoomState((prev) =>
              prev
                ? {
                    ...prev,
                    status: 'question_active',
                    phaseDeadlineMs: msg.phaseDeadlineMs,
                    pausedRemainingMs: null,
                  }
                : prev
            );
            break;
          }

          case 'answer_ack': {
            if (
              pendingRetryRef.current &&
              pendingRetryRef.current.idempotencyKey === msg.idempotencyKey
            ) {
              pendingRetryRef.current = null;
            }
            setSubmission((prev) => {
              if (!prev || prev.questionVersionId !== msg.questionVersionId) {
                return prev;
              }
              return {
                ...prev,
                status: msg.accepted ? 'accepted' : 'rejected',
              };
            });
            break;
          }

          case 'question_review': {
            pendingRetryRef.current = null;
            setReview(msg);
            setLeaderboard(msg.leaderboard);
            setSelfRank(msg.selfRank);
            setSelfScore(msg.selfScore);
            setPausedRemainingMs(null);
            setRoomState((prev) =>
              prev ? { ...prev, status: 'question_review', phaseDeadlineMs: null } : prev
            );
            break;
          }

          case 'leaderboard_update': {
            setLeaderboard(msg.leaderboard);
            if (msg.selfRank !== null) setSelfRank(msg.selfRank);
            if (msg.selfScore !== null) setSelfScore(msg.selfScore);
            break;
          }

          case 'quiz_ended': {
            pendingRetryRef.current = null;
            setQuizEnded(msg);
            setLeaderboard(msg.leaderboard);
            setSelfRank(msg.selfRank);
            setSelfScore(msg.selfScore);
            setRoomState((prev) =>
              prev ? { ...prev, status: 'ended', phaseDeadlineMs: null } : prev
            );
            break;
          }

          case 'kicked': {
            terminalStopRef.current = true;
            setKickedInfo({ banned: msg.banned, reason: msg.reason });
            setConnectionStatus('disconnected');
            break;
          }

          case 'error': {
            setErrorCode(msg.code);
            setErrorMessage(msg.message);
            if (msg.code === 'LATE_JOIN_DISABLED' || msg.code === 'QUIZ_ENDED') {
              terminalStopRef.current = true;
            }
            break;
          }
        }
      };

      ws.onclose = (ev) => {
        clearTimers();
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (cancelled) return;
        if (TERMINAL_CLOSE_CODES.has(ev.code) || terminalStopRef.current) {
          setConnectionStatus('disconnected');
          return;
        }
        scheduleReconnect();
      };

      ws.onerror = () => {
        // onclose handles reconnect scheduling
      };
    };

    connectFnRef.current = () => {
      attemptRef.current = 0;
      void connect();
    };

    const handleOnline = () => {
      if (!cancelled && !terminalStopRef.current && (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN)) {
        attemptRef.current = 0;
        void connect();
      }
    };

    window.addEventListener('online', handleOnline);
    void connect();

    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
      clearTimers();
      if (wsRef.current) {
        try {
          wsRef.current.close(1000, 'Unmount');
        } catch {
          // Ignore
        }
        wsRef.current = null;
      }
    };
  }, [enabled, joinCode, passcode, identifier, cohostToken, initialWsUrl, clearTimers]);

  const joinWithDisplayName = React.useCallback(
    (nextName: string) => {
      const cleaned = nextName.trim();
      if (!cleaned) return;
      activeNameRef.current = cleaned;
      setErrorMessage(null);
      setErrorCode(null);
      sendRaw({
        type: 'join',
        displayName: cleaned,
        passcode: passcode || undefined,
      });
    },
    [passcode, sendRaw]
  );

  const submitAnswer = React.useCallback(
    (questionVersionId: string, answer: SubmittedAnswerValue) => {
      const idempotencyKey = generateIdempotencyKey();
      setSubmission({
        questionVersionId,
        answer,
        idempotencyKey,
        status: 'optimistic',
      });
      pendingRetryRef.current = { questionVersionId, answer, idempotencyKey };
      sendRaw({
        type: 'submit_answer',
        questionVersionId,
        answer,
        idempotencyKey,
      });
    },
    [sendRaw]
  );

  const reconnectNow = React.useCallback(() => {
    terminalStopRef.current = false;
    setErrorCode(null);
    setErrorMessage(null);
    connectFnRef.current?.();
  }, []);

  const clearError = React.useCallback(() => {
    setErrorCode(null);
    setErrorMessage(null);
  }, []);

  return {
    connectionStatus,
    reconnectAttempt,
    clockOffsetMs,
    roomState,
    lobby,
    participantCount,
    currentQuestion,
    pausedRemainingMs,
    review,
    leaderboard,
    selfRank,
    selfScore,
    quizEnded,
    kickedInfo,
    errorMessage,
    errorCode,
    submission,
    clearError,
    sendCommand: sendRaw,
    joinWithDisplayName,
    submitAnswer,
    reconnectNow,
  };
}
