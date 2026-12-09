import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  guestJoinSchema,
  localDevLoginSchema,
  magicLinkRequestSchema,
  magicLinkVerifySchema,
  type SessionActor,
  type User,
  type UserRole,
} from '@quizpilot/shared';
import type { AppEnv, Bindings } from '../env.js';
import {
  createSignedToken,
  getSessionSecret,
  randomId,
  randomToken,
  sha256Hex,
  verifySignedToken,
} from '../lib/crypto.js';
import { parseJsonBody } from '../lib/validation.js';
import {
  clearAuthCookies,
  issueGuestToken,
  issueSessionToken,
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  setGuestCookie,
  setSessionCookie,
} from '../middleware/auth.js';
import { authRateLimit, joinRateLimit } from '../middleware/rateLimit.js';

interface UserRow {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  role: UserRole;
  created_at: string;
  updated_at: string;
}

interface MagicLinkRow {
  id: string;
  email: string;
  redirect_to: string | null;
  expires_at: string;
  consumed_at: string | null;
}

interface QuizLookupRow {
  id: string;
  title: string;
  mode: 'live' | 'scheduled' | 'practice';
  join_code: string;
  passcode_hash: string | null;
  access_mode: 'open_guest' | 'passcode' | 'roster_verified';
  status: 'draft' | 'published' | 'active' | 'closed' | 'archived';
}

interface OAuthStateClaims extends Record<string, unknown> {
  state: string;
  provider: 'github' | 'google';
  redirectTo: string;
  exp: number;
}

function mapUserRow(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatar_url,
    role: row.role,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function sanitizeRedirectPath(raw: string | undefined | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/';
  }
  return raw;
}

function getAppOrigin(env: Bindings, requestUrl: string): string {
  if (env.APP_ORIGIN?.trim()) {
    return env.APP_ORIGIN.trim().replace(/\/+$/, '');
  }
  const url = new URL(requestUrl);
  return `${url.protocol}//${url.host}`;
}

