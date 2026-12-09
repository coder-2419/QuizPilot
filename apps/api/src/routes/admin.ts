import { Hono } from 'hono';
import { z } from 'zod';
import {
  createAbuseReportSchema,
  quizStatusSchema,
  resolveAbuseReportSchema,
  userRoleSchema,
  type AbuseReport,
  type AbuseReportStatus,
  type AbuseReportTargetType,
  type QuotaTelemetry,
  type QuizMode,
  type QuizStatus,
  type UserRole,
} from '@quizpilot/shared';
import type { AppEnv } from '../env.js';
import { createStorageAdapter } from '../adapters/storage.js';
import { randomId } from '../lib/crypto.js';
import { parseJsonBody } from '../lib/validation.js';
import { requireActor, requireRole } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

export const adminRoutes = new Hono<AppEnv>();

const requireAdmin = requireRole('admin');

const reportRateLimit = createRateLimiter({
  keyPrefix: 'abuse-report',
  windowMs: 60_000,
  maxRequests: 20,
});

const patchReportBodySchema = resolveAbuseReportSchema.extend({
  action: z
    .enum(['none', 'close_quiz', 'archive_quiz', 'make_bank_private'])
    .optional(),
});

const patchUserRoleSchema = z.object({
  role: userRoleSchema,
});

const patchQuizStatusSchema = z.object({
  status: quizStatusSchema,
});

const patchBankVisibilitySchema = z.object({
  isPublic: z.boolean(),
});

const D1_FREE_DAILY_WRITE_LIMIT = 100_000;
const D1_SOFT_BLOB_WARNING_BYTES = 400 * 1024 * 1024; // 400 MB soft threshold for D1 fallback

interface AbuseReportRow {
  id: string;
  reporter_user_id: string | null;
  target_type: AbuseReportTargetType;
  target_id: string;
  reason: string;
  details: string | null;
  status: AbuseReportStatus;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  reporter_name?: string | null;
  reporter_email?: string | null;
  resolved_by_name?: string | null;
}

function mapAbuseReportRow(row: AbuseReportRow): AbuseReport {
  return {
    id: row.id,
    reporterUserId: row.reporter_user_id,
    targetType: row.target_type,
    targetId: row.target_id,
    reason: row.reason,
    details: row.details,
    status: row.status,
    resolvedBy: row.resolved_by,
    resolvedAt: row.resolved_at,
    createdAt: row.created_at,
  };
}

function parsePagination(
  rawPage: string | undefined,
  rawPageSize: string | undefined
): { page: number; pageSize: number; offset: number } {
  const parsedPage = Number(rawPage ?? '1');
  const parsedSize = Number(rawPageSize ?? '20');
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? Math.floor(parsedPage) : 1;
  const pageSize =
    Number.isFinite(parsedSize) && parsedSize >= 1
      ? Math.min(100, Math.floor(parsedSize))
      : 20;
  return { page, pageSize, offset: (page - 1) * pageSize };
}

async function resolveTargetTitle(
  db: D1Database,
  targetType: AbuseReportTargetType,
  targetId: string
): Promise<string | null> {
  if (targetType === 'quiz') {
    const row = await db
      .prepare('SELECT title, join_code FROM quizzes WHERE id = ?1')
      .bind(targetId)
      .first<{ title: string; join_code: string }>();
    return row ? `${row.title} (${row.join_code})` : null;
  }
  if (targetType === 'question_bank') {
    const row = await db
      .prepare('SELECT title FROM question_banks WHERE id = ?1')
      .bind(targetId)
      .first<{ title: string }>();
    return row?.title ?? null;
  }
  const row = await db
    .prepare('SELECT name, email FROM users WHERE id = ?1')
    .bind(targetId)
    .first<{ name: string; email: string }>();
  return row ? `${row.name} (${row.email})` : null;
}

