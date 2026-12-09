import { Hono } from 'hono';
import { z } from 'zod';
import {
  quizConfigSchema,
  type QuestionVersion,
  type QuizAccessMode,
  type QuizConfig,
  type QuizMode,
  type QuizStatus,
  type ResultsReleaseMode,
} from '@quizpilot/shared';
import type {
  InitRoomPayload,
  LiveSnapshotQuestion,
  LiveWsTicketClaims,
} from '../durable-objects/liveQuizRoom.js';
import type { AppEnv, Bindings } from '../env.js';
import {
  createSignedToken,
  getSessionSecret,
  randomToken,
  sha256Hex,
} from '../lib/crypto.js';
import { createStorageAdapter } from '../adapters/storage.js';
import { requireActor } from '../middleware/auth.js';

interface QuizRow {
  id: string;
  creator_id: string;
  title: string;
  description: string | null;
  mode: QuizMode;
  join_code: string;
  passcode_hash: string | null;
  access_mode: QuizAccessMode;
  config_json: string;
  starts_at: string | null;
  ends_at: string | null;
  duration_sec: number | null;
  results_release_mode: ResultsReleaseMode;
  status: QuizStatus;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

interface QuizQuestionSnapshotRow {
  id: string;
  question_version_id: string;
  order_index: number;
  marks_override: number | null;
  negative_marks_override: number | null;
  snapshot_json: string;
  group_stimulus_md: string | null;
  group_media_asset_key: string | null;
}

const initBodySchema = z
  .object({
    questionDurationSec: z.number().int().min(5).max(3600).optional(),
    rotateCohostToken: z.boolean().optional(),
  })
  .optional();

const ticketBodySchema = z
  .object({
    passcode: z.string().max(64).optional(),
    identifier: z.string().max(120).optional(),
    cohostToken: z.string().min(8).max(256).optional(),
  })
  .optional();

const cohostClaimSchema = z.object({
  cohostToken: z.string().min(8).max(256),
});

function parseQuizConfig(configJson: string): QuizConfig {
  try {
    const raw = JSON.parse(configJson) as unknown;
    const parsed = quizConfigSchema.safeParse(raw);
    if (parsed.success) {
      return parsed.data;
    }
  } catch {
    // Fallback to defaults below
  }
  return quizConfigSchema.parse({});
}

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

function parseSnapshotQuestion(
  row: QuizQuestionSnapshotRow,
  shuffleOptions: boolean
): LiveSnapshotQuestion {
  const snap = JSON.parse(row.snapshot_json) as Partial<QuestionVersion> & {
    stimulusMd?: string | null;
    mediaAssetKey?: string | null;
  };
  const rawOptions = Array.isArray(snap.options) ? snap.options : [];
  const options = shuffleOptions ? shuffleArray(rawOptions) : rawOptions;

  return {
    questionVersionId: row.question_version_id,
    orderIndex: row.order_index,
    type: snap.type ?? 'single_mcq',
    stemMd: snap.stemMd ?? '',
    stimulusMd: snap.stimulusMd ?? row.group_stimulus_md ?? null,
    mediaAssetKey: snap.mediaAssetKey ?? row.group_media_asset_key ?? null,
    cropAssetKey: snap.cropAssetKey ?? null,
    options,
    answerKey: snap.answerKey ?? null,
    shortAnswerRules: snap.shortAnswerRules ?? null,
    explanationMd: snap.explanationMd ?? null,
    marks: row.marks_override ?? snap.marks ?? 1,
    negativeMarks: row.negative_marks_override ?? snap.negativeMarks ?? 0,
  };
}

async function loadQuizByCode(db: D1Database, rawCode: string): Promise<QuizRow | null> {
  const code = rawCode.trim().toUpperCase();
  if (!code) return null;
  return db
    .prepare('SELECT * FROM quizzes WHERE UPPER(join_code) = ?1')
    .bind(code)
    .first<QuizRow>();
}

function getRoomStub(env: Bindings, joinCode: string): DurableObjectStub {
  const id = env.LIVE_QUIZ_ROOM.idFromName(joinCode.toUpperCase());
  return env.LIVE_QUIZ_ROOM.get(id);
}

async function parseOptionalJson<T>(
  req: Request,
  schema: z.ZodType<T | undefined>
): Promise<{ ok: true; data: T | undefined } | { ok: false; message: string }> {
  const contentLength = req.headers.get('content-length');
  if (contentLength === '0') {
    return { ok: true, data: undefined };
  }
  let text = '';
  try {
    text = await req.text();
  } catch {
    return { ok: true, data: undefined };
  }
  if (!text.trim()) {
    return { ok: true, data: undefined };
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch {
    return { ok: false, message: 'Request body must be valid JSON.' };
  }
  const result = schema.safeParse(parsedJson);
  if (!result.success) {
    return {
      ok: false,
      message: result.error.issues[0]?.message ?? 'Invalid request payload.',
    };
  }
  return { ok: true, data: result.data };
}

export const liveRoutes = new Hono<AppEnv>();

liveRoutes.use('*', requireActor);

// List creator's live quizzes for the Live Sessions dashboard
liveRoutes.get('/sessions', async (c) => {
  const actor = c.get('actor')!;
  if (actor.isGuest || !actor.userId) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Sign in to view hosted live sessions.' } },
      403
    );
  }

  const rows = await c.env.DB.prepare(
    `SELECT id, title, description, join_code, access_mode, status, duration_sec, published_at, created_at, updated_at
     FROM quizzes
     WHERE creator_id = ?1 AND mode = 'live' AND status != 'archived'
     ORDER BY updated_at DESC
     LIMIT 50`
  )
    .bind(actor.userId)
    .all<{
      id: string;
      title: string;
      description: string | null;
      join_code: string;
      access_mode: QuizAccessMode;
      status: QuizStatus;
      duration_sec: number | null;
      published_at: string | null;
      created_at: string;
      updated_at: string;
    }>();

  return c.json({
    sessions: rows.results.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      joinCode: r.join_code,
      accessMode: r.access_mode,
      status: r.status,
      durationSec: r.duration_sec,
      publishedAt: r.published_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
});

// Fetch live quiz metadata & DO room status (without leaking answer keys or passcode hash)
liveRoutes.get('/:code/state', async (c) => {
  const actor = c.get('actor')!;
  const quiz = await loadQuizByCode(c.env.DB, c.req.param('code'));
  if (!quiz) {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'No quiz found for that join code.' } },
      404
    );
  }

