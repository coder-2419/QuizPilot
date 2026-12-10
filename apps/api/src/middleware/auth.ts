import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { SessionActor, UserRole } from '@quizpilot/shared';
import type { AppEnv, Bindings } from '../env.js';
import {
  createSignedToken,
  getSessionSecret,
  sha256Hex,
  verifySignedToken,
} from '../lib/crypto.js';

export const SESSION_COOKIE_NAME = 'qp_session';
export const GUEST_COOKIE_NAME = 'qp_guest';
export const OAUTH_STATE_COOKIE_NAME = 'qp_oauth_state';

export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
export const GUEST_TTL_SECONDS = 60 * 60 * 12; // 12 hours

export interface SessionTokenClaims extends Record<string, unknown> {
  kind: 'session';
  sid: string;
  uid: string;
  role: UserRole;
  exp: number;
}

export interface GuestTokenClaims extends Record<string, unknown> {
  kind: 'guest';
  guestId: string;
  scopedQuizId: string;
  displayName: string;
  exp: number;
}

type AnyTokenClaims = SessionTokenClaims | GuestTokenClaims;

interface SessionJoinRow {
  session_id: string;
  expires_at: string;
  revoked_at: string | null;
  user_id: string;
  email: string;
  name: string;
  role: UserRole;
}

function shouldUseSecureCookies(c: Context<AppEnv>): boolean {
  if (c.req.url.startsWith('https://')) {
    return true;
  }
  return c.env.ENVIRONMENT !== 'local' && c.env.ENVIRONMENT !== 'test';
}

export function getCookieSecurity(c: Context<AppEnv>): {
  secure: boolean;
  sameSite: 'Lax' | 'None';
} {
  const secure = shouldUseSecureCookies(c);
  if (!secure) {
    return { secure: false, sameSite: 'Lax' };
  }
  const reqOrigin = new URL(c.req.url).origin;
  const origins = (c.env.APP_ORIGIN ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const isCrossOrigin = origins.some((o) => o !== reqOrigin);
  return {
    secure: true,
    sameSite: isCrossOrigin ? 'None' : 'Lax',
  };
}

export async function issueSessionToken(
  env: Pick<Bindings, 'SESSION_SECRET' | 'ENVIRONMENT'>,
  params: { sessionId: string; userId: string; role: UserRole; ttlSeconds?: number }
): Promise<{ token: string; tokenHash: string; expiresAt: string }> {
  const ttl = params.ttlSeconds ?? SESSION_TTL_SECONDS;
  const expMs = Date.now() + ttl * 1000;
  const secret = getSessionSecret(env);
  const token = await createSignedToken<SessionTokenClaims>(secret, {
    kind: 'session',
    sid: params.sessionId,
    uid: params.userId,
    role: params.role,
    exp: expMs,
  });
  const tokenHash = await sha256Hex(token);
  return {
    token,
    tokenHash,
    expiresAt: new Date(expMs).toISOString(),
  };
}

export async function issueGuestToken(
  env: Pick<Bindings, 'SESSION_SECRET' | 'ENVIRONMENT'>,
  params: { guestId: string; scopedQuizId: string; displayName: string; ttlSeconds?: number }
): Promise<{ token: string; expiresAt: string }> {
  const ttl = params.ttlSeconds ?? GUEST_TTL_SECONDS;
  const expMs = Date.now() + ttl * 1000;
  const secret = getSessionSecret(env);
  const token = await createSignedToken<GuestTokenClaims>(secret, {
    kind: 'guest',
    guestId: params.guestId,
    scopedQuizId: params.scopedQuizId,
    displayName: params.displayName,
    exp: expMs,
  });
  return {
    token,
    expiresAt: new Date(expMs).toISOString(),
  };
}

export function setSessionCookie(
  c: Context<AppEnv>,
  token: string,
  maxAgeSeconds = SESSION_TTL_SECONDS
): void {
  const { secure, sameSite } = getCookieSecurity(c);
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite,
    secure,
    path: '/',
    maxAge: maxAgeSeconds,
  });
}