// ============================================================================
// POST /api/admin/reports — Authenticated or Guest abuse report submission
// ============================================================================
adminRoutes.post('/reports', reportRateLimit, requireActor, async (c) => {
  const actor = c.get('actor')!;
  const parsed = await parseJsonBody(c, createAbuseReportSchema);
  if (!parsed.ok) return parsed.response;

  const { targetType, targetId, reason, details } = parsed.data;
  const trimmedTarget = targetId.trim();
  let resolvedTargetId: string | null = null;
  let targetLabel: string | null = null;

  if (targetType === 'quiz') {
    const row = await c.env.DB.prepare(
      'SELECT id, title, join_code FROM quizzes WHERE id = ?1 OR UPPER(join_code) = UPPER(?1)'
    )
      .bind(trimmedTarget)
      .first<{ id: string; title: string; join_code: string }>();
    if (row) {
      resolvedTargetId = row.id;
      targetLabel = `${row.title} (${row.join_code})`;
    }
  } else if (targetType === 'question_bank') {
    const row = await c.env.DB.prepare(
      'SELECT id, title FROM question_banks WHERE id = ?1'
    )
      .bind(trimmedTarget)
      .first<{ id: string; title: string }>();
    if (row) {
      resolvedTargetId = row.id;
      targetLabel = row.title;
    }
  } else {
    const row = await c.env.DB.prepare(
      'SELECT id, name, email FROM users WHERE id = ?1'
    )
      .bind(trimmedTarget)
      .first<{ id: string; name: string; email: string }>();
    if (row) {
      resolvedTargetId = row.id;
      targetLabel = `${row.name} (${row.email})`;
    }
  }

  if (!resolvedTargetId) {
    return c.json(
      {
        error: {
          code: 'TARGET_NOT_FOUND',
          message: `No ${targetType.replace('_', ' ')} found matching "${trimmedTarget}".`,
        },
      },
      404
    );
  }

  const now = new Date().toISOString();
  const reportId = randomId('rep');
  // Foreign key references users(id), so guest reports keep reporter_user_id = NULL.
  const reporterUserId = actor.isGuest ? null : actor.userId;
  const normalizedDetails =
    details?.trim() ||
    (actor.isGuest ? `Submitted by guest participant (${actor.name})` : null);

  await c.env.DB.prepare(
    `INSERT INTO abuse_reports
      (id, reporter_user_id, target_type, target_id, reason, details, status, resolved_by, resolved_at, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'open', NULL, NULL, ?7)`
  )
    .bind(
      reportId,
      reporterUserId,
      targetType,
      resolvedTargetId,
      reason.trim(),
      normalizedDetails,
      now
    )
    .run();

  const report: AbuseReport = {
    id: reportId,
    reporterUserId,
    targetType,
    targetId: resolvedTargetId,
    reason: reason.trim(),
    details: normalizedDetails,
    status: 'open',
    resolvedBy: null,
    resolvedAt: null,
    createdAt: now,
  };

  return c.json(
    {
      report: {
        ...report,
        targetTitle: targetLabel,
      },
    },
    201
  );
});

// ============================================================================
// GET /api/admin/reports — Abuse report triage queue
// ============================================================================
adminRoutes.get('/reports', requireAdmin, async (c) => {
  const { page, pageSize, offset } = parsePagination(
    c.req.query('page'),
    c.req.query('pageSize')
  );
  const statusFilter = c.req.query('status')?.trim();
  const targetTypeFilter = c.req.query('targetType')?.trim();

  const whereClauses: string[] = ['1 = 1'];
  const params: unknown[] = [];

  if (
    statusFilter &&
    statusFilter !== 'all' &&
    ['open', 'investigating', 'resolved', 'dismissed'].includes(statusFilter)
  ) {
    params.push(statusFilter);
    whereClauses.push(`ar.status = ?${params.length}`);
  }

  if (
    targetTypeFilter &&
    targetTypeFilter !== 'all' &&
    ['quiz', 'question_bank', 'user'].includes(targetTypeFilter)
  ) {
    params.push(targetTypeFilter);
    whereClauses.push(`ar.target_type = ?${params.length}`);
  }

  const whereSql = whereClauses.join(' AND ');

  const [countRow, statusCountsRows, rowsRes] = await Promise.all([
    c.env.DB.prepare(`SELECT COUNT(*) AS total FROM abuse_reports ar WHERE ${whereSql}`)
      .bind(...params)
      .first<{ total: number }>(),
    c.env.DB.prepare(
      `SELECT status, COUNT(*) AS cnt FROM abuse_reports GROUP BY status`
    ).all<{ status: AbuseReportStatus; cnt: number }>(),
    c.env.DB.prepare(
      `SELECT ar.*, rep.name AS reporter_name, rep.email AS reporter_email,
              res.name AS resolved_by_name
       FROM abuse_reports ar
       LEFT JOIN users rep ON rep.id = ar.reporter_user_id
       LEFT JOIN users res ON res.id = ar.resolved_by
       WHERE ${whereSql}
       ORDER BY CASE ar.status
                  WHEN 'open' THEN 0
                  WHEN 'investigating' THEN 1
                  WHEN 'resolved' THEN 2
                  ELSE 3
                END,
                ar.created_at DESC
       LIMIT ?${params.length + 1} OFFSET ?${params.length + 2}`
    )
      .bind(...params, pageSize, offset)
      .all<AbuseReportRow>(),
  ]);

  const countsByStatus: Record<AbuseReportStatus, number> = {
    open: 0,
    investigating: 0,
    resolved: 0,
    dismissed: 0,
  };
  for (const row of statusCountsRows.results) {
    countsByStatus[row.status] = row.cnt;
  }

  const reports = await Promise.all(
    rowsRes.results.map(async (row) => {
      const targetTitle = await resolveTargetTitle(
        c.env.DB,
        row.target_type,
        row.target_id
      );
      return {
        ...mapAbuseReportRow(row),
        reporterName: row.reporter_name ?? null,
        reporterEmail: row.reporter_email ?? null,
        resolvedByName: row.resolved_by_name ?? null,
        targetTitle,
      };
    })
  );

  const total = countRow?.total ?? 0;
  return c.json({
    reports,
    countsByStatus,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  });
});

