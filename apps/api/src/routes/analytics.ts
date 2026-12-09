import { Hono, type Context } from 'hono';
import type {
  BadgeCode,
  QuestionAnalyticsItem,
  QuizAnalyticsSummary,
  QuizMode,
  QuizStatus,
  TopicBreakdownItem,
  UserBadge,
} from '@quizpilot/shared';
import type { AppEnv } from '../env.js';
import { randomId } from '../lib/crypto.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

export const analyticsRoutes = new Hono<AppEnv>();

analyticsRoutes.use('*', requireAuth);

interface QuizMetaRow {
  id: string;
  creator_id: string;
  title: string;
  description: string | null;
  mode: QuizMode;
  join_code: string;
  status: QuizStatus;
  duration_sec: number | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

interface QuizQuestionSnapshotRow {
  question_version_id: string;
  order_index: number;
  pool_group: string | null;
  marks_override: number | null;
  snapshot_json: string;
  qv_type: string | null;
  qv_stem_md: string | null;
  qv_difficulty: string | null;
  qv_subject: string | null;
  qv_topic: string | null;
  qv_marks: number | null;
}

interface QuestionVersionFallbackRow {
  id: string;
  type: string;
  stem_md: string;
  difficulty: string;
  subject: string | null;
  topic: string | null;
  marks: number;
}

interface AttemptRow {
  id: string;
  quiz_id: string;
  user_id: string | null;
  guest_id: string | null;
  display_name: string;
  assigned_questions_json: string;
  started_at: string;
  server_deadline_at: string | null;
  submitted_at: string | null;
  status: 'in_progress' | 'submitted' | 'timed_out' | 'regraded';
  score: number | null;
  max_score: number | null;
  correct_count: number;
  incorrect_count: number;
  unanswered_count: number;
  regraded_at: string | null;
}

interface AttemptAnswerRow {
  attempt_id: string;
  question_version_id: string;
  answer_json: string | null;
  is_correct: number | null;
  awarded_marks: number | null;
  manual_override: number | null;
  answered_at: string;
}

interface ScoreDistributionBucket {
  label: string;
  minPct: number;
  maxPct: number;
  count: number;
  percentage: number;
}

interface DetailedQuestionAnalyticsItem extends QuestionAnalyticsItem {
  orderIndex: number;
  poolGroup: string | null;
  type: string;
  difficulty: string;
  subject: string | null;
  topic: string | null;
  marks: number;
  isDifficult: boolean;
}

interface GroundedAnalyticsInsight {
  headline: string;
  highlights: string[];
  focusAreas: string[];
}

interface BadgeDefinition {
  code: BadgeCode;
  title: string;
  description: string;
  criteriaLabel: string;
}

const BADGE_CATALOG: readonly BadgeDefinition[] = [
  {
    code: 'first_quiz_completed',
    title: 'First Steps',
    description: 'Completed your first quiz assessment.',
    criteriaLabel: 'Complete 1 quiz attempt',
  },
  {
    code: 'perfect_score',
    title: 'Perfectionist',
    description: 'Achieved 100% on a completed quiz attempt.',
    criteriaLabel: 'Score 100% on a quiz',
  },
  {
    code: 'streak_5',
    title: 'Hot Streak (5x)',
    description: 'Answered 5 or more questions correctly in a row.',
    criteriaLabel: '5 consecutive correct answers',
  },
  {
    code: 'speed_master',
    title: 'Speed Master',
    description: 'Finished a timed quiz under 50% of the clock with at least 80% accuracy.',
    criteriaLabel: 'Timed quiz <= 50% duration & >= 80% score',
  },
  {
    code: 'bank_builder_50',
    title: 'Bank Architect',
    description: 'Authored 50 or more active questions across your question banks.',
    criteriaLabel: 'Create 50+ bank questions',
  },
  {
    code: 'live_host_10',
    title: 'Live Host Pro',
    description: 'Hosted 10 or more live classroom quiz sessions.',
    criteriaLabel: 'Host 10+ live sessions',
  },
];

const COMPLETED_STATUSES = new Set(['submitted', 'timed_out', 'regraded']);

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return round2(sorted[mid] ?? 0);
  }
  const left = sorted[mid - 1] ?? 0;
  const right = sorted[mid] ?? 0;
  return round2((left + right) / 2);
}

function computeDurationMs(startedAt: string, submittedAt: string | null): number | null {
  if (!submittedAt) return null;
  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(submittedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return null;
  }
  return endMs - startMs;
}

function buildStemPreview(stemMd: string, maxLength = 120): string {
  const compact = stemMd.replace(/\s+/g, ' ').trim();
  if (compact.length <= maxLength) return compact;
  return `${compact.slice(0, maxLength - 3)}...`;
}

