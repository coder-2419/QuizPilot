import type { SessionActor, User, UserRole } from '@quizpilot/shared';

export interface AuthProvidersStatus {
  github: boolean;
  google: boolean;
  localDev: boolean;
  magicLink: boolean;
}

export interface AuthMeResponse {
  actor: SessionActor | null;
  user: User | null;
  providers: AuthProvidersStatus;
}

export interface MagicLinkRequestResponse {
  ok: boolean;
  delivered: boolean;
  mode: 'email' | 'local_preview';
  previewToken?: string;
  previewUrl?: string;
}

export interface GuestJoinResponse {
  actor: SessionActor;
  quiz: {
    id: string;
    title: string;
    mode: 'live' | 'scheduled' | 'practice';
    joinCode: string;
    accessMode: 'open_guest' | 'passcode' | 'roster_verified';
    status: string;
  };
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly issues?: Array<{ path: string; message: string }>
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type') && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers,
  });

  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');
  const payload = isJson ? ((await response.json()) as Record<string, unknown>) : null;

  if (!response.ok) {
    const errObj = payload?.error as
      | { code?: string; message?: string; issues?: Array<{ path: string; message: string }> }
      | undefined;
    throw new ApiError(
      response.status,
      errObj?.code ?? 'REQUEST_FAILED',
      errObj?.message ?? `Request failed (${response.status})`,
      errObj?.issues
    );
  }

  return payload as T;
}

export const authApi = {
  me: () => apiRequest<AuthMeResponse>('/api/auth/me'),

  localDevLogin: (input: { email: string; name?: string; role: UserRole }) =>
    apiRequest<{ user: User; actor: SessionActor }>('/api/auth/local-dev', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  requestMagicLink: (input: { email: string; redirectTo?: string }) =>
    apiRequest<MagicLinkRequestResponse>('/api/auth/magic-link/request', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  verifyMagicLink: (token: string) =>
    apiRequest<{ user: User; actor: SessionActor; redirectTo: string }>(
      '/api/auth/magic-link/verify',
      {
        method: 'POST',
        body: JSON.stringify({ token }),
      }
    ),

  guestJoin: (input: {
    joinCode: string;
    displayName: string;
    passcode?: string;
    identifier?: string;
  }) =>
    apiRequest<GuestJoinResponse>('/api/auth/guest-join', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  logout: () =>
    apiRequest<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
    }),
};