// ============================================================================
// PATCH /api/admin/reports/:id — Update abuse report status & optional target action
// ============================================================================
adminRoutes.patch('/reports/:id', requireAdmin, async (c) => {
  const reportId = c.req.param('id');
  const actor = c.get('actor')!;

  const parsed = await parseJsonBody(c, patchReportBodySchema);
  if (!parsed.ok) return parsed.response;

  const existing = await c.env.DB.prepare(
    'SELECT * FROM abuse_reports WHERE id = ?1'
  )
    .bind(reportId)
    .first<AbuseReportRow>();

  if (!existing) {
    return c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: 'Abuse report not found.',
        },
      },
      404
    );
  }

  const now = new Date().toISOString();
  const nextStatus = parsed.data.status;
  const isTerminal = nextStatus === 'resolved' || nextStatus === 'dismissed';
  const resolvedBy = isTerminal ? actor.userId : null;
  const resolvedAt = isTerminal ? now : null;

  await c.env.DB.prepare(
    `UPDATE abuse_reports
     SET status = ?1, resolved_by = ?2, resolved_at = ?3
     WHERE id = ?4`
  )
    .bind(nextStatus, resolvedBy, resolvedAt, reportId)
    .run();

  const action = parsed.data.action ?? 'none';
  if (action === 'close_quiz' && existing.target_type === 'quiz') {
    await c.env.DB.prepare(
      `UPDATE quizzes SET status = 'closed', updated_at = ?1 WHERE id = ?2`
    )
      .bind(now, existing.target_id)
      .run();
  } else if (action === 'archive_quiz' && existing.target_type === 'quiz') {
    await c.env.DB.prepare(
      `UPDATE quizzes SET status = 'archived', updated_at = ?1 WHERE id = ?2`
    )
      .bind(now, existing.target_id)
      .run();
  } else if (
    action === 'make_bank_private' &&
    existing.target_type === 'question_bank'
  ) {
    await c.env.DB.prepare(
      `UPDATE question_banks SET is_public = 0, updated_at = ?1 WHERE id = ?2`
    )
      .bind(now, existing.target_id)
      .run();
  }

  const updated = await c.env.DB.prepare(
    `SELECT ar.*, rep.name AS reporter_name, rep.email AS reporter_email,
            res.name AS resolved_by_name
     FROM abuse_reports ar
     LEFT JOIN users rep ON rep.id = ar.reporter_user_id
     LEFT JOIN users res ON res.id = ar.resolved_by
     WHERE ar.id = ?1`
  )
    .bind(reportId)
    .first<AbuseReportRow>();

  const targetTitle = await resolveTargetTitle(
    c.env.DB,
    existing.target_type,
    existing.target_id
  );

  return c.json({
    report: {
      ...mapAbuseReportRow(updated ?? existing),
      reporterName: updated?.reporter_name ?? null,
      reporterEmail: updated?.reporter_email ?? null,
      resolvedByName: updated?.resolved_by_name ?? null,
      targetTitle,
    },
    appliedAction: action,
  });
});