async function createUserSession(
  env: Bindings,
  user: User,
  userAgent: string | null
): Promise<string> {
  const sessionId = randomId('sess');
  const now = new Date().toISOString();
  const { token, tokenHash, expiresAt } = await issueSessionToken(env, {
    sessionId,
    userId: user.id,
    role: user.role,
  });

  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, revoked_at, user_agent, created_at)
     VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6)`
  )
    .bind(sessionId, user.id, tokenHash, expiresAt, userAgent, now)
    .run();

  return token;
}

async function upsertUserAccount(
  env: Bindings,
  params: {
    email: string;
    name: string;
    avatarUrl?: string | null;
    defaultRole?: UserRole;
    updateRoleIfExists?: UserRole;
    oauth?: { provider: 'github' | 'google'; providerAccountId: string };
  }
): Promise<User> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const now = new Date().toISOString();

  let existing: UserRow | null = null;

  if (params.oauth) {
    existing = await env.DB.prepare(
      `SELECT u.*
       FROM oauth_accounts oa
       JOIN users u ON u.id = oa.user_id
       WHERE oa.provider = ?1 AND oa.provider_account_id = ?2`
    )
      .bind(params.oauth.provider, params.oauth.providerAccountId)
      .first<UserRow>();
  }

  if (!existing) {
    existing = await env.DB.prepare('SELECT * FROM users WHERE email = ?1')
      .bind(normalizedEmail)
      .first<UserRow>();
  }

  if (existing) {
    const nextRole = params.updateRoleIfExists ?? existing.role;
    const nextName = params.name.trim() || existing.name;
    const nextAvatar = params.avatarUrl ?? existing.avatar_url;

    await env.DB.prepare(
      `UPDATE users
       SET name = ?1, avatar_url = ?2, role = ?3, updated_at = ?4
       WHERE id = ?5`
    )
      .bind(nextName, nextAvatar, nextRole, now, existing.id)
      .run();

    if (params.oauth) {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO oauth_accounts (id, user_id, provider, provider_account_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)`
      )
        .bind(
          randomId('oauth'),
          existing.id,
          params.oauth.provider,
          params.oauth.providerAccountId,
          now
        )
        .run();
    }

    return {
      ...mapUserRow(existing),
      name: nextName,
      avatarUrl: nextAvatar,
      role: nextRole,
      updatedAt: now,
    };
  }

  const userId = randomId('usr');
  const role: UserRole = params.defaultRole ?? 'creator';
  const name = params.name.trim() || normalizedEmail.split('@')[0] || 'QuizPilot User';
  const avatarUrl = params.avatarUrl ?? null;

  await env.DB.prepare(
    `INSERT INTO users (id, email, name, avatar_url, role, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
  )
    .bind(userId, normalizedEmail, name, avatarUrl, role, now, now)
    .run();

  if (params.oauth) {
    await env.DB.prepare(
      `INSERT INTO oauth_accounts (id, user_id, provider, provider_account_id, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5)`
    )
      .bind(
        randomId('oauth'),
        userId,
        params.oauth.provider,
        params.oauth.providerAccountId,
        now
      )
      .run();
  }

  return {
    id: userId,
    email: normalizedEmail,
    name,
    avatarUrl,
    role,
    createdAt: now,
    updatedAt: now,
  };
}

function buildActorFromUser(user: User): SessionActor {
  return {
    userId: user.id,
    guestId: null,
    email: user.email,
    name: user.name,
    role: user.role,
    isGuest: false,
    scopedQuizId: null,
  };
}

export const authRoutes = new Hono<AppEnv>();

authRoutes.get('/me', async (c) => {
  const actor = c.get('actor');
  let user: User | null = null;

  if (actor && !actor.isGuest && actor.userId) {
    const row = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?1')
      .bind(actor.userId)
      .first<UserRow>();
    if (row) {
      user = mapUserRow(row);
    }
  }

  return c.json({
    actor,
    user,
    providers: {
      github: Boolean(c.env.GITHUB_CLIENT_ID && c.env.GITHUB_CLIENT_SECRET),
      google: Boolean(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET),
      localDev: c.env.ENVIRONMENT === 'local',
      magicLink: true,
    },
  });
});

authRoutes.post('/local-dev', authRateLimit, async (c) => {
  if (c.env.ENVIRONMENT !== 'local') {
    return c.json(
      {
        error: {
          code: 'FORBIDDEN',
          message: 'Local development login is disabled in this environment.',
        },
      },
      403
    );
  }

  const parsed = await parseJsonBody(c, localDevLoginSchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  const user = await upsertUserAccount(c.env, {
    email: parsed.data.email,
    name: parsed.data.name ?? parsed.data.email.split('@')[0] ?? 'Local Creator',
    defaultRole: parsed.data.role,
    updateRoleIfExists: parsed.data.role,
  });

  const token = await createUserSession(c.env, user, c.req.header('user-agent') ?? null);
  setSessionCookie(c, token);

  return c.json({
    user,
    actor: buildActorFromUser(user),
  });
});

authRoutes.post('/magic-link/request', authRateLimit, async (c) => {
  const parsed = await parseJsonBody(c, magicLinkRequestSchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  const email = parsed.data.email.toLowerCase();
  const redirectTo = sanitizeRedirectPath(parsed.data.redirectTo);
  const rawToken = randomToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 15 * 60_000).toISOString();

  await c.env.DB.prepare(
    `INSERT INTO magic_link_tokens (id, email, token_hash, redirect_to, expires_at, consumed_at, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6)`
  )
    .bind(randomId('ml'), email, tokenHash, redirectTo, expiresAt, now.toISOString())
    .run();

  const origin = getAppOrigin(c.env, c.req.url);
  const loginUrl = `${origin}/auth/verify?token=${encodeURIComponent(rawToken)}`;

  if (c.env.RESEND_API_KEY) {
    const emailFrom = c.env.EMAIL_FROM ?? 'QuizPilot <noreply@quizpilot.local>';
    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${c.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: emailFrom,
        to: [email],
        subject: 'Sign in to QuizPilot',
        text: `Sign in to QuizPilot using this one-time link (valid for 15 minutes): ${loginUrl}`,
      }),
    });

    if (!resendRes.ok) {
      return c.json(
        {
          error: {
            code: 'EMAIL_DELIVERY_FAILED',
            message: 'Could not send magic link email. Please try again later.',
          },
        },
        502
      );
    }

    return c.json({ ok: true, delivered: true, mode: 'email' });
  }

  if (c.env.ENVIRONMENT === 'local') {
    return c.json({
      ok: true,
      delivered: true,
      mode: 'local_preview',
      previewToken: rawToken,
      previewUrl: loginUrl,
    });
  }

  return c.json(
    {
      error: {
        code: 'EMAIL_NOT_CONFIGURED',
        message: 'Passwordless email delivery is not configured on this server.',
      },
    },
    501
  );
});

async function handleMagicLinkVerification(
  c: Context<AppEnv>,
  rawToken: string
): Promise<{ ok: true; user: User; redirectTo: string } | { ok: false; response: Response }> {
  const tokenHash = await sha256Hex(rawToken);
  const row = await c.env.DB.prepare(
    `SELECT id, email, redirect_to, expires_at, consumed_at
     FROM magic_link_tokens
     WHERE token_hash = ?1`
  )
    .bind(tokenHash)
    .first<MagicLinkRow>();

  const nowIso = new Date().toISOString();
  if (!row || row.consumed_at !== null || row.expires_at <= nowIso) {
    return {
      ok: false,
      response: c.json(
        {
          error: {
            code: 'INVALID_OR_EXPIRED_TOKEN',
            message: 'This sign-in link is invalid or has expired.',
          },
        },
        400
      ),
    };
  }

  const consumeRes = await c.env.DB.prepare(
    `UPDATE magic_link_tokens
     SET consumed_at = ?1
     WHERE id = ?2 AND consumed_at IS NULL`
  )
    .bind(nowIso, row.id)
    .run();

  if ((consumeRes.meta?.changes ?? 0) !== 1) {
    return {
      ok: false,
      response: c.json(
        {
          error: {
            code: 'INVALID_OR_EXPIRED_TOKEN',
            message: 'This sign-in link has already been used.',
          },
        },
        400
      ),
    };
  }

  const user = await upsertUserAccount(c.env, {
    email: row.email,
    name: row.email.split('@')[0] ?? 'QuizPilot User',
    defaultRole: 'creator',
  });

  const sessionToken = await createUserSession(
    c.env,
    user,
    c.req.header('user-agent') ?? null
  );
  setSessionCookie(c, sessionToken);

  return {
    ok: true,
    user,
    redirectTo: sanitizeRedirectPath(row.redirect_to),
  };
}

authRoutes.post('/magic-link/verify', authRateLimit, async (c) => {
  const parsed = await parseJsonBody(c, magicLinkVerifySchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  const result = await handleMagicLinkVerification(c, parsed.data.token);
  if (!result.ok) {
    return result.response;
  }

  return c.json({
    user: result.user,
    actor: buildActorFromUser(result.user),
    redirectTo: result.redirectTo,
  });
});

authRoutes.get('/magic-link/verify', authRateLimit, async (c) => {
  const token = c.req.query('token');
  const parsed = magicLinkVerifySchema.safeParse({ token });
  if (!parsed.success) {
    return c.json(
      {
        error: {
          code: 'INVALID_OR_EXPIRED_TOKEN',
          message: 'Missing or malformed sign-in token.',
        },
      },
      400
    );
  }

  const result = await handleMagicLinkVerification(c, parsed.data.token);
  if (!result.ok) {
    return result.response;
  }

  return c.redirect(result.redirectTo, 302);
});

async function startOAuthFlow(
  c: Context<AppEnv>,
  provider: 'github' | 'google'
): Promise<Response> {
  const redirectTo = sanitizeRedirectPath(c.req.query('redirectTo'));
  const state = randomToken(24);
  const secret = getSessionSecret(c.env);
  const stateToken = await createSignedToken<OAuthStateClaims>(secret, {
    state,
    provider,
    redirectTo,
    exp: Date.now() + 10 * 60_000,
  });

  setCookie(c, OAUTH_STATE_COOKIE_NAME, stateToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: c.req.url.startsWith('https://'),
    path: '/',
    maxAge: 600,
  });

  const origin = getAppOrigin(c.env, c.req.url);

  if (provider === 'github') {
    if (!c.env.GITHUB_CLIENT_ID || !c.env.GITHUB_CLIENT_SECRET) {
      return c.json(
        {
          error: {
            code: 'OAUTH_NOT_CONFIGURED',
            message: 'GitHub OAuth is not configured on this server.',
          },
        },
        501
      );
    }
    const callbackUrl = `${origin}/api/auth/github/callback`;
    const authUrl = new URL('https://github.com/login/oauth/authorize');
    authUrl.searchParams.set('client_id', c.env.GITHUB_CLIENT_ID);
    authUrl.searchParams.set('redirect_uri', callbackUrl);
    authUrl.searchParams.set('scope', 'read:user user:email');
    authUrl.searchParams.set('state', state);
    return c.redirect(authUrl.toString(), 302);
  }

  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) {
    return c.json(
      {
        error: {
          code: 'OAUTH_NOT_CONFIGURED',
          message: 'Google OAuth is not configured on this server.',
        },
      },
      501
    );
  }
  const callbackUrl = `${origin}/api/auth/google/callback`;
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', c.env.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', callbackUrl);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', state);
  return c.redirect(authUrl.toString(), 302);
}

async function verifyOAuthState(
  c: Context<AppEnv>,
  provider: 'github' | 'google'
): Promise<{ ok: true; redirectTo: string } | { ok: false; response: Response }> {
  const queryState = c.req.query('state');
  const cookieToken = getCookie(c, OAUTH_STATE_COOKIE_NAME);
  deleteCookie(c, OAUTH_STATE_COOKIE_NAME, {
    path: '/',
    sameSite: 'Lax',
    secure: c.req.url.startsWith('https://'),
  });

  if (!queryState || !cookieToken) {
    return {
      ok: false,
      response: c.json(
        { error: { code: 'INVALID_OAUTH_STATE', message: 'Missing OAuth state.' } },
        400
      ),
    };
  }

  const secret = getSessionSecret(c.env);
  const claims = await verifySignedToken<OAuthStateClaims>(secret, cookieToken);
  if (!claims || claims.provider !== provider || claims.state !== queryState) {
    return {
      ok: false,
      response: c.json(
        { error: { code: 'INVALID_OAUTH_STATE', message: 'Invalid or expired OAuth state.' } },
        400
      ),
    };
  }

  return { ok: true, redirectTo: sanitizeRedirectPath(claims.redirectTo) };
}

authRoutes.get('/github', authRateLimit, (c) => startOAuthFlow(c, 'github'));

authRoutes.get('/github/callback', authRateLimit, async (c) => {
  if (!c.env.GITHUB_CLIENT_ID || !c.env.GITHUB_CLIENT_SECRET) {
    return c.json(
      { error: { code: 'OAUTH_NOT_CONFIGURED', message: 'GitHub OAuth is not configured.' } },
      501
    );
  }

  const stateCheck = await verifyOAuthState(c, 'github');
  if (!stateCheck.ok) {
    return stateCheck.response;
  }

  const code = c.req.query('code');
  if (!code) {
    return c.json(
      { error: { code: 'OAUTH_CODE_MISSING', message: 'Authorization code was not returned.' } },
      400
    );
  }

  const origin = getAppOrigin(c.env, c.req.url);
  const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_id: c.env.GITHUB_CLIENT_ID,
      client_secret: c.env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: `${origin}/api/auth/github/callback`,
    }),
  });

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenRes.ok || !tokenData.access_token) {
    return c.json(
      { error: { code: 'OAUTH_EXCHANGE_FAILED', message: 'GitHub token exchange failed.' } },
      502
    );
  }

  const ghHeaders = {
    Authorization: `Bearer ${tokenData.access_token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'QuizPilot',
  };

  const [profileRes, emailsRes] = await Promise.all([
    fetch('https://api.github.com/user', { headers: ghHeaders }),
    fetch('https://api.github.com/user/emails', { headers: ghHeaders }),
  ]);

  if (!profileRes.ok || !emailsRes.ok) {
    return c.json(
      { error: { code: 'OAUTH_PROFILE_FAILED', message: 'Failed to load GitHub profile.' } },
      502
    );
  }

  const profile = (await profileRes.json()) as {
    id: number;
    login: string;
    name: string | null;
    avatar_url: string | null;
  };
  const emails = (await emailsRes.json()) as Array<{
    email: string;
    primary: boolean;
    verified: boolean;
  }>;

  const verifiedEmail =
    emails.find((e) => e.primary && e.verified)?.email ??
    emails.find((e) => e.verified)?.email;
  if (!verifiedEmail) {
    return c.json(
      {
        error: {
          code: 'OAUTH_EMAIL_UNVERIFIED',
          message: 'A verified GitHub email address is required.',
        },
      },
      400
    );
  }

  const user = await upsertUserAccount(c.env, {
    email: verifiedEmail,
    name: profile.name || profile.login,
    avatarUrl: profile.avatar_url,
    defaultRole: 'creator',
    oauth: {
      provider: 'github',
      providerAccountId: String(profile.id),
    },
  });

  const sessionToken = await createUserSession(
    c.env,
    user,
    c.req.header('user-agent') ?? null
  );
  setSessionCookie(c, sessionToken);
  return c.redirect(stateCheck.redirectTo, 302);
});