  if (actor.isGuest && actor.scopedQuizId !== quiz.id) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Guest token is scoped to a different quiz.' } },
      403
    );
  }

  const stub = getRoomStub(c.env, quiz.join_code);
  const statusRes = await stub.fetch(new Request('https://do.internal/status'));
  const room = (await statusRes.json()) as Record<string, unknown>;

  let isHost =
    !actor.isGuest && (actor.userId === quiz.creator_id || actor.role === 'admin');

  if (!isHost && !actor.isGuest && actor.userId && room.initialized) {
    const checkRes = await stub.fetch(
      new Request('https://do.internal/check-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          participantId: actor.userId,
          userId: actor.userId,
          isHost: false,
        }),
      })
    );
    const checkBody = (await checkRes.json()) as { isCohost?: boolean };
    if (checkBody.isCohost) {
      isHost = true;
    }
  }

  return c.json({
    quiz: {
      id: quiz.id,
      title: quiz.title,
      description: quiz.description,
      mode: quiz.mode,
      joinCode: quiz.join_code,
      accessMode: quiz.access_mode,
      hasPasscode: Boolean(quiz.passcode_hash),
      status: quiz.status,
      durationSec: quiz.duration_sec,
      resultsReleaseMode: quiz.results_release_mode,
      config: parseQuizConfig(quiz.config_json),
    },
    isHost,
    room,
  });
});