// ============================================================================
// GET /api/admin/users — List & filter users
// ============================================================================
adminRoutes.get('/users', requireAdmin, async (c) => {
  const { page, pageSize, offset } = parsePagination(
    c.req.query('page'),
    c.req.query('pageSize')
  );
  const query = (c.req.query('q') ?? '').trim().toLowerCase();
  const roleFilter = c.req.query('role')?.trim();

  const whereClauses: string[] = ['1 = 1'];
  const params: unknown[] = [];

  if (
    roleFilter &&
    roleFilter !== 'all' &&
    ['creator', 'participant', 'admin'].includes(roleFilter)
  ) {
    params.push(roleFilter);
    whereClauses.push(`u.role = ?${params.length}`);
  }

  if (query.length > 0) {
    params.push(`%${query}%`);
    const idx = params.length;
    whereClauses.push(
      `(LOWER(u.email) LIKE ?${idx} OR LOWER(u.name) LIKE ?${idx} OR LOWER(u.id) LIKE ?${idx})`
    );
  }

  const whereSql = whereClauses.join(' AND ');

  const [countRow, usersRes] = await Promise.all([
    c.env.DB.prepare(`SELECT COUNT(*) AS total FROM users u WHERE ${whereSql}`)
      .bind(...params)
      .first<{ total: number }>(),
    c.env.DB.prepare(
      `SELECT u.id, u.email, u.name, u.avatar_url, u.role, u.created_at, u.updated_at,
              (SELECT COUNT(*) FROM quizzes q WHERE q.creator_id = u.id) AS quiz_count,
              (SELECT COUNT(*) FROM question_banks qb WHERE qb.owner_id = u.id) AS bank_count,
              (SELECT COUNT(*) FROM attempts a WHERE a.user_id = u.id) AS attempt_count
       FROM users u
       WHERE ${whereSql}
       ORDER BY u.created_at DESC
       LIMIT ?${params.length + 1} OFFSET ?${params.length + 2}`
    )
      .bind(...params, pageSize, offset)
      .all<{
        id: string;
        email: string;
        name: string;
        avatar_url: string | null;
        role: UserRole;
        created_at: string;
        updated_at: string;
        quiz_count: number;
        bank_count: number;
        attempt_count: number;
      }>(),
  ]);

  const total = countRow?.total ?? 0;
  return c.json({
    users: usersRes.results.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      avatarUrl: u.avatar_url,
      role: u.role,
      quizCount: u.quiz_count,
      bankCount: u.bank_count,
      attemptCount: u.attempt_count,
      createdAt: u.created_at,
      updatedAt: u.updated_at,
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  });
});

// ============================================================================
// PATCH /api/admin/users/:id/role — Update a user's RBAC role
// ============================================================================
adminRoutes.patch('/users/:id/role', requireAdmin, async (c) => {
  const targetUserId = c.req.param('id');
  const actor = c.get('actor')!;
  const parsed = await parseJsonBody(c, patchUserRoleSchema);
  if (!parsed.ok) return parsed.response;

  const existing = await c.env.DB.prepare(
    'SELECT id, email, name, avatar_url, role, created_at, updated_at FROM users WHERE id = ?1'
  )
    .bind(targetUserId)
    .first<{
      id: string;
      email: string;
      name: string;
      avatar_url: string | null;
      role: UserRole;
      created_at: string;
      updated_at: string;
    }>();

  if (!existing) {
    return c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: 'User not found.',
        },
      },
      404
    );
  }

  if (targetUserId === actor.userId && parsed.data.role !== 'admin') {
    return c.json(
      {
        error: {
          code: 'CANNOT_DEMOTE_SELF',
          message: 'Admins cannot remove their own admin role while signed in.',
        },
      },
      400
    );
  }

  const now = new Date().toISOString();
  await c.env.DB.prepare(
    'UPDATE users SET role = ?1, updated_at = ?2 WHERE id = ?3'
  )
    .bind(parsed.data.role, now, targetUserId)
    .run();

  return c.json({
    user: {
      id: existing.id,
      email: existing.email,
      name: existing.name,
      avatarUrl: existing.avatar_url,
      role: parsed.data.role,
      createdAt: existing.created_at,
      updatedAt: now,
    },
  });
});