export function setGuestCookie(
  c: Context<AppEnv>,
  token: string,
  maxAgeSeconds = GUEST_TTL_SECONDS
): void {
  const { secure, sameSite } = getCookieSecurity(c);
  setCookie(c, GUEST_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite,
    secure,
    path: '/',
    maxAge: maxAgeSeconds,
  });
}

export function clearAuthCookies(c: Context<AppEnv>): void {
  const { secure, sameSite } = getCookieSecurity(c);
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/', secure, sameSite });
  deleteCookie(c, GUEST_COOKIE_NAME, { path: '/', secure, sameSite });
}

async function resolveSessionActorFromToken(
  env: Bindings,
  token: string
): Promise<SessionActor | null> {
  let secret: string;
  try {
    secret = getSessionSecret(env);
  } catch {
    return null;
  }

  const claims = await verifySignedToken<AnyTokenClaims>(secret, token);
  if (!claims) {
    return null;
  }

  if (claims.kind === 'guest') {
    if (!claims.guestId || !claims.scopedQuizId || !claims.displayName) {
      return null;
    }
    return {
      userId: null,
      guestId: claims.guestId,
      email: null,
      name: claims.displayName,
      role: 'participant',
      isGuest: true,
      scopedQuizId: claims.scopedQuizId,
    };
  }

  if (claims.kind === 'session') {
    const tokenHash = await sha256Hex(token);
    const row = await env.DB.prepare(
      `SELECT s.id AS session_id, s.expires_at, s.revoked_at,
              u.id AS user_id, u.email, u.name, u.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = ?1 AND s.token_hash = ?2`
    )
      .bind(claims.sid, tokenHash)
      .first<SessionJoinRow>();

    if (!row || row.revoked_at !== null) {
      return null;
    }
    if (row.expires_at <= new Date().toISOString()) {
      return null;
    }

    return {
      userId: row.user_id,
      guestId: null,
      email: row.email,
      name: row.name,
      role: row.role,
      isGuest: false,
      scopedQuizId: null,
    };
  }

  return null;
}

export const attachSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  const authHeader = c.req.header('authorization');
  let actor: SessionActor | null = null;

  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      actor = await resolveSessionActorFromToken(c.env, bearer);
    }
  }

  if (!actor) {
    const sessionCookie = getCookie(c, SESSION_COOKIE_NAME);
    if (sessionCookie) {
      actor = await resolveSessionActorFromToken(c.env, sessionCookie);
    }
  }

  if (!actor) {
    const guestCookie = getCookie(c, GUEST_COOKIE_NAME);
    if (guestCookie) {
      actor = await resolveSessionActorFromToken(c.env, guestCookie);
    }
  }

  c.set('actor', actor);
  await next();
};

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const actor = c.get('actor');
  if (!actor || actor.isGuest || !actor.userId) {
    return c.json(
      {
        error: {
          code: 'UNAUTHORIZED',
          message: 'Authentication required. Please sign in to continue.',
        },
      },
      401
    );
  }
  await next();
};

export const requireActor: MiddlewareHandler<AppEnv> = async (c, next) => {
  const actor = c.get('actor');
  if (!actor) {
    return c.json(
      {
        error: {
          code: 'UNAUTHORIZED',
          message: 'Session or guest token required.',
        },
      },
      401
    );
  }
  await next();
};

export function requireRole(...allowedRoles: UserRole[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const actor = c.get('actor');
    if (!actor) {
      return c.json(
        {
          error: {
            code: 'UNAUTHORIZED',
            message: 'Authentication required for this action.',
          },
        },
        401
      );
    }
    if (actor.isGuest || !actor.userId || !allowedRoles.includes(actor.role)) {
      return c.json(
        {
          error: {
            code: 'FORBIDDEN',
            message: `Insufficient permissions. Required role: ${allowedRoles.join(' or ')}.`,
          },
        },
        403
      );
    }
    await next();
  };
}