function extractAssignedIds(raw: string | null | undefined): string[] {
  const parsed = safeJsonParse<unknown>(raw, []);
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of parsed) {
    const id =
      typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object' && typeof (entry as { questionVersionId?: unknown }).questionVersionId === 'string'
          ? (entry as { questionVersionId: string }).questionVersionId
          : null;
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function isAnswerProvided(answerJson: string | null): boolean {
  if (answerJson === null) return false;
  const trimmed = answerJson.trim();
  return trimmed.length > 0 && trimmed !== 'null';
}

function isAnswerMarkedCorrect(row: Pick<AttemptAnswerRow, 'is_correct' | 'manual_override'>): boolean {
  if (row.is_correct === 1) return true;
  if (row.is_correct === 0) return false;
  return row.manual_override !== null && row.manual_override > 0;
}

/**
 * Neutralize spreadsheet formula injection (OWASP CWE-1236) and apply RFC 4180 CSV quoting.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text) || /^[\s\u00A0]*[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function sanitizeFilenameSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'quiz';
}

async function loadAuthorizedQuiz(
  c: Context<AppEnv>,
  quizId: string
): Promise<{ ok: true; quiz: QuizMetaRow } | { ok: false; response: Response }> {
  const actor = c.get('actor')!;
  const quiz = await c.env.DB.prepare(
    `SELECT id, creator_id, title, description, mode, join_code, status,
            duration_sec, published_at, created_at, updated_at
     FROM quizzes
     WHERE id = ?1`
  )
    .bind(quizId)
    .first<QuizMetaRow>();

  if (!quiz) {
    return {
      ok: false,
      response: c.json(
        {
          error: {
            code: 'NOT_FOUND',
            message: 'Quiz not found.',
          },
        },
        404
      ),
    };
  }

  if (quiz.creator_id !== actor.userId && actor.role !== 'admin') {
    return {
      ok: false,
      response: c.json(
        {
          error: {
            code: 'FORBIDDEN',
            message: 'Only the quiz creator or an admin can access analytics for this quiz.',
          },
        },
        403
      ),
    };
  }

  return { ok: true, quiz };
}

async function computeQuizAnalytics(db: D1Database, quiz: QuizMetaRow) {
  const snapshotResult = await db
    .prepare(
      `SELECT qq.question_version_id, qq.order_index, qq.pool_group, qq.marks_override, qq.snapshot_json,
              qv.type AS qv_type, qv.stem_md AS qv_stem_md, qv.difficulty AS qv_difficulty,
              qv.subject AS qv_subject, qv.topic AS qv_topic, qv.marks AS qv_marks
       FROM quiz_questions qq
       LEFT JOIN question_versions qv ON qv.id = qq.question_version_id
       WHERE qq.quiz_id = ?1
       ORDER BY qq.order_index ASC`
    )
    .bind(quiz.id)
    .all<QuizQuestionSnapshotRow>();

  interface QuestionMeta {
    questionVersionId: string;
    orderIndex: number;
    poolGroup: string | null;
    type: string;
    stemMd: string;
    difficulty: string;
    subject: string | null;
    topic: string | null;
    marks: number;
  }

  const questionMetaMap = new Map<string, QuestionMeta>();
  for (const row of snapshotResult.results) {
    const snap = safeJsonParse<Record<string, unknown>>(row.snapshot_json, {});
    const stemMd =
      (typeof snap.stemMd === 'string' && snap.stemMd) ||
      (typeof snap.stem_md === 'string' && snap.stem_md) ||
      row.qv_stem_md ||
      'Untitled question';
    const subject =
      typeof snap.subject === 'string'
        ? snap.subject
        : row.qv_subject ?? null;
    const topic =
      typeof snap.topic === 'string'
        ? snap.topic
        : row.qv_topic ?? null;
    const type =
      (typeof snap.type === 'string' && snap.type) ||
      row.qv_type ||
      'single_mcq';
    const difficulty =
      (typeof snap.difficulty === 'string' && snap.difficulty) ||
      row.qv_difficulty ||
      'medium';
    const rawMarks =
      row.marks_override ??
      (typeof snap.marks === 'number' ? snap.marks : row.qv_marks ?? 1);

    questionMetaMap.set(row.question_version_id, {
      questionVersionId: row.question_version_id,
      orderIndex: row.order_index,
      poolGroup: row.pool_group,
      type,
      stemMd,
      difficulty,
      subject,
      topic,
      marks: rawMarks,
    });
  }

  const attemptsResult = await db
    .prepare(
      `SELECT id, quiz_id, user_id, guest_id, display_name, assigned_questions_json,
              started_at, server_deadline_at, submitted_at, status, score, max_score,
              correct_count, incorrect_count, unanswered_count, regraded_at
       FROM attempts
       WHERE quiz_id = ?1
       ORDER BY started_at ASC`
    )
    .bind(quiz.id)
    .all<AttemptRow>();

  const attempts = attemptsResult.results;
  const completedAttempts = attempts.filter((a) => COMPLETED_STATUSES.has(a.status));

  const answersResult = await db
    .prepare(
      `SELECT aa.attempt_id, aa.question_version_id, aa.answer_json, aa.is_correct,
              aa.awarded_marks, aa.manual_override, aa.answered_at
       FROM attempt_answers aa
       JOIN attempts a ON a.id = aa.attempt_id
       WHERE a.quiz_id = ?1`
    )
    .bind(quiz.id)
    .all<AttemptAnswerRow>();

  const answersByAttempt = new Map<string, AttemptAnswerRow[]>();
  const missingQuestionIds = new Set<string>();
  for (const ans of answersResult.results) {
    const list = answersByAttempt.get(ans.attempt_id) ?? [];
    list.push(ans);
    answersByAttempt.set(ans.attempt_id, list);
    if (!questionMetaMap.has(ans.question_version_id)) {
      missingQuestionIds.add(ans.question_version_id);
    }
  }

  for (const att of completedAttempts) {
    for (const qvid of extractAssignedIds(att.assigned_questions_json)) {
      if (!questionMetaMap.has(qvid)) {
        missingQuestionIds.add(qvid);
      }
    }
  }

  if (missingQuestionIds.size > 0) {
    const ids = Array.from(missingQuestionIds);
    const placeholders = ids.map((_, idx) => `?${idx + 1}`).join(', ');
    const fallbackRows = await db
      .prepare(
        `SELECT id, type, stem_md, difficulty, subject, topic, marks
         FROM question_versions
         WHERE id IN (${placeholders})`
      )
      .bind(...ids)
      .all<QuestionVersionFallbackRow>();

    let nextOrder = questionMetaMap.size;
    for (const row of fallbackRows.results) {
      questionMetaMap.set(row.id, {
        questionVersionId: row.id,
        orderIndex: nextOrder++,
        poolGroup: null,
        type: row.type,
        stemMd: row.stem_md,
        difficulty: row.difficulty,
        subject: row.subject,
        topic: row.topic,
        marks: row.marks,
      });
    }
  }

  // Score statistics & distribution across completed attempts
  const scores: number[] = [];
  const durationsMs: number[] = [];
  const defaultPossibleMax = Array.from(questionMetaMap.values()).reduce(
    (sum, item) => sum + item.marks,
    0
  );
  let maxPossibleObserved = 0;

  const bucketDefs = [
    { label: '0–19%', minPct: 0, maxPct: 19, count: 0 },
    { label: '20–39%', minPct: 20, maxPct: 39, count: 0 },
    { label: '40–59%', minPct: 40, maxPct: 59, count: 0 },
    { label: '60–79%', minPct: 60, maxPct: 79, count: 0 },
    { label: '80–100%', minPct: 80, maxPct: 100, count: 0 },
  ];

  for (const att of completedAttempts) {
    const score = att.score ?? 0;
    const maxScore = att.max_score && att.max_score > 0 ? att.max_score : defaultPossibleMax;
    scores.push(score);
    if (maxScore > maxPossibleObserved) {
      maxPossibleObserved = maxScore;
    }

    const duration = computeDurationMs(att.started_at, att.submitted_at);
    if (duration !== null) {
      durationsMs.push(duration);
    }

    const pct = maxScore > 0 ? Math.max(0, Math.min(100, (score / maxScore) * 100)) : 0;
    const bucketIdx =
      pct < 20 ? 0 : pct < 40 ? 1 : pct < 60 ? 2 : pct < 80 ? 3 : 4;
    const bucket = bucketDefs[bucketIdx];
    if (bucket) {
      bucket.count += 1;
    }
  }

  const completedCount = completedAttempts.length;
  const averageScore =
    completedCount > 0
      ? round2(scores.reduce((sum, s) => sum + s, 0) / completedCount)
      : 0;
  const medianScore = computeMedian(scores);
  const minScore = completedCount > 0 ? round2(Math.min(...scores)) : 0;
  const maxScore = completedCount > 0 ? round2(Math.max(...scores)) : 0;
  const averageDurationMs =
    durationsMs.length > 0
      ? Math.round(durationsMs.reduce((sum, d) => sum + d, 0) / durationsMs.length)
      : null;

  const scoreDistribution: ScoreDistributionBucket[] = bucketDefs.map((b) => ({
    label: b.label,
    minPct: b.minPct,
    maxPct: b.maxPct,
    count: b.count,
    percentage: completedCount > 0 ? round2((b.count / completedCount) * 100) : 0,
  }));

  // Per-question counters using servedCount from assigned_questions_json as denominator
  const questionAccumulators = new Map<
    string,
    { servedCount: number; answeredCount: number; correctCount: number; timeDeltasMs: number[] }
  >();

  for (const qvid of questionMetaMap.keys()) {
    questionAccumulators.set(qvid, {
      servedCount: 0,
      answeredCount: 0,
      correctCount: 0,
      timeDeltasMs: [],
    });
  }

  const ensureQuestionAcc = (qvid: string) => {
    let acc = questionAccumulators.get(qvid);
    if (!acc) {
      acc = { servedCount: 0, answeredCount: 0, correctCount: 0, timeDeltasMs: [] };
      questionAccumulators.set(qvid, acc);
    }
    return acc;
  };

  for (const att of completedAttempts) {
    const attemptAnswers = answersByAttempt.get(att.id) ?? [];
    let assignedIds = extractAssignedIds(att.assigned_questions_json);
    if (assignedIds.length === 0 && attemptAnswers.length > 0) {
      assignedIds = Array.from(new Set(attemptAnswers.map((a) => a.question_version_id)));
    }
    const assignedSet = new Set(assignedIds);

    for (const qvid of assignedSet) {
      ensureQuestionAcc(qvid).servedCount += 1;
    }

    // Track sequential answer time deltas when distinct timestamps are present
    const timedAnswers = attemptAnswers
      .filter((a) => isAnswerProvided(a.answer_json))
      .map((a) => ({ qvid: a.question_version_id, ts: Date.parse(a.answered_at) }))
      .filter((a) => Number.isFinite(a.ts))
      .sort((a, b) => a.ts - b.ts);

    let prevTs = Date.parse(att.started_at);
    for (const item of timedAnswers) {
      if (Number.isFinite(prevTs) && item.ts > prevTs) {
        const delta = item.ts - prevTs;
        if (delta <= 3_600_000) {
          ensureQuestionAcc(item.qvid).timeDeltasMs.push(delta);
        }
      }
      prevTs = item.ts;
    }

    for (const ans of attemptAnswers) {
      const acc = ensureQuestionAcc(ans.question_version_id);
      if (!assignedSet.has(ans.question_version_id)) {
        // Defensive guard so answeredCount never exceeds servedCount if upstream omitted ID
        acc.servedCount += 1;
        assignedSet.add(ans.question_version_id);
      }
      if (isAnswerProvided(ans.answer_json)) {
        acc.answeredCount += 1;
      }
      if (isAnswerMarkedCorrect(ans)) {
        acc.correctCount += 1;
      }
    }
  }

  const questionStats: DetailedQuestionAnalyticsItem[] = [];
  const topicAggMap = new Map<
    string,
    { subject: string | null; topic: string | null; attempted: number; correct: number }
  >();

  let fallbackOrder = 0;
  for (const [qvid, acc] of questionAccumulators.entries()) {
    const meta = questionMetaMap.get(qvid);
    const accuracyRate =
      acc.servedCount > 0 ? round4(acc.correctCount / acc.servedCount) : 0;
    const avgTimeMs =
      acc.timeDeltasMs.length > 0
        ? Math.round(
            acc.timeDeltasMs.reduce((sum, ms) => sum + ms, 0) / acc.timeDeltasMs.length
          )
        : null;

    const item: DetailedQuestionAnalyticsItem = {
      questionVersionId: qvid,
      stemPreview: buildStemPreview(meta?.stemMd ?? `Question ${qvid}`),
      servedCount: acc.servedCount,
      answeredCount: acc.answeredCount,
      correctCount: acc.correctCount,
      accuracyRate,
      avgTimeMs,
      orderIndex: meta?.orderIndex ?? fallbackOrder++,
      poolGroup: meta?.poolGroup ?? null,
      type: meta?.type ?? 'single_mcq',
      difficulty: meta?.difficulty ?? 'medium',
      subject: meta?.subject ?? null,
      topic: meta?.topic ?? null,
      marks: meta?.marks ?? 1,
      isDifficult: acc.servedCount > 0 && accuracyRate < 0.5,
    };
    questionStats.push(item);

    if (acc.servedCount > 0) {
      const subj = item.subject ?? 'General';
      const top = item.topic ?? 'Uncategorized';
      const key = `${subj}::${top}`;
      const existing = topicAggMap.get(key) ?? {
        subject: item.subject,
        topic: item.topic,
        attempted: 0,
        correct: 0,
      };
      existing.attempted += acc.servedCount;
      existing.correct += acc.correctCount;
      topicAggMap.set(key, existing);
    }
  }

  questionStats.sort((a, b) => a.orderIndex - b.orderIndex);

  const difficultQuestions = questionStats
    .filter((q) => q.isDifficult)
    .sort((a, b) => a.accuracyRate - b.accuracyRate);

  const topicBreakdown: TopicBreakdownItem[] = Array.from(topicAggMap.values())
    .map((item) => ({
      subject: item.subject,
      topic: item.topic,
      attempted: item.attempted,
      correct: item.correct,
      accuracyRate: item.attempted > 0 ? round4(item.correct / item.attempted) : 0,
    }))
    .sort((a, b) => a.accuracyRate - b.accuracyRate || b.attempted - a.attempted);

  const summary: QuizAnalyticsSummary = {
    quizId: quiz.id,
    totalAttempts: attempts.length,
    completedAttempts: completedCount,
    averageScore,
    medianScore,
    maxScore,
    averageDurationMs,
    questionStats,
    topicBreakdown,
  };

  const insights = buildQuizInsights({
    quizTitle: quiz.title,
    completedCount,
    averageScore,
    maxPossibleScore: maxPossibleObserved > 0 ? maxPossibleObserved : defaultPossibleMax,
    difficultQuestions,
    topicBreakdown,
  });

  return {
    quiz: {
      id: quiz.id,
      title: quiz.title,
      description: quiz.description,
      mode: quiz.mode,
      joinCode: quiz.join_code,
      status: quiz.status,
      durationSec: quiz.duration_sec,
      publishedAt: quiz.published_at,
      createdAt: quiz.created_at,
    },
    ...summary,
    minScore,
    maxPossibleScore: round2(
      maxPossibleObserved > 0 ? maxPossibleObserved : defaultPossibleMax
    ),
    scoreDistribution,
    difficultQuestions,
    insights,
  };
}

function buildQuizInsights(params: {
  quizTitle: string;
  completedCount: number;
  averageScore: number;
  maxPossibleScore: number;
  difficultQuestions: DetailedQuestionAnalyticsItem[];
  topicBreakdown: TopicBreakdownItem[];
}): GroundedAnalyticsInsight {
  if (params.completedCount === 0) {
    return {
      headline: `No completed attempts yet for "${params.quizTitle}".`,
      highlights: ['Share the join code with participants to begin collecting performance telemetry.'],
      focusAreas: [],
    };
  }

  const avgPct =
    params.maxPossibleScore > 0
      ? round2((params.averageScore / params.maxPossibleScore) * 100)
      : 0;
  const highlights: string[] = [
    `${params.completedCount} completed attempt${params.completedCount === 1 ? '' : 's'} with ${avgPct}% average score (${params.averageScore}/${params.maxPossibleScore}).`,
  ];

  const strongestTopic = [...params.topicBreakdown].sort(
    (a, b) => b.accuracyRate - a.accuracyRate
  )[0];
  if (strongestTopic) {
    const label = strongestTopic.topic ?? strongestTopic.subject ?? 'General';
    highlights.push(
      `Highest topic mastery: ${label} at ${Math.round(strongestTopic.accuracyRate * 100)}% accuracy.`
    );
  }

  const focusAreas: string[] = [];
  if (params.difficultQuestions.length > 0) {
    focusAreas.push(
      `${params.difficultQuestions.length} question${params.difficultQuestions.length === 1 ? '' : 's'} scored below 50% accuracy; review wording or distractors.`
    );
  }
  const weakestTopic = params.topicBreakdown[0];
  if (weakestTopic && weakestTopic.accuracyRate < 0.7) {
    const label = weakestTopic.topic ?? weakestTopic.subject ?? 'General';
    focusAreas.push(
      `Topic needing review: ${label} (${Math.round(weakestTopic.accuracyRate * 100)}% across ${weakestTopic.attempted} served items).`
    );
  }

  return {
    headline:
      avgPct >= 75
        ? `Strong cohort mastery (${avgPct}% average) on "${params.quizTitle}".`
        : avgPct >= 50
          ? `Moderate mastery (${avgPct}% average) with targeted review opportunities.`
          : `Challenging assessment (${avgPct}% average) — consider reviewing flagged items.`,
    highlights,
    focusAreas,
  };
}

interface UserBadgeRow {
  id: string;
  user_id: string;
  badge_code: BadgeCode;
  title: string;
  description: string;
  metadata_json: string | null;
  awarded_at: string;
}

async function evaluateAndAwardBadges(
  db: D1Database,
  userId: string
): Promise<UserBadge[]> {
  const existingRows = await db
    .prepare(
      `SELECT id, user_id, badge_code, title, description, metadata_json, awarded_at
       FROM user_badges
       WHERE user_id = ?1
       ORDER BY awarded_at ASC`
    )
    .bind(userId)
    .all<UserBadgeRow>();

  const existingCodes = new Set(existingRows.results.map((r) => r.badge_code));

  const userAttempts = await db
    .prepare(
      `SELECT a.id, a.quiz_id, a.started_at, a.server_deadline_at, a.submitted_at,
              a.status, a.score, a.max_score, a.correct_count, a.incorrect_count,
              a.unanswered_count, q.duration_sec
       FROM attempts a
       JOIN quizzes q ON q.id = a.quiz_id
       WHERE a.user_id = ?1
         AND a.status IN ('submitted', 'timed_out', 'regraded')
       ORDER BY COALESCE(a.submitted_at, a.started_at) ASC`
    )
    .bind(userId)
    .all<
      AttemptRow & {
        duration_sec: number | null;
      }
    >();

  const completedAttempts = userAttempts.results;
  const toAward: Array<{ code: BadgeCode; metadata?: Record<string, unknown> }> = [];

  if (!existingCodes.has('first_quiz_completed') && completedAttempts.length >= 1) {
    toAward.push({
      code: 'first_quiz_completed',
      metadata: { completedAttempts: completedAttempts.length },
    });
  }

  if (!existingCodes.has('perfect_score')) {
    const perfect = completedAttempts.find(
      (a) =>
        a.max_score !== null &&
        a.max_score > 0 &&
        a.score !== null &&
        a.score >= a.max_score &&
        a.incorrect_count === 0 &&
        a.unanswered_count === 0
    );
    if (perfect) {
      toAward.push({
        code: 'perfect_score',
        metadata: { attemptId: perfect.id, quizId: perfect.quiz_id },
      });
    }
  }

  if (!existingCodes.has('speed_master')) {
    const fast = completedAttempts.find((a) => {
      const durationMs = computeDurationMs(a.started_at, a.submitted_at);
      if (durationMs === null || durationMs <= 0) return false;
      const maxScore = a.max_score ?? 0;
      if (maxScore <= 0 || a.score === null || a.score / maxScore < 0.8) {
        return false;
      }
      let allottedMs: number | null =
        a.duration_sec && a.duration_sec > 0 ? a.duration_sec * 1000 : null;
      if (allottedMs === null && a.server_deadline_at) {
        const dl = computeDurationMs(a.started_at, a.server_deadline_at);
        if (dl && dl > 0) allottedMs = dl;
      }
      return allottedMs !== null && allottedMs > 0 && durationMs <= allottedMs * 0.5;
    });
    if (fast) {
      toAward.push({
        code: 'speed_master',
        metadata: { attemptId: fast.id, quizId: fast.quiz_id },
      });
    }
  }

  if (!existingCodes.has('streak_5') && completedAttempts.length > 0) {
    const answerSeq = await db
      .prepare(
        `SELECT aa.is_correct, aa.manual_override
         FROM attempt_answers aa
         JOIN attempts a ON a.id = aa.attempt_id
         WHERE a.user_id = ?1
           AND a.status IN ('submitted', 'timed_out', 'regraded')
         ORDER BY aa.answered_at ASC, aa.id ASC`
      )
      .bind(userId)
      .all<Pick<AttemptAnswerRow, 'is_correct' | 'manual_override'>>();

    let currentStreak = 0;
    let bestStreak = 0;
    for (const ans of answerSeq.results) {
      if (isAnswerMarkedCorrect(ans)) {
        currentStreak += 1;
        if (currentStreak > bestStreak) bestStreak = currentStreak;
      } else {
        currentStreak = 0;
      }
    }

    let quizPassStreak = 0;
    let bestQuizPassStreak = 0;
    for (const att of completedAttempts) {
      const pass =
        att.max_score !== null &&
        att.max_score > 0 &&
        att.score !== null &&
        att.score / att.max_score >= 0.7;
      if (pass) {
        quizPassStreak += 1;
        if (quizPassStreak > bestQuizPassStreak) bestQuizPassStreak = quizPassStreak;
      } else {
        quizPassStreak = 0;
      }
    }

    if (bestStreak >= 5 || bestQuizPassStreak >= 5) {
      toAward.push({
        code: 'streak_5',
        metadata: { longestAnswerStreak: bestStreak, quizPassStreak: bestQuizPassStreak },
      });
    }
  }

  if (!existingCodes.has('bank_builder_50')) {
    const bankCountRow = await db
      .prepare(
        `SELECT COUNT(*) AS total
         FROM questions q
         JOIN question_banks qb ON qb.id = q.bank_id
         WHERE qb.owner_id = ?1 AND q.deleted_at IS NULL`
      )
      .bind(userId)
      .first<{ total: number }>();

    if ((bankCountRow?.total ?? 0) >= 50) {
      toAward.push({
        code: 'bank_builder_50',
        metadata: { questionCount: bankCountRow?.total ?? 0 },
      });
    }
  }

  if (!existingCodes.has('live_host_10')) {
    const liveHostRow = await db
      .prepare(
        `SELECT COUNT(*) AS total
         FROM quizzes
         WHERE creator_id = ?1
           AND mode = 'live'
           AND status IN ('active', 'closed')`
      )
      .bind(userId)
      .first<{ total: number }>();

    if ((liveHostRow?.total ?? 0) >= 10) {
      toAward.push({
        code: 'live_host_10',
        metadata: { liveSessions: liveHostRow?.total ?? 0 },
      });
    }
  }

  if (toAward.length > 0) {
    const now = new Date().toISOString();
    for (const item of toAward) {
      const def = BADGE_CATALOG.find((b) => b.code === item.code);
      if (!def) continue;
      await db
        .prepare(
          `INSERT OR IGNORE INTO user_badges (id, user_id, badge_code, title, description, metadata_json, awarded_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
        )
        .bind(
          randomId('bdg'),
          userId,
          def.code,
          def.title,
          def.description,
          item.metadata ? JSON.stringify(item.metadata) : null,
          now
        )
        .run();
    }
  }

  const finalRows = await db
    .prepare(
      `SELECT id, user_id, badge_code, title, description, metadata_json, awarded_at
       FROM user_badges
       WHERE user_id = ?1
       ORDER BY awarded_at ASC`
    )
    .bind(userId)
    .all<UserBadgeRow>();

  return finalRows.results.map((row) => ({
    id: row.id,
    userId: row.user_id,
    badgeCode: row.badge_code,
    title: row.title,
    description: row.description,
    awardedAt: row.awarded_at,
    metadata: safeJsonParse<Record<string, unknown> | null>(row.metadata_json, null),
  }));
}

// ============================================================================
// GET /api/analytics/overview — Creator dashboard & assessment metrics
// ============================================================================
analyticsRoutes.get('/overview', requireRole('creator', 'admin'), async (c) => {
  const actor = c.get('actor')!;
  const userId = actor.userId!;

  const [bankCountRow, questionCountRow, quizStatsRow, attemptStatsRow, recentQuizzesRows, recentBanksRows] =
    await Promise.all([
      c.env.DB.prepare('SELECT COUNT(*) AS total FROM question_banks WHERE owner_id = ?1')
        .bind(userId)
        .first<{ total: number }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS total
         FROM questions q
         JOIN question_banks qb ON qb.id = q.bank_id
         WHERE qb.owner_id = ?1 AND q.deleted_at IS NULL`
      )
        .bind(userId)
        .first<{ total: number }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS total_quizzes,
                SUM(CASE WHEN status IN ('published', 'active') THEN 1 ELSE 0 END) AS active_quizzes
         FROM quizzes
         WHERE creator_id = ?1`
      )
        .bind(userId)
        .first<{ total_quizzes: number; active_quizzes: number | null }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS total_attempts,
                SUM(CASE WHEN a.status IN ('submitted', 'timed_out', 'regraded') THEN 1 ELSE 0 END) AS completed_attempts,
                AVG(CASE WHEN a.status IN ('submitted', 'timed_out', 'regraded') AND a.max_score > 0
                         THEN (a.score * 100.0 / a.max_score) ELSE NULL END) AS avg_score_pct
         FROM attempts a
         JOIN quizzes q ON q.id = a.quiz_id
         WHERE q.creator_id = ?1`
      )
        .bind(userId)
        .first<{
          total_attempts: number;
          completed_attempts: number | null;
          avg_score_pct: number | null;
        }>(),
      c.env.DB.prepare(
        `SELECT q.id, q.title, q.mode, q.join_code, q.status, q.duration_sec,
                q.published_at, q.created_at, q.updated_at,
                COUNT(a.id) AS attempt_count,
                SUM(CASE WHEN a.status IN ('submitted', 'timed_out', 'regraded') THEN 1 ELSE 0 END) AS completed_count,
                AVG(CASE WHEN a.status IN ('submitted', 'timed_out', 'regraded') AND a.max_score > 0
                         THEN (a.score * 100.0 / a.max_score) ELSE NULL END) AS avg_score_pct
         FROM quizzes q
         LEFT JOIN attempts a ON a.quiz_id = q.id
         WHERE q.creator_id = ?1
         GROUP BY q.id
         ORDER BY q.updated_at DESC
         LIMIT 12`
      )
        .bind(userId)
        .all<{
          id: string;
          title: string;
          mode: QuizMode;
          join_code: string;
          status: QuizStatus;
          duration_sec: number | null;
          published_at: string | null;
          created_at: string;
          updated_at: string;
          attempt_count: number;
          completed_count: number | null;
          avg_score_pct: number | null;
        }>(),
      c.env.DB.prepare(
        `SELECT qb.id, qb.title, qb.subject, qb.is_public, qb.created_at, qb.updated_at,
                COUNT(CASE WHEN q.deleted_at IS NULL THEN q.id END) AS question_count
         FROM question_banks qb
         LEFT JOIN questions q ON q.bank_id = qb.id
         WHERE qb.owner_id = ?1
         GROUP BY qb.id
         ORDER BY qb.updated_at DESC
         LIMIT 8`
      )
        .bind(userId)
        .all<{
          id: string;
          title: string;
          subject: string | null;
          is_public: number;
          created_at: string;
          updated_at: string;
          question_count: number;
        }>(),
    ]);

  return c.json({
    metrics: {
      totalBanks: bankCountRow?.total ?? 0,
      totalQuestions: questionCountRow?.total ?? 0,
      totalQuizzes: quizStatsRow?.total_quizzes ?? 0,
      activeQuizzes: quizStatsRow?.active_quizzes ?? 0,
      totalAttemptsReceived: attemptStatsRow?.total_attempts ?? 0,
      completedAttemptsReceived: attemptStatsRow?.completed_attempts ?? 0,
      averageScorePct:
        attemptStatsRow?.avg_score_pct !== null && attemptStatsRow?.avg_score_pct !== undefined
          ? round2(attemptStatsRow.avg_score_pct)
          : 0,
    },
    recentQuizzes: recentQuizzesRows.results.map((q) => ({
      id: q.id,
      title: q.title,
      mode: q.mode,
      joinCode: q.join_code,
      status: q.status,
      durationSec: q.duration_sec,
      publishedAt: q.published_at,
      createdAt: q.created_at,
      updatedAt: q.updated_at,
      attemptCount: q.attempt_count,
      completedCount: q.completed_count ?? 0,
      averageScorePct: q.avg_score_pct !== null ? round2(q.avg_score_pct) : null,
    })),
    recentBanks: recentBanksRows.results.map((b) => ({
      id: b.id,
      title: b.title,
      subject: b.subject,
      isPublic: b.is_public === 1,
      questionCount: b.question_count,
      createdAt: b.created_at,
      updatedAt: b.updated_at,
    })),
  });
});

// ============================================================================
// GET /api/analytics/me — Student history, topics, trends, bests, user_badges
// ============================================================================
analyticsRoutes.get('/me', async (c) => {
  const actor = c.get('actor')!;
  const userId = actor.userId!;

  const badges = await evaluateAndAwardBadges(c.env.DB, userId);
  const badgeMap = new Map(badges.map((b) => [b.badgeCode, b]));

  const attemptsRes = await c.env.DB.prepare(
    `SELECT a.id, a.quiz_id, a.started_at, a.server_deadline_at, a.submitted_at,
            a.status, a.score, a.max_score, a.correct_count, a.incorrect_count,
            a.unanswered_count, a.assigned_questions_json,
            q.title AS quiz_title, q.mode AS quiz_mode, q.join_code
     FROM attempts a
     JOIN quizzes q ON q.id = a.quiz_id
     WHERE a.user_id = ?1
     ORDER BY COALESCE(a.submitted_at, a.started_at) DESC`
  )
    .bind(userId)
    .all<
      AttemptRow & {
        quiz_title: string;
        quiz_mode: QuizMode;
        join_code: string;
      }
    >();

  const attempts = attemptsRes.results;
  const completedAttempts = attempts.filter((a) => COMPLETED_STATUSES.has(a.status));

  const history = attempts.map((a) => {
    const pct =
      a.max_score !== null && a.max_score > 0 && a.score !== null
        ? round2((a.score / a.max_score) * 100)
        : null;
    return {
      attemptId: a.id,
      quizId: a.quiz_id,
      quizTitle: a.quiz_title,
      mode: a.quiz_mode,
      joinCode: a.join_code,
      status: a.status,
      score: a.score,
      maxScore: a.max_score,
      percentage: pct,
      correctCount: a.correct_count,
      incorrectCount: a.incorrect_count,
      unansweredCount: a.unanswered_count,
      durationMs: computeDurationMs(a.started_at, a.submitted_at),
      startedAt: a.started_at,
      submittedAt: a.submitted_at,
    };
  });

  // Personal bests & chronological trends
  const completedChrono = [...completedAttempts].reverse();
  const trends: Array<{
    attemptId: string;
    quizId: string;
    quizTitle: string;
    date: string;
    score: number;
    maxScore: number;
    percentage: number;
    accuracyRate: number;
  }> = [];

  let highestScorePct = 0;
  let highestScoreQuiz: {
    attemptId: string;
    quizId: string;
    quizTitle: string;
    score: number;
    maxScore: number;
    percentage: number;
    submittedAt: string | null;
  } | null = null;
  let fastestPerfectAttempt: {
    attemptId: string;
    quizId: string;
    quizTitle: string;
    durationMs: number;
    percentage: number;
    submittedAt: string | null;
  } | null = null;

  const bestByQuizMap = new Map<
    string,
    {
      quizId: string;
      quizTitle: string;
      bestScore: number;
      maxScore: number;
      bestPercentage: number;
      attemptsCount: number;
      lastAttemptAt: string;
    }
  >();

  let totalCorrect = 0;
  let totalIncorrect = 0;
  let totalUnanswered = 0;
  let sumPct = 0;
  let pctCount = 0;

  for (const att of completedChrono) {
    const score = att.score ?? 0;
    const maxScore = att.max_score ?? 0;
    const pct = maxScore > 0 ? round2((score / maxScore) * 100) : 0;
    const totalQuestionsInAttempt =
      att.correct_count + att.incorrect_count + att.unanswered_count;
    const attemptAccRate =
      totalQuestionsInAttempt > 0
        ? round4(att.correct_count / totalQuestionsInAttempt)
        : 0;

    totalCorrect += att.correct_count;
    totalIncorrect += att.incorrect_count;
    totalUnanswered += att.unanswered_count;
    if (maxScore > 0) {
      sumPct += pct;
      pctCount += 1;
    }

    trends.push({
      attemptId: att.id,
      quizId: att.quiz_id,
      quizTitle: att.quiz_title,
      date: att.submitted_at ?? att.started_at,
      score,
      maxScore,
      percentage: pct,
      accuracyRate: attemptAccRate,
    });

    if (
      highestScoreQuiz === null ||
      pct > highestScorePct ||
      (pct === highestScorePct && score > highestScoreQuiz.score)
    ) {
      highestScorePct = pct;
      highestScoreQuiz = {
        attemptId: att.id,
        quizId: att.quiz_id,
        quizTitle: att.quiz_title,
        score,
        maxScore,
        percentage: pct,
        submittedAt: att.submitted_at,
      };
    }

    const durationMs = computeDurationMs(att.started_at, att.submitted_at);
    if (durationMs !== null && pct >= 80) {
      if (
        fastestPerfectAttempt === null ||
        pct > fastestPerfectAttempt.percentage ||
        (pct === fastestPerfectAttempt.percentage &&
          durationMs < fastestPerfectAttempt.durationMs)
      ) {
        fastestPerfectAttempt = {
          attemptId: att.id,
          quizId: att.quiz_id,
          quizTitle: att.quiz_title,
          durationMs,
          percentage: pct,
          submittedAt: att.submitted_at,
        };
      }
    }

    const existingQuizBest = bestByQuizMap.get(att.quiz_id);
    const attemptDate = att.submitted_at ?? att.started_at;
    if (!existingQuizBest) {
      bestByQuizMap.set(att.quiz_id, {
        quizId: att.quiz_id,
        quizTitle: att.quiz_title,
        bestScore: score,
        maxScore,
        bestPercentage: pct,
        attemptsCount: 1,
        lastAttemptAt: attemptDate,
      });
    } else {
      existingQuizBest.attemptsCount += 1;
      existingQuizBest.lastAttemptAt = attemptDate;
      if (pct > existingQuizBest.bestPercentage || score > existingQuizBest.bestScore) {
        existingQuizBest.bestScore = score;
        existingQuizBest.maxScore = maxScore;
        existingQuizBest.bestPercentage = pct;
      }
    }
  }

  let trendDirection: 'improving' | 'declining' | 'steady' | 'insufficient_data' =
    'insufficient_data';
  if (trends.length >= 2) {
    const mid = Math.floor(trends.length / 2);
    const earlier = trends.slice(0, mid);
    const recent = trends.slice(mid);
    const earlierAvg =
      earlier.reduce((s, item) => s + item.percentage, 0) / earlier.length;
    const recentAvg =
      recent.reduce((s, item) => s + item.percentage, 0) / recent.length;
    const delta = recentAvg - earlierAvg;
    if (delta >= 5) {
      trendDirection = 'improving';
    } else if (delta <= -5) {
      trendDirection = 'declining';
    } else {
      trendDirection = 'steady';
    }
  }

  // Topic performance + longest correct streak across completed attempt answers
  const studentAnswersRes = await c.env.DB.prepare(
    `SELECT aa.is_correct, aa.manual_override, qv.subject, qv.topic
     FROM attempt_answers aa
     JOIN attempts a ON a.id = aa.attempt_id
     LEFT JOIN question_versions qv ON qv.id = aa.question_version_id
     WHERE a.user_id = ?1
       AND a.status IN ('submitted', 'timed_out', 'regraded')
     ORDER BY aa.answered_at ASC, aa.id ASC`
  )
    .bind(userId)
    .all<{
      is_correct: number | null;
      manual_override: number | null;
      subject: string | null;
      topic: string | null;
    }>();

  let currentStreak = 0;
  let longestCorrectStreak = 0;
  const studentTopicMap = new Map<
    string,
    { subject: string | null; topic: string | null; attempted: number; correct: number }
  >();

  for (const row of studentAnswersRes.results) {
    const correct = isAnswerMarkedCorrect(row);
    if (correct) {
      currentStreak += 1;
      if (currentStreak > longestCorrectStreak) {
        longestCorrectStreak = currentStreak;
      }
    } else {
      currentStreak = 0;
    }

    const subj = row.subject ?? 'General';
    const top = row.topic ?? 'Uncategorized';
    const key = `${subj}::${top}`;
    const existing = studentTopicMap.get(key) ?? {
      subject: row.subject,
      topic: row.topic,
      attempted: 0,
      correct: 0,
    };
    existing.attempted += 1;
    if (correct) existing.correct += 1;
    studentTopicMap.set(key, existing);
  }

  const topicPerformance: TopicBreakdownItem[] = Array.from(studentTopicMap.values()).map(
    (item) => ({
      subject: item.subject,
      topic: item.topic,
      attempted: item.attempted,
      correct: item.correct,
      accuracyRate: item.attempted > 0 ? round4(item.correct / item.attempted) : 0,
    })
  );

  const strongestTopics = [...topicPerformance]
    .sort((a, b) => b.accuracyRate - a.accuracyRate || b.attempted - a.attempted)
    .slice(0, 5);
  const weakestTopics = [...topicPerformance]
    .sort((a, b) => a.accuracyRate - b.accuracyRate || b.attempted - a.attempted)
    .slice(0, 5);

  const totalItems = totalCorrect + totalIncorrect + totalUnanswered;
  const averageScorePct = pctCount > 0 ? round2(sumPct / pctCount) : 0;
  const overallAccuracyRate = totalItems > 0 ? round4(totalCorrect / totalItems) : 0;

  return c.json({
    summary: {
      totalAttempts: attempts.length,
      completedAttempts: completedAttempts.length,
      averageScorePct,
      bestScorePct: highestScorePct,
      totalCorrect,
      totalAnswered: totalCorrect + totalIncorrect,
      overallAccuracyRate,
    },
    personalBests: {
      highestScorePct,
      highestScoreQuiz,
      fastestPerfectAttempt,
      longestCorrectStreak,
      bestByQuiz: Array.from(bestByQuizMap.values()).sort(
        (a, b) => b.bestPercentage - a.bestPercentage
      ),
    },
    history,
    topicPerformance,
    strongestTopics,
    weakestTopics,
    trends,
    trendDirection,
    badges,
    badgeCatalog: BADGE_CATALOG.map((def) => {
      const earned = badgeMap.get(def.code) ?? null;
      return {
        ...def,
        earned: earned !== null,
        awardedAt: earned?.awardedAt ?? null,
        metadata: earned?.metadata ?? null,
      };
    }),
  });
});

// ============================================================================
// GET /api/analytics/quizzes/:quizId — Creator quiz analytics (pooled servedCount)
// ============================================================================
analyticsRoutes.get('/quizzes/:quizId', async (c) => {
  const quizId = c.req.param('quizId');
  const loaded = await loadAuthorizedQuiz(c, quizId);
  if (!loaded.ok) return loaded.response;

  const data = await computeQuizAnalytics(c.env.DB, loaded.quiz);
  return c.json(data);
});

// ============================================================================
// GET /api/analytics/quizzes/:quizId/attempts — Paginated participant attempts
// ============================================================================
analyticsRoutes.get('/quizzes/:quizId/attempts', async (c) => {
  const quizId = c.req.param('quizId');
  const loaded = await loadAuthorizedQuiz(c, quizId);
  if (!loaded.ok) return loaded.response;

  const rawPage = Number(c.req.query('page') ?? '1');
  const rawPageSize = Number(c.req.query('pageSize') ?? c.req.query('limit') ?? '20');
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.min(100, Math.floor(rawPageSize))
      : 20;

  const statusFilter = c.req.query('status')?.trim();
  const searchQuery = (c.req.query('q') ?? c.req.query('search') ?? '').trim().toLowerCase();
  const sortField = c.req.query('sort') ?? 'startedAt';
  const sortOrder = c.req.query('order') === 'asc' ? 'ASC' : 'DESC';

  const whereClauses: string[] = ['a.quiz_id = ?1'];
  const params: unknown[] = [quizId];

  if (
    statusFilter &&
    statusFilter !== 'all' &&
    ['in_progress', 'submitted', 'timed_out', 'regraded'].includes(statusFilter)
  ) {
    params.push(statusFilter);
    whereClauses.push(`a.status = ?${params.length}`);
  }

  if (searchQuery.length > 0) {
    params.push(`%${searchQuery}%`);
    const idx = params.length;
    whereClauses.push(
      `(LOWER(a.display_name) LIKE ?${idx} OR LOWER(COALESCE(u.email, '')) LIKE ?${idx} OR LOWER(COALESCE(u.name, '')) LIKE ?${idx})`
    );
  }

  const whereSql = whereClauses.join(' AND ');

  let orderSql = `a.started_at ${sortOrder}`;
  if (sortField === 'submittedAt') {
    orderSql = `COALESCE(a.submitted_at, a.started_at) ${sortOrder}`;
  } else if (sortField === 'score') {
    orderSql = `COALESCE(a.score, -999999) ${sortOrder}, a.started_at DESC`;
  } else if (sortField === 'displayName') {
    orderSql = `LOWER(a.display_name) ${sortOrder}`;
  }

  const countRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total
     FROM attempts a
     LEFT JOIN users u ON u.id = a.user_id
     WHERE ${whereSql}`
  )
    .bind(...params)
    .first<{ total: number }>();

  const total = countRow?.total ?? 0;
  const offset = (page - 1) * pageSize;

  const rowsParams = [...params, pageSize, offset];
  const limitParam = params.length + 1;
  const offsetParam = params.length + 2;

  const rowsRes = await c.env.DB.prepare(
    `SELECT a.id, a.quiz_id, a.user_id, a.guest_id, a.display_name,
            u.email AS participant_email, a.assigned_questions_json,
            a.started_at, a.submitted_at, a.status, a.score, a.max_score,
            a.correct_count, a.incorrect_count, a.unanswered_count, a.regraded_at,
            (SELECT COUNT(*) FROM activity_logs al
             WHERE al.attempt_id = a.id
               AND al.event_type IN ('visibility_hidden', 'fullscreen_exit')) AS activity_warnings
     FROM attempts a
     LEFT JOIN users u ON u.id = a.user_id
     WHERE ${whereSql}
     ORDER BY ${orderSql}
     LIMIT ?${limitParam} OFFSET ?${offsetParam}`
  )
    .bind(...rowsParams)
    .all<
      AttemptRow & {
        participant_email: string | null;
        activity_warnings: number;
      }
    >();

  return c.json({
    quizId,
    attempts: rowsRes.results.map((row) => {
      const assignedIds = extractAssignedIds(row.assigned_questions_json);
      const percentage =
        row.max_score !== null && row.max_score > 0 && row.score !== null
          ? round2((row.score / row.max_score) * 100)
          : null;
      return {
        id: row.id,
        quizId: row.quiz_id,
        userId: row.user_id,
        guestId: row.guest_id,
        displayName: row.display_name,
        participantEmail: row.participant_email,
        actorType: row.user_id ? 'account' : 'guest',
        status: row.status,
        score: row.score,
        maxScore: row.max_score,
        percentage,
        correctCount: row.correct_count,
        incorrectCount: row.incorrect_count,
        unansweredCount: row.unanswered_count,
        assignedCount: assignedIds.length,
        durationMs: computeDurationMs(row.started_at, row.submitted_at),
        activityWarnings: row.activity_warnings ?? 0,
        startedAt: row.started_at,
        submittedAt: row.submitted_at,
        regradedAt: row.regraded_at,
      };
    }),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  });
});

// ============================================================================
// GET /api/analytics/quizzes/:quizId/export?format=csv|json
// ============================================================================
analyticsRoutes.get('/quizzes/:quizId/export', async (c) => {
  const quizId = c.req.param('quizId');
  const format = (c.req.query('format') ?? 'csv').toLowerCase();
  if (format !== 'csv' && format !== 'json') {
    return c.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Export format must be either "csv" or "json".',
        },
      },
      400
    );
  }

  const loaded = await loadAuthorizedQuiz(c, quizId);
  if (!loaded.ok) return loaded.response;

  const quiz = loaded.quiz;
  const slug = sanitizeFilenameSlug(quiz.title);

  if (format === 'json') {
    const analytics = await computeQuizAnalytics(c.env.DB, quiz);
    const attemptsRes = await c.env.DB.prepare(
      `SELECT a.id, a.user_id, a.guest_id, a.display_name, u.email AS participant_email,
              a.assigned_questions_json, a.started_at, a.submitted_at, a.status,
              a.score, a.max_score, a.correct_count, a.incorrect_count, a.unanswered_count,
              a.regraded_at
       FROM attempts a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.quiz_id = ?1
       ORDER BY a.started_at ASC`
    )
      .bind(quizId)
      .all<AttemptRow & { participant_email: string | null }>();

    const attempts = attemptsRes.results.map((row) => ({
      id: row.id,
      userId: row.user_id,
      guestId: row.guest_id,
      displayName: row.display_name,
      participantEmail: row.participant_email,
      actorType: row.user_id ? 'account' : 'guest',
      status: row.status,
      score: row.score,
      maxScore: row.max_score,
      percentage:
        row.max_score !== null && row.max_score > 0 && row.score !== null
          ? round2((row.score / row.max_score) * 100)
          : null,
      correctCount: row.correct_count,
      incorrectCount: row.incorrect_count,
      unansweredCount: row.unanswered_count,
      assignedCount: extractAssignedIds(row.assigned_questions_json).length,
      durationMs: computeDurationMs(row.started_at, row.submitted_at),
      startedAt: row.started_at,
      submittedAt: row.submitted_at,
      regradedAt: row.regraded_at,
    }));

    c.header('Content-Type', 'application/json; charset=utf-8');
    c.header(
      'Content-Disposition',
      `attachment; filename="quizpilot-${slug}-analytics.json"`
    );
    c.header('Cache-Control', 'no-store');
    return c.body(
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          ...analytics,
          attempts,
        },
        null,
        2
      ),
      200
    );
  }

  // Streaming CSV response with OWASP formula-injection neutralization
  const encoder = new TextEncoder();
  const db = c.env.DB;

  const csvStream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        const headerRow = [
          'Attempt ID',
          'Quiz Title',
          'Participant Name',
          'Participant Email',
          'Actor Type',
          'Status',
          'Score',
          'Max Score',
          'Percentage',
          'Correct',
          'Incorrect',
          'Unanswered',
          'Duration (sec)',
          'Started At',
          'Submitted At',
        ]
          .map(sanitizeCsvCell)
          .join(',');

        controller.enqueue(encoder.encode(`${headerRow}\r\n`));

        const batchSize = 100;
        let offset = 0;

        while (true) {
          const batch = await db
            .prepare(
              `SELECT a.id, a.user_id, a.display_name, u.email AS participant_email,
                      a.status, a.score, a.max_score, a.correct_count, a.incorrect_count,
                      a.unanswered_count, a.started_at, a.submitted_at
               FROM attempts a
               LEFT JOIN users u ON u.id = a.user_id
               WHERE a.quiz_id = ?1
               ORDER BY a.started_at ASC, a.id ASC
               LIMIT ?2 OFFSET ?3`
            )
            .bind(quizId, batchSize, offset)
            .all<
              Pick<
                AttemptRow,
                | 'id'
                | 'user_id'
                | 'display_name'
                | 'status'
                | 'score'
                | 'max_score'
                | 'correct_count'
                | 'incorrect_count'
                | 'unanswered_count'
                | 'started_at'
                | 'submitted_at'
              > & { participant_email: string | null }
            >();

          const rows = batch.results;
          if (rows.length === 0) break;

          const lines = rows.map((row) => {
            const pct =
              row.max_score !== null && row.max_score > 0 && row.score !== null
                ? round2((row.score / row.max_score) * 100)
                : '';
            const durationMs = computeDurationMs(row.started_at, row.submitted_at);
            const durationSec =
              durationMs !== null ? round2(durationMs / 1000) : '';

            return [
              row.id,
              quiz.title,
              row.display_name,
              row.participant_email ?? '',
              row.user_id ? 'account' : 'guest',
              row.status,
              row.score ?? '',
              row.max_score ?? '',
              pct,
              row.correct_count,
              row.incorrect_count,
              row.unanswered_count,
              durationSec,
              row.started_at,
              row.submitted_at ?? '',
            ]
              .map(sanitizeCsvCell)
              .join(',');
          });

          controller.enqueue(encoder.encode(`${lines.join('\r\n')}\r\n`));

          if (rows.length < batchSize) break;
          offset += batchSize;
        }

        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });

  c.header('Content-Type', 'text/csv; charset=utf-8');
  c.header(
    'Content-Disposition',
    `attachment; filename="quizpilot-${slug}-attempts.csv"`
  );
  c.header('Cache-Control', 'no-store');
  return c.body(csvStream, 200);
});