// ============================================================================
// GET /api/admin/quizzes — List & moderate quizzes across creators
// ============================================================================
adminRoutes.get('/quizzes', requireAdmin, async (c) => {
  const { page, pageSize, offset } = parsePagination(
    c.req.query('page'),
    c.req.query('pageSize')
  );
  const query = (c.req.query('q') ?? '').trim().toLowerCase();
  const statusFilter = c.req.query('status')?.trim();
  const modeFilter = c.req.query('mode')?.trim();

  const whereClauses: string[] = ['1 = 1'];
  const params: unknown[] = [];

  if (
    statusFilter &&
    statusFilter !== 'all' &&
    ['draft', 'published', 'active', 'closed', 'archived'].includes(statusFilter)
  ) {
    params.push(statusFilter);
    whereClauses.push(`q.status = ?${params.length}`);
  }

  if (
    modeFilter &&
    modeFilter !== 'all' &&
    ['live', 'scheduled', 'practice'].includes(modeFilter)
  ) {
    params.push(modeFilter);
    whereClauses.push(`q.mode = ?${params.length}`);
  }

  if (query.length > 0) {
    params.push(`%${query}%`);
    const idx = params.length;
    whereClauses.push(
      `(LOWER(q.title) LIKE ?${idx} OR LOWER(q.join_code) LIKE ?${idx} OR LOWER(u.email) LIKE ?${idx} OR LOWER(u.name) LIKE ?${idx})`
    );
  }

  const whereSql = whereClauses.join(' AND ');

  const [countRow, quizzesRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total
       FROM quizzes q
       JOIN users u ON u.id = q.creator_id
       WHERE ${whereSql}`
    )
      .bind(...params)
      .first<{ total: number }>(),
    c.env.DB.prepare(
      `SELECT q.id, q.creator_id, q.title, q.mode, q.join_code, q.access_mode,
              q.status, q.published_at, q.created_at, q.updated_at,
              u.name AS creator_name, u.email AS creator_email,
              (SELECT COUNT(*) FROM attempts a WHERE a.quiz_id = q.id) AS attempt_count,
              (SELECT COUNT(*) FROM abuse_reports ar
               WHERE ar.target_type = 'quiz' AND ar.target_id = q.id
                 AND ar.status IN ('open', 'investigating')) AS open_report_count
       FROM quizzes q
       JOIN users u ON u.id = q.creator_id
       WHERE ${whereSql}
       ORDER BY q.updated_at DESC
       LIMIT ?${params.length + 1} OFFSET ?${params.length + 2}`
    )
      .bind(...params, pageSize, offset)
      .all<{
        id: string;
        creator_id: string;
        title: string;
        mode: QuizMode;
        join_code: string;
        access_mode: string;
        status: QuizStatus;
        published_at: string | null;
        created_at: string;
        updated_at: string;
        creator_name: string;
        creator_email: string;
        attempt_count: number;
        open_report_count: number;
      }>(),
  ]);

  const total = countRow?.total ?? 0;
  return c.json({
    quizzes: quizzesRes.results.map((q) => ({
      id: q.id,
      creatorId: q.creator_id,
      creatorName: q.creator_name,
      creatorEmail: q.creator_email,
      title: q.title,
      mode: q.mode,
      joinCode: q.join_code,
      accessMode: q.access_mode,
      status: q.status,
      attemptCount: q.attempt_count,
      openReportCount: q.open_report_count,
      publishedAt: q.published_at,
      createdAt: q.created_at,
      updatedAt: q.updated_at,
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  });
});

// ============================================================================
// PATCH /api/admin/quizzes/:id/status — Moderate quiz status
// ============================================================================
adminRoutes.patch('/quizzes/:id/status', requireAdmin, async (c) => {
  const quizId = c.req.param('id');
  const parsed = await parseJsonBody(c, patchQuizStatusSchema);
  if (!parsed.ok) return parsed.response;

  const existing = await c.env.DB.prepare(
    'SELECT id, creator_id, title, mode, join_code, status, published_at, created_at, updated_at FROM quizzes WHERE id = ?1'
  )
    .bind(quizId)
    .first<{
      id: string;
      creator_id: string;
      title: string;
      mode: QuizMode;
      join_code: string;
      status: QuizStatus;
      published_at: string | null;
      created_at: string;
      updated_at: string;
    }>();

  if (!existing) {
    return c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: 'Quiz not found.',
        },
      },
      404
    );
  }

  const now = new Date().toISOString();
  const nextStatus = parsed.data.status;
  const nextPublishedAt =
    existing.published_at ??
    (nextStatus === 'published' || nextStatus === 'active' ? now : null);

  await c.env.DB.prepare(
    `UPDATE quizzes
     SET status = ?1, published_at = ?2, updated_at = ?3
     WHERE id = ?4`
  )
    .bind(nextStatus, nextPublishedAt, now, quizId)
    .run();

  return c.json({
    quiz: {
      id: existing.id,
      creatorId: existing.creator_id,
      title: existing.title,
      mode: existing.mode,
      joinCode: existing.join_code,
      status: nextStatus,
      publishedAt: nextPublishedAt,
      createdAt: existing.created_at,
      updatedAt: now,
    },
  });
});

// ============================================================================
// PATCH /api/admin/banks/:id/visibility — Moderate public question bank visibility
// ============================================================================
adminRoutes.patch('/banks/:id/visibility', requireAdmin, async (c) => {
  const bankId = c.req.param('id');
  const parsed = await parseJsonBody(c, patchBankVisibilitySchema);
  if (!parsed.ok) return parsed.response;

  const existing = await c.env.DB.prepare(
    'SELECT id, title, is_public FROM question_banks WHERE id = ?1'
  )
    .bind(bankId)
    .first<{ id: string; title: string; is_public: number }>();

  if (!existing) {
    return c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: 'Question bank not found.',
        },
      },
      404
    );
  }

  const now = new Date().toISOString();
  await c.env.DB.prepare(
    'UPDATE question_banks SET is_public = ?1, updated_at = ?2 WHERE id = ?3'
  )
    .bind(parsed.data.isPublic ? 1 : 0, now, bankId)
    .run();

  return c.json({
    bank: {
      id: existing.id,
      title: existing.title,
      isPublic: parsed.data.isPublic,
      updatedAt: now,
    },
  });
});

// ============================================================================
// GET /api/admin/quota — Cloudflare Free-tier quota telemetry
// ============================================================================
adminRoutes.get('/quota', requireAdmin, async (c) => {
  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  const cutoff24h = new Date(nowDate.getTime() - 24 * 60 * 60 * 1000).toISOString();

  const [
    writesEstimateRow,
    quizCountsRow,
    blobStatsRow,
    expiredBlobRow,
    platformTotalsRow,
  ] = await Promise.all([
    c.env.DB.prepare(
      `SELECT
        (SELECT COUNT(*) FROM users WHERE created_at >= ?1) +
        (SELECT COUNT(*) FROM sessions WHERE created_at >= ?1) +
        (SELECT COUNT(*) FROM magic_link_tokens WHERE created_at >= ?1) +
        (SELECT COUNT(*) FROM question_banks WHERE updated_at >= ?1) +
        (SELECT COUNT(*) FROM import_batches WHERE created_at >= ?1) +
        (SELECT COUNT(*) FROM import_files WHERE created_at >= ?1) +
        (SELECT COUNT(*) FROM questions WHERE updated_at >= ?1) +
        (SELECT COUNT(*) FROM question_versions WHERE created_at >= ?1) +
        (SELECT COUNT(*) FROM quizzes WHERE updated_at >= ?1) +
        (SELECT COUNT(*) FROM attempts WHERE started_at >= ?1) +
        (SELECT COUNT(*) FROM attempt_answers WHERE answered_at >= ?1) +
        (SELECT COUNT(*) FROM activity_logs WHERE created_at >= ?1) +
        (SELECT COUNT(*) FROM user_badges WHERE awarded_at >= ?1) +
        (SELECT COUNT(*) FROM abuse_reports WHERE created_at >= ?1) +
        (SELECT COUNT(*) FROM asset_blobs WHERE created_at >= ?1) AS rows_24h`
    )
      .bind(cutoff24h)
      .first<{ rows_24h: number }>(),
    c.env.DB.prepare(
      `SELECT
        SUM(CASE WHEN mode = 'live' AND status = 'active' THEN 1 ELSE 0 END) AS active_live_rooms,
        SUM(CASE WHEN status IN ('published', 'active') THEN 1 ELSE 0 END) AS active_quizzes,
        COUNT(*) AS total_quizzes
       FROM quizzes`
    ).first<{
      active_live_rooms: number | null;
      active_quizzes: number | null;
      total_quizzes: number;
    }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS total_bytes
       FROM asset_blobs`
    ).first<{ cnt: number; total_bytes: number }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt
       FROM asset_blobs
       WHERE expires_at IS NOT NULL AND expires_at <= ?1`
    )
      .bind(nowIso)
      .first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT
        (SELECT COUNT(*) FROM users) AS total_users,
        (SELECT COUNT(*) FROM question_banks) AS total_banks,
        (SELECT COUNT(*) FROM attempts) AS total_attempts,
        (SELECT COUNT(*) FROM abuse_reports WHERE status IN ('open', 'investigating')) AS open_reports`
    ).first<{
      total_users: number;
      total_banks: number;
      total_attempts: number;
      open_reports: number;
    }>(),
  ]);

  const d1RowsWrittenEstimate24h = writesEstimateRow?.rows_24h ?? 0;
  const activeLiveRooms = quizCountsRow?.active_live_rooms ?? 0;
  const activeQuizzes = quizCountsRow?.active_quizzes ?? 0;
  const storedBlobCount = blobStatsRow?.cnt ?? 0;
  const storedBlobBytes = blobStatsRow?.total_bytes ?? 0;
  const expiredBlobCount = expiredBlobRow?.cnt ?? 0;
  const r2Enabled = Boolean(c.env.ASSETS_BUCKET);
  const storageBackend = r2Enabled ? 'r2' : 'd1';
  const d1UsageRatio =
    Math.round((d1RowsWrittenEstimate24h / D1_FREE_DAILY_WRITE_LIMIT) * 10000) /
    10000;

  const warnings: string[] = [];
  let warningLevel: 'normal' | 'warning' | 'critical' = 'normal';

  if (d1UsageRatio >= 0.85) {
    warningLevel = 'critical';
    warnings.push(
      `D1 24h write estimate (${d1RowsWrittenEstimate24h.toLocaleString()}) exceeds 85% of the 100,000 free daily limit.`
    );
  } else if (d1UsageRatio >= 0.6) {
    warningLevel = 'warning';
    warnings.push(
      `D1 24h write estimate (${d1RowsWrittenEstimate24h.toLocaleString()}) exceeds 60% of the 100,000 free daily limit.`
    );
  }

  if (!r2Enabled && storedBlobBytes >= D1_SOFT_BLOB_WARNING_BYTES) {
    if (warningLevel === 'normal') warningLevel = 'warning';
    warnings.push(
      'D1 asset_blobs storage exceeds 400 MB soft threshold. Enable R2 ASSETS_BUCKET or purge expired blobs.'
    );
  }

  if (expiredBlobCount > 0) {
    if (warningLevel === 'normal') warningLevel = 'warning';
    warnings.push(
      `${expiredBlobCount} expired temporary import blob${expiredBlobCount === 1 ? '' : 's'} can be purged.`
    );
  }

  if ((platformTotalsRow?.open_reports ?? 0) > 0) {
    warnings.push(
      `${platformTotalsRow?.open_reports} open or investigating abuse report${platformTotalsRow?.open_reports === 1 ? '' : 's'} pending moderation.`
    );
  }

  const quota: QuotaTelemetry = {
    d1RowsWrittenEstimate24h,
    d1DailyLimit: D1_FREE_DAILY_WRITE_LIMIT,
    activeLiveRooms,
    storedBlobCount,
    storedBlobBytes,
    r2Enabled,
    updatedAt: nowIso,
  };

  return c.json({
    ...quota,
    quota,
    activeQuizzes,
    expiredBlobCount,
    storageBackend,
    d1UsageRatio,
    warningLevel,
    warnings,
    totals: {
      users: platformTotalsRow?.total_users ?? 0,
      quizzes: quizCountsRow?.total_quizzes ?? 0,
      banks: platformTotalsRow?.total_banks ?? 0,
      attempts: platformTotalsRow?.total_attempts ?? 0,
      openReports: platformTotalsRow?.open_reports ?? 0,
    },
  });
});

// ============================================================================
// POST /api/admin/blobs/purge — Purge expired blobs via StorageAdapter
// ============================================================================
adminRoutes.post('/blobs/purge', requireAdmin, async (c) => {
  const storage = createStorageAdapter(c.env);
  const nowIso = new Date().toISOString();
  const purgedCount = await storage.purgeExpired(nowIso);
  return c.json({
    purgedCount,
    storageBackend: storage.backend,
    updatedAt: nowIso,
  });
});

// Catch-all for unknown /api/admin/* routes (always admin-gated first)
adminRoutes.all('*', requireAdmin, (c) =>
  c.json(
    {
      error: {
        code: 'NOT_FOUND',
        message: `Admin route not found: ${c.req.method} ${c.req.path}`,
      },
    },
    404
  )
);
