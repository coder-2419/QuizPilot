import type {
  LiveRoomStatus,
  QuizAccessMode,
  QuizConfig,
  QuizMode,
  QuizStatus,
  ResultsReleaseMode,
} from '@quizpilot/shared';
import { apiRequest } from '../../lib/api.js';
import { getConfiguredApiBase } from '../../lib/localDemoEngine.js';

export interface LiveSessionListItem {
  id: string;
  title: string;
  description: string | null;
  joinCode: string;
  accessMode: QuizAccessMode;
  status: QuizStatus;
  durationSec: number | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LiveRoomStatusInfo {
  initialized: boolean;
  quizId?: string;
  joinCode?: string;
  status?: LiveRoomStatus;
  currentIndex?: number;
  totalQuestions?: number;
  phaseDeadlineMs?: number | null;
  pausedRemainingMs?: number | null;
  participantCount?: number;
  connectedSockets?: number;
  lateJoinAllowed?: boolean;
  profanityFilterEnabled?: boolean;
}

export interface LiveStateResponse {
  quiz: {
    id: string;
    title: string;
    description: string | null;
    mode: QuizMode;
    joinCode: string;
    accessMode: QuizAccessMode;
    hasPasscode: boolean;
    status: QuizStatus;
    durationSec: number | null;
    resultsReleaseMode: ResultsReleaseMode;
    config: QuizConfig;
  };
  isHost: boolean;
  room: LiveRoomStatusInfo;
}

export interface LiveInitResponse {
  ok: boolean;
  alreadyInitialized: boolean;
  quizId: string;
  joinCode: string;
  status: LiveRoomStatus;
  currentIndex: number;
  totalQuestions: number;
  questionDurationSec: number;
  cohostToken: string | null;
}

export interface LiveTicketResponse {
  ticket: string;
  wsUrl: string;
  quizId: string;
  joinCode: string;
  isHost: boolean;
  expiresAt: string;
}

export function buildLiveWebSocketUrl(relativeWsUrl: string): string {
  const apiBase = getConfiguredApiBase();
  if (apiBase) {
    const wsBase = apiBase.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://');
    return `${wsBase}${relativeWsUrl}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${relativeWsUrl}`;
}

export function liveAssetUrl(joinCode: string, key: string): string {
  return `${getConfiguredApiBase()}/api/live/${encodeURIComponent(joinCode)}/assets?key=${encodeURIComponent(key)}`;
}

export const liveApi = {
  listSessions: () =>
    apiRequest<{ sessions: LiveSessionListItem[] }>('/api/live/sessions'),

  getState: (code: string) =>
    apiRequest<LiveStateResponse>(`/api/live/${encodeURIComponent(code.trim().toUpperCase())}/state`),

  initRoom: (
    code: string,
    body?: { questionDurationSec?: number; rotateCohostToken?: boolean }
  ) =>
    apiRequest<LiveInitResponse>(
      `/api/live/${encodeURIComponent(code.trim().toUpperCase())}/init`,
      {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      }
    ),

  rotateCohostToken: (code: string) =>
    apiRequest<{ ok: boolean; cohostToken: string }>(
      `/api/live/${encodeURIComponent(code.trim().toUpperCase())}/cohost-token`,
      { method: 'POST' }
    ),

  claimCohost: (code: string, cohostToken: string) =>
    apiRequest<LiveTicketResponse & { ok: boolean }>(
      `/api/live/${encodeURIComponent(code.trim().toUpperCase())}/cohost-claim`,
      {
        method: 'POST',
        body: JSON.stringify({ cohostToken }),
      }
    ),

  createTicket: (
    code: string,
    body?: { passcode?: string; identifier?: string; cohostToken?: string }
  ) =>
    apiRequest<LiveTicketResponse>(
      `/api/live/${encodeURIComponent(code.trim().toUpperCase())}/ticket`,
      {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      }
    ),
};