// Initialize LiveQuizRoom Durable Object from D1 published quiz snapshot
liveRoutes.post('/:code/init', async (c) => {
  const actor = c.get('actor')!;
  if (actor.isGuest || !actor.userId) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Only creators or admins can initialize a live room.' } },
      403
    );
  }

  const parsedBody = await parseOptionalJson(c.req.raw, initBodySchema);
  if (!parsedBody.ok) {
    return c.json(
      { error: { code: 'VALIDATION_ERROR', message: parsedBody.message } },
      400
    );
  }

  const quiz = await loadQuizByCode(c.env.DB, c.req.param('code'));
  if (!quiz) {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found for that join code.' } },
      404
    );
  }

  if (quiz.creator_id !== actor.userId && actor.role !== 'admin') {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'You do not own this quiz.' } },
      403
    );
  }

  if (quiz.mode !== 'live') {
    return c.json(
      { error: { code: 'INVALID_QUIZ_MODE', message: 'Only live-mode quizzes can initialize a live room.' } },
      400
    );
  }

  if (quiz.status !== 'published' && quiz.status !== 'active') {
    return c.json(
      {
        error: {
          code: quiz.status === 'draft' ? 'QUIZ_NOT_PUBLISHED' : 'QUIZ_NOT_ACTIVE',
          message:
            quiz.status === 'draft'
              ? 'Quiz must be published before starting a live session.'
              : 'This quiz is closed or archived.',
        },
      },
      400
    );
  }

  const config = parseQuizConfig(quiz.config_json);
  const questionRows = await c.env.DB.prepare(
    `SELECT qq.id, qq.question_version_id, qq.order_index,
            qq.marks_override, qq.negative_marks_override, qq.snapshot_json,
            qg.stimulus_md AS group_stimulus_md, qg.media_asset_key AS group_media_asset_key
     FROM quiz_questions qq
     LEFT JOIN question_versions qv ON qv.id = qq.question_version_id
     LEFT JOIN questions q ON q.id = qv.question_id
     LEFT JOIN question_groups qg ON qg.id = q.group_id
     WHERE qq.quiz_id = ?1
     ORDER BY qq.order_index ASC`
  )
    .bind(quiz.id)
    .all<QuizQuestionSnapshotRow>();

  if (questionRows.results.length === 0) {
    return c.json(
      { error: { code: 'EMPTY_QUIZ', message: 'Quiz has no published question snapshots.' } },
      400
    );
  }

  let questions = questionRows.results.map((row) =>
    parseSnapshotQuestion(row, config.shuffleOptions)
  );
  if (config.shuffleQuestions) {
    questions = shuffleArray(questions).map((q, idx) => ({ ...q, orderIndex: idx }));
  }

  let rosterIdentifiers: string[] = [];
  if (quiz.access_mode === 'roster_verified') {
    const rosterRows = await c.env.DB.prepare(
      'SELECT identifier FROM quiz_roster WHERE quiz_id = ?1'
    )
      .bind(quiz.id)
      .all<{ identifier: string }>();
    rosterIdentifiers = rosterRows.results.map((r) => r.identifier.trim().toLowerCase());
  }

  const defaultQuestionSec = quiz.duration_sec
    ? questions.length > 1 && quiz.duration_sec > 180
      ? Math.max(15, Math.floor(quiz.duration_sec / questions.length))
      : Math.max(10, quiz.duration_sec)
    : 30;
  const questionDurationSec = parsedBody.data?.questionDurationSec ?? defaultQuestionSec;

  const cohostToken = randomToken(24);
  const cohostTokenHash = await sha256Hex(cohostToken);

  const payload: InitRoomPayload = {
    quizId: quiz.id,
    joinCode: quiz.join_code,
    title: quiz.title,
    description: quiz.description,
    hostUserId: quiz.creator_id,
    accessMode: quiz.access_mode,
    passcodeHash: quiz.passcode_hash,
    config,
    questionDurationSec,
    rosterIdentifiers,
    questions,
    cohostTokenHash: parsedBody.data?.rotateCohostToken === false ? undefined : cohostTokenHash,
  };

  const stub = getRoomStub(c.env, quiz.join_code);
  const doRes = await stub.fetch(
    new Request('https://do.internal/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );

  const doData = (await doRes.json()) as {
    ok?: boolean;
    alreadyInitialized?: boolean;
    quizId?: string;
    status?: string;
    currentIndex?: number;
    totalQuestions?: number;
    error?: { code: string; message: string };
  };

  if (!doRes.ok) {
    return c.json({ error: doData.error ?? { code: 'INIT_FAILED', message: 'Failed to initialize room.' } }, doRes.status as 400);
  }

  return c.json({
    ok: true,
    alreadyInitialized: Boolean(doData.alreadyInitialized),
    quizId: quiz.id,
    joinCode: quiz.join_code,
    status: doData.status ?? 'lobby',
    currentIndex: doData.currentIndex ?? -1,
    totalQuestions: doData.totalQuestions ?? questions.length,
    questionDurationSec,
    cohostToken: doData.alreadyInitialized && !parsedBody.data?.rotateCohostToken ? null : cohostToken,
  });
});