authRoutes.get('/google', authRateLimit, (c) => startOAuthFlow(c, 'google'));

authRoutes.get('/google/callback', authRateLimit, async (c) => {
  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) {
    return c.json(
      { error: { code: 'OAUTH_NOT_CONFIGURED', message: 'Google OAuth is not configured.' } },
      501
    );
  }

  const stateCheck = await verifyOAuthState(c, 'google');
  if (!stateCheck.ok) {
    return stateCheck.response;
  }

  const code = c.req.query('code');
  if (!code) {
    return c.json(
      { error: { code: 'OAUTH_CODE_MISSING', message: 'Authorization code was not returned.' } },
      400
    );
  }

  const origin = getAppOrigin(c.env, c.req.url);
  const body = new URLSearchParams({
    code,
    client_id: c.env.GOOGLE_CLIENT_ID,
    client_secret: c.env.GOOGLE_CLIENT_SECRET,
    redirect_uri: `${origin}/api/auth/google/callback`,
    grant_type: 'authorization_code',
  });

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenRes.ok || !tokenData.access_token) {
    return c.json(
      { error: { code: 'OAUTH_EXCHANGE_FAILED', message: 'Google token exchange failed.' } },
      502
    );
  }

  const userInfoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!userInfoRes.ok) {
    return c.json(
      { error: { code: 'OAUTH_PROFILE_FAILED', message: 'Failed to load Google profile.' } },
      502
    );
  }

  const info = (await userInfoRes.json()) as {
    sub: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };

  if (!info.email || !info.email_verified) {
    return c.json(
      {
        error: {
          code: 'OAUTH_EMAIL_UNVERIFIED',
          message: 'A verified Google email address is required.',
        },
      },
      400
    );
  }

  const user = await upsertUserAccount(c.env, {
    email: info.email,
    name: info.name || info.email.split('@')[0] || 'Google User',
    avatarUrl: info.picture ?? null,
    defaultRole: 'creator',
    oauth: {
      provider: 'google',
      providerAccountId: info.sub,
    },
  });

  const sessionToken = await createUserSession(
    c.env,
    user,
    c.req.header('user-agent') ?? null
  );
  setSessionCookie(c, sessionToken);
  return c.redirect(stateCheck.redirectTo, 302);
});

