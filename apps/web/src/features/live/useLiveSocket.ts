import * as React from 'react';
import type {
  LeaderboardEntry,
  LiveClientMessage,
  LiveServerMessage,
  SubmittedAnswerValue,
} from '@quizpilot/shared';
import { ApiError } from '../../lib/api.js';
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