// Generate / rotate a co-host handoff token
liveRoutes.post('/:code/cohost-token', async (c) => {
  const actor = c.get('actor')!;
  if (actor.isGuest || !actor.userId) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Host authentication required.' } },
      403
    );
  }

  const quiz = await loadQuizByCode(c.env.DB, c.req.param('code'));
  if (!quiz) {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found.' } },
      404
    );
  }
  if (quiz.creator_id !== actor.userId && actor.role !== 'admin') {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Only the quiz creator or admin can issue co-host tokens.' } },
      403
    );
  }

  const cohostToken = randomToken(24);
  const tokenHash = await sha256Hex(cohostToken);

  const stub = getRoomStub(c.env, quiz.join_code);
  const res = await stub.fetch(
    new Request('https://do.internal/rotate-cohost', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tokenHash }),
    })
  );

  if (!res.ok) {
    const err = (await res.json()) as { error?: { code: string; message: string } };
    return c.json({ error: err.error ?? { code: 'ROTATE_FAILED', message: 'Room not initialized.' } }, res.status as 409);
  }

  return c.json({ ok: true, cohostToken });
});

// Co-host handoff claim -> verifies token against DO and issues a host WS ticket
liveRoutes.post('/:code/cohost-claim', async (c) => {
  const actor = c.get('actor')!;
  if (actor.isGuest || !actor.userId) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Sign in with a full account to claim co-host access.' } },
      403
    );
  }

  const parsed = await parseOptionalJson(c.req.raw, cohostClaimSchema);
  if (!parsed.ok || !parsed.data) {
    return c.json(
      { error: { code: 'VALIDATION_ERROR', message: parsed.ok ? 'cohostToken is required.' : parsed.message } },
      400
    );
  }

  const quiz = await loadQuizByCode(c.env.DB, c.req.param('code'));
  if (!quiz) {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found.' } },
      404
    );
  }

  const tokenHash = await sha256Hex(parsed.data.cohostToken);
  const stub = getRoomStub(c.env, quiz.join_code);
  const verifyRes = await stub.fetch(
    new Request('https://do.internal/verify-cohost', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tokenHash, userId: actor.userId }),
    })
  );

  if (!verifyRes.ok) {
    return c.json(
      { error: { code: 'ROOM_NOT_INITIALIZED', message: 'Live room is not initialized.' } },
      verifyRes.status as 409
    );
  }

  const verifyBody = (await verifyRes.json()) as { valid?: boolean };
  if (!verifyBody.valid) {
    return c.json(
      { error: { code: 'INVALID_COHOST_TOKEN', message: 'Co-host token is invalid or expired.' } },
      403
    );
  }

  const expMs = Date.now() + 120_000;
  const ticket = await createSignedToken<LiveWsTicketClaims>(getSessionSecret(c.env), {
    kind: 'live_ws_ticket',
    quizId: quiz.id,
    joinCode: quiz.join_code,
    participantId: actor.userId,
    userId: actor.userId,
    guestId: null,
    displayName: actor.name,
    role: actor.role,
    isGuest: false,
    isHost: true,
    accessVerified: true,
    exp: expMs,
  });

  return c.json({
    ok: true,
    isHost: true,
    ticket,
    wsUrl: `/ws/live/${encodeURIComponent(quiz.join_code)}?ticket=${encodeURIComponent(ticket)}`,
    quizId: quiz.id,
    joinCode: quiz.join_code,
    expiresAt: new Date(expMs).toISOString(),
  });
});