authRoutes.post('/guest-join', joinRateLimit, async (c) => {
  const parsed = await parseJsonBody(c, guestJoinSchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  const quiz = await c.env.DB.prepare(
    `SELECT id, title, mode, join_code, passcode_hash, access_mode, status
     FROM quizzes
     WHERE UPPER(join_code) = ?1`
  )
    .bind(parsed.data.joinCode)
    .first<QuizLookupRow>();

  if (!quiz || quiz.status === 'draft' || quiz.status === 'archived') {
    return c.json(
      {
        error: {
          code: 'QUIZ_NOT_FOUND',
          message: 'No active or published quiz found for that join code.',
        },
      },
      404
    );
  }

  if (quiz.status === 'closed') {
    return c.json(
      {
        error: {
          code: 'QUIZ_CLOSED',
          message: 'This quiz is closed and no longer accepting participants.',
        },
      },
      403
    );
  }

  if (quiz.access_mode === 'passcode') {
    if (!parsed.data.passcode) {
      return c.json(
        {
          error: {
            code: 'PASSCODE_REQUIRED',
            message: 'A passcode is required to join this quiz.',
          },
        },
        403
      );
    }
    const providedHash = await sha256Hex(parsed.data.passcode);
    if (!quiz.passcode_hash || providedHash !== quiz.passcode_hash) {
      return c.json(
        {
          error: {
            code: 'INVALID_PASSCODE',
            message: 'The quiz passcode is incorrect.',
          },
        },
        403
      );
    }
  }

  if (quiz.access_mode === 'roster_verified') {
    if (!parsed.data.identifier) {
      return c.json(
        {
          error: {
            code: 'ROSTER_IDENTIFIER_REQUIRED',
            message: 'Your student or roster identifier is required for this quiz.',
          },
        },
        403
      );
    }
    const rosterEntry = await c.env.DB.prepare(
      `SELECT id FROM quiz_roster WHERE quiz_id = ?1 AND LOWER(identifier) = LOWER(?2)`
    )
      .bind(quiz.id, parsed.data.identifier)
      .first<{ id: string }>();

    if (!rosterEntry) {
      return c.json(
        {
          error: {
            code: 'NOT_ON_ROSTER',
            message: 'Your identifier was not found on this quiz roster.',
          },
        },
        403
      );
    }
  }

  const guestId = randomId('gst');
  const { token } = await issueGuestToken(c.env, {
    guestId,
    scopedQuizId: quiz.id,
    displayName: parsed.data.displayName,
  });

  setGuestCookie(c, token);

  const actor: SessionActor = {
    userId: null,
    guestId,
    email: null,
    name: parsed.data.displayName,
    role: 'participant',
    isGuest: true,
    scopedQuizId: quiz.id,
  };

  return c.json({
    actor,
    quiz: {
      id: quiz.id,
      title: quiz.title,
      mode: quiz.mode,
      joinCode: quiz.join_code,
      accessMode: quiz.access_mode,
      status: quiz.status,
    },
  });
});

authRoutes.post('/logout', async (c) => {
  const sessionCookie = getCookie(c, SESSION_COOKIE_NAME);
  if (sessionCookie) {
    const tokenHash = await sha256Hex(sessionCookie);
    await c.env.DB.prepare(
      `UPDATE sessions SET revoked_at = ?1 WHERE token_hash = ?2 AND revoked_at IS NULL`
    )
      .bind(new Date().toISOString(), tokenHash)
      .run();
  }

  clearAuthCookies(c);
  return c.json({ ok: true });
});