// Issue short-lived signed WebSocket ticket for connecting to /ws/live/:code
liveRoutes.post('/:code/ticket', async (c) => {
  const actor = c.get('actor')!;
  const parsedBody = await parseOptionalJson(c.req.raw, ticketBodySchema);
  if (!parsedBody.ok) {
    return c.json(
      { error: { code: 'VALIDATION_ERROR', message: parsedBody.message } },
      400
    );
  }

  const quiz = await loadQuizByCode(c.env.DB, c.req.param('code'));
  if (!quiz) {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'No quiz found for that join code.' } },
      404
    );
  }

  if (actor.isGuest && actor.scopedQuizId !== quiz.id) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Guest session is scoped to a different quiz.' } },
      403
    );
  }

  if (quiz.status === 'draft' || quiz.status === 'archived') {
    return c.json(
      { error: { code: 'QUIZ_NOT_READY', message: 'Quiz is not published for live play.' } },
      403
    );
  }

  const stub = getRoomStub(c.env, quiz.join_code);
  let isHost =
    !actor.isGuest && (actor.userId === quiz.creator_id || actor.role === 'admin');

  if (!isHost && parsedBody.data?.cohostToken) {
    if (actor.isGuest || !actor.userId) {
      return c.json(
        { error: { code: 'FORBIDDEN', message: 'Co-host access requires a signed-in account.' } },
        403
      );
    }
    const tokenHash = await sha256Hex(parsedBody.data.cohostToken);
    const verifyRes = await stub.fetch(
      new Request('https://do.internal/verify-cohost', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tokenHash, userId: actor.userId }),
      })
    );
    const verifyBody = (await verifyRes.json()) as { valid?: boolean };
    if (!verifyRes.ok || !verifyBody.valid) {
      return c.json(
        { error: { code: 'INVALID_COHOST_TOKEN', message: 'Invalid co-host token.' } },
        403
      );
    }
    isHost = true;
  }

  const participantId = actor.isGuest ? actor.guestId! : actor.userId!;
  const accessCheckRes = await stub.fetch(
    new Request('https://do.internal/check-access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        participantId,
        userId: actor.userId,
        isHost,
      }),
    })
  );
  const accessCheck = (await accessCheckRes.json()) as {
    allowed?: boolean;
    isCohost?: boolean;
    code?: string;
    message?: string;
  };

  if (!accessCheckRes.ok || !accessCheck.allowed) {
    return c.json(
      {
        error: {
          code: accessCheck.code ?? 'ACCESS_DENIED',
          message: accessCheck.message ?? 'Unable to join live session.',
        },
      },
      accessCheckRes.status as 403 | 409
    );
  }

  if (accessCheck.isCohost) {
    isHost = true;
  }

  let accessVerified = isHost || (actor.isGuest && actor.scopedQuizId === quiz.id);
  if (!accessVerified) {
    if (quiz.access_mode === 'open_guest') {
      accessVerified = true;
    } else if (quiz.access_mode === 'passcode') {
      if (!parsedBody.data?.passcode) {
        return c.json(
          { error: { code: 'PASSCODE_REQUIRED', message: 'A passcode is required for this live quiz.' } },
          403
        );
      }
      const providedHash = await sha256Hex(parsedBody.data.passcode);
      if (!quiz.passcode_hash || providedHash !== quiz.passcode_hash) {
        return c.json(
          { error: { code: 'INVALID_PASSCODE', message: 'Incorrect quiz passcode.' } },
          403
        );
      }
      accessVerified = true;
    } else if (quiz.access_mode === 'roster_verified') {
      const candidateIdentifier = parsedBody.data?.identifier?.trim() || actor.email;
      if (!candidateIdentifier) {
        return c.json(
          { error: { code: 'ROSTER_IDENTIFIER_REQUIRED', message: 'Roster identifier is required.' } },
          403
        );
      }
      const rosterRow = await c.env.DB.prepare(
        'SELECT id FROM quiz_roster WHERE quiz_id = ?1 AND LOWER(identifier) = LOWER(?2)'
      )
        .bind(quiz.id, candidateIdentifier)
        .first<{ id: string }>();
      if (!rosterRow) {
        return c.json(
          { error: { code: 'NOT_ON_ROSTER', message: 'You are not listed on this quiz roster.' } },
          403
        );
      }
      accessVerified = true;
    }
  }

  const expMs = Date.now() + 120_000;
  const ticket = await createSignedToken<LiveWsTicketClaims>(getSessionSecret(c.env), {
    kind: 'live_ws_ticket',
    quizId: quiz.id,
    joinCode: quiz.join_code,
    participantId,
    userId: actor.userId,
    guestId: actor.guestId,
    displayName: actor.name,
    role: actor.role,
    isGuest: actor.isGuest,
    isHost,
    accessVerified,
    exp: expMs,
  });

  return c.json({
    ticket,
    wsUrl: `/ws/live/${encodeURIComponent(quiz.join_code)}?ticket=${encodeURIComponent(ticket)}`,
    quizId: quiz.id,
    joinCode: quiz.join_code,
    isHost,
    expiresAt: new Date(expMs).toISOString(),
  });
});

// Serve cropped diagrams / media assets referenced by this live quiz's snapshots
liveRoutes.get('/:code/assets', async (c) => {
  const actor = c.get('actor')!;
  const key = c.req.query('key')?.trim();
  if (!key) {
    return c.json(
      { error: { code: 'MISSING_ASSET_KEY', message: 'Query parameter key is required.' } },
      400
    );
  }

  const quiz = await loadQuizByCode(c.env.DB, c.req.param('code'));
  if (!quiz) {
    return c.json(
      { error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found.' } },
      404
    );
  }
  if (actor.isGuest && actor.scopedQuizId !== quiz.id) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Guest session is scoped to a different quiz.' } },
      403
    );
  }

  const snapshots = await c.env.DB.prepare(
    `SELECT qq.snapshot_json, qg.media_asset_key AS group_media_asset_key
     FROM quiz_questions qq
     LEFT JOIN question_versions qv ON qv.id = qq.question_version_id
     LEFT JOIN questions q ON q.id = qv.question_id
     LEFT JOIN question_groups qg ON qg.id = q.group_id
     WHERE qq.quiz_id = ?1`
  )
    .bind(quiz.id)
    .all<{ snapshot_json: string; group_media_asset_key: string | null }>();

  let isReferenced = false;
  for (const row of snapshots.results) {
    if (row.group_media_asset_key === key) {
      isReferenced = true;
      break;
    }
    try {
      const parsed = JSON.parse(row.snapshot_json) as {
        cropAssetKey?: string | null;
        mediaAssetKey?: string | null;
        options?: Array<{ mediaAssetKey?: string | null }>;
      };
      if (
        parsed.cropAssetKey === key ||
        parsed.mediaAssetKey === key ||
        parsed.options?.some((opt) => opt.mediaAssetKey === key)
      ) {
        isReferenced = true;
        break;
      }
    } catch {
      // Ignore malformed snapshot JSON
    }
  }

  if (!isReferenced) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'Asset does not belong to this quiz.' } },
      403
    );
  }

  const storage = createStorageAdapter(c.env);
  const obj = await storage.getObject(key);
  if (!obj) {
    return c.json(
      { error: { code: 'ASSET_NOT_FOUND', message: 'Asset not found.' } },
      404
    );
  }

  return new Response(new Uint8Array(obj.data), {
    status: 200,
    headers: {
      'Content-Type': obj.metadata.contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600',
    },
  });
});
