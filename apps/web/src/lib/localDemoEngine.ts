import type {
  AIConfigSummary,
  Attempt,
  AttemptAnswer,
  BadgeCode,
  LiveRoomStatus,
  PublicQuizQuestion,
  Question,
  QuestionBank,
  QuestionGroup,
  QuestionVersion,
  Quiz,
  QuizConfig,
  QuizQuestionSnapshot,
  QuizRosterEntry,
  SessionActor,
  SubmittedAnswerValue,
  User,
  UserBadge,
} from '@quizpilot/shared';
import { gradeAttempt } from '@quizpilot/shared/grading';
import { applyOptionOrder, buildOptionOrders, sampleQuizQuestions } from '@quizpilot/shared/pools';
import { computeQuestionContentHashSync, scanQuestionDuplicates } from '@quizpilot/shared/duplicates';

const STORAGE_KEY = 'quizpilot_demo_state_v1';
const RUNTIME_API_OVERRIDE_KEY = 'quizpilot_runtime_api_base';

let detectedStaticDemo = false;

export function getConfiguredApiBase(): string {
  const envBase = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
  if (envBase) return envBase;
  if (typeof window !== 'undefined') {
    const runtime = window.localStorage.getItem(RUNTIME_API_OVERRIDE_KEY)?.trim().replace(/\/+$/, '');
    if (runtime) return runtime;
  }
  return '';
}

export function setRuntimeApiBase(url: string | null): void {
  if (typeof window === 'undefined') return;
  if (!url?.trim()) {
    window.localStorage.removeItem(RUNTIME_API_OVERRIDE_KEY);
  } else {
    window.localStorage.setItem(RUNTIME_API_OVERRIDE_KEY, url.trim().replace(/\/+$/, ''));
  }
  detectedStaticDemo = false;
}

export function isStaticDemoMode(): boolean {
  if (getConfiguredApiBase()) return false;
  if (import.meta.env.VITE_DEMO_MODE === 'true') return true;
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io')) {
    return true;
  }
  return detectedStaticDemo;
}

export function markStaticDemoDetected(): void {
  detectedStaticDemo = true;
}

export function resetDemoState(): void {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(STORAGE_KEY);
  }
}

interface StoredAttemptRecord {
  attempt: Attempt;
  answers: AttemptAnswer[];
}

interface DemoState {
  actor: SessionActor | null;
  user: User | null;
  banks: QuestionBank[];
  groups: QuestionGroup[];
  questions: Question[];
  versions: QuestionVersion[];
  quizzes: Array<Quiz & { resultsReleasedAt?: string | null }>;
  quizDraftItems: Record<string, Array<{ questionId: string; poolGroup?: string | null; marksOverride?: number | null; negativeMarksOverride?: number | null }>>;
  quizSnapshots: Record<string, QuizQuestionSnapshot[]>;
  quizRosters: Record<string, QuizRosterEntry[]>;
  attempts: StoredAttemptRecord[];
  badges: UserBadge[];
  liveRooms: Record<string, { status: LiveRoomStatus; questionDurationSec: number; initialized: boolean }>;
  assets: Record<string, { contentType: string; dataUrl: string }>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function id(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 12)}`;
}

const DEFAULT_CONFIG: QuizConfig = {
  shuffleQuestions: false,
  shuffleOptions: false,
  allowNavigation: true,
  allowMarkForReview: true,
  showCalculator: true,
  requireFullscreen: false,
  negativeMarkingFloorZero: true,
  partialCreditEnabled: true,
  lateJoinAllowed: true,
  profanityFilterEnabled: true,
  pools: [],
};

function createInitialSeed(): DemoState {
  const ts = nowIso();
  const creatorUser: User = {
    id: 'usr_demo_creator',
    email: 'host@quizpilot.demo',
    name: 'Captain Nova',
    avatarUrl: null,
    role: 'creator',
    createdAt: ts,
    updatedAt: ts,
  };

  const creatorActor: SessionActor = {
    userId: creatorUser.id,
    guestId: null,
    email: creatorUser.email,
    name: creatorUser.name,
    role: 'creator',
    isGuest: false,
    scopedQuizId: null,
  };

  const bank1: QuestionBank = {
    id: 'bank_cosmic',
    ownerId: creatorUser.id,
    title: 'Cosmic Physics & Calculus',
    description: 'High-energy STEM problems with KaTeX expressions and instant feedback.',
    subject: 'Physics & Math',
    isPublic: true,
    createdAt: ts,
    updatedAt: ts,
  };

  const bank2: QuestionBank = {
    id: 'bank_cs',
    ownerId: creatorUser.id,
    title: 'Web & Algorithms Arena',
    description: 'Interactive CS fundamentals covering complexity, HTTP, and edge systems.',
    subject: 'Computer Science',
    isPublic: true,
    createdAt: ts,
    updatedAt: ts,
  };

  const rawQuestions: Array<{
    qId: string;
    vId: string;
    bankId: string;
    type: QuestionVersion['type'];
    stemMd: string;
    options: QuestionVersion['options'];
    answerKey: QuestionVersion['answerKey'];
    shortAnswerRules?: QuestionVersion['shortAnswerRules'];
    explanationMd: string;
    difficulty: QuestionVersion['difficulty'];
    subject: string;
    topic: string;
    marks: number;
    negativeMarks: number;
  }> = [
    {
      qId: 'q_calc_sin',
      vId: 'qv_calc_sin',
      bankId: bank1.id,
      type: 'single_mcq',
      stemMd: 'Evaluate the definite integral: $$\\int_{0}^{\\pi} \\sin(x)\\,dx$$',
      options: [
        { id: 'a', textMd: '$0$' },
        { id: 'b', textMd: '$1$' },
        { id: 'c', textMd: '$2$' },
        { id: 'd', textMd: '$\\pi$' },
      ],
      answerKey: { type: 'single_mcq', correctOptionId: 'c' },
      explanationMd: 'The antiderivative is $-\\cos(x)$, so $-\\cos(\\pi) - (-\\cos(0)) = 1 + 1 = 2$.',
      difficulty: 'easy',
      subject: 'Calculus',
      topic: 'Integration',
      marks: 100,
      negativeMarks: 0,
    },
    {
      qId: 'q_phys_escape',
      vId: 'qv_phys_escape',
      bankId: bank1.id,
      type: 'single_mcq',
      stemMd: 'Which formula gives the escape velocity $v_e$ from a planet of mass $M$ and radius $R$?',
      options: [
        { id: 'a', textMd: '$\\sqrt{\\frac{2GM}{R}}$' },
        { id: 'b', textMd: '$\\sqrt{\\frac{GM}{R}}$' },
        { id: 'c', textMd: '$\\frac{2GM}{R^2}$' },
        { id: 'd', textMd: '$\\sqrt{2gR^2}$' },
      ],
      answerKey: { type: 'single_mcq', correctOptionId: 'a' },
      explanationMd: 'Setting kinetic energy $\\frac{1}{2}mv_e^2$ equal to $\\frac{GMm}{R}$ yields $v_e = \\sqrt{2GM/R}$.',
      difficulty: 'medium',
      subject: 'Physics',
      topic: 'Gravitation',
      marks: 100,
      negativeMarks: 0,
    },
    {
      qId: 'q_calc_multi',
      vId: 'qv_calc_multi',
      bankId: bank1.id,
      type: 'multi_mcq',
      stemMd: 'Select **all** functions whose derivative equals themselves or a constant multiple of themselves:',
      options: [
        { id: 'a', textMd: '$f(x) = e^x$' },
        { id: 'b', textMd: '$f(x) = 3e^{2x}$' },
        { id: 'c', textMd: '$f(x) = x^2$' },
        { id: 'd', textMd: '$f(x) = \\sin(x)$' },
      ],
      answerKey: {
        type: 'multi_mcq',
        correctOptionIds: ['a', 'b'],
        partialCreditMode: 'proportional_no_penalty',
      },
      explanationMd: 'Exponential functions $ce^{kx}$ satisfy $f\'(x) = k f(x)$.',
      difficulty: 'medium',
      subject: 'Calculus',
      topic: 'Derivatives',
      marks: 100,
      negativeMarks: 0,
    },
    {
      qId: 'q_phys_tf',
      vId: 'qv_phys_tf',
      bankId: bank1.id,
      type: 'true_false',
      stemMd: 'In special relativity, light travels at speed $c$ in vacuum regardless of the inertial observer’s motion.',
      options: [
        { id: 'true', textMd: 'True' },
        { id: 'false', textMd: 'False' },
      ],
      answerKey: { type: 'true_false', correctBoolean: true },
      explanationMd: 'The constancy of $c$ in all inertial frames is Einstein’s second postulate.',
      difficulty: 'easy',
      subject: 'Physics',
      topic: 'Relativity',
      marks: 100,
      negativeMarks: 0,
    },
    {
      qId: 'q_cs_bigo',
      vId: 'qv_cs_bigo',
      bankId: bank2.id,
      type: 'single_mcq',
      stemMd: 'What is the worst-case time complexity of **binary search** on a sorted array of $n$ elements?',
      options: [
        { id: 'a', textMd: '$O(1)$' },
        { id: 'b', textMd: '$O(\\log n)$' },
        { id: 'c', textMd: '$O(n)$' },
        { id: 'd', textMd: '$O(n \\log n)$' },
      ],
      answerKey: { type: 'single_mcq', correctOptionId: 'b' },
      explanationMd: 'Each comparison halves the remaining search interval, giving $\\lceil \\log_2 n \\rceil$ steps.',
      difficulty: 'easy',
      subject: 'Computer Science',
      topic: 'Algorithms',
      marks: 100,
      negativeMarks: 0,
    },
    {
      qId: 'q_cs_ws',
      vId: 'qv_cs_ws',
      bankId: bank2.id,
      type: 'single_mcq',
      stemMd: 'Which HTTP status code confirms a successful WebSocket protocol upgrade handshake?',
      options: [
        { id: 'a', textMd: '`101 Switching Protocols`' },
        { id: 'b', textMd: '`200 OK`' },
        { id: 'c', textMd: '`307 Temporary Redirect`' },
        { id: 'd', textMd: '`426 Upgrade Required`' },
      ],
      answerKey: { type: 'single_mcq', correctOptionId: 'a' },
      explanationMd: 'Servers respond with `101 Switching Protocols` when upgrading HTTP/1.1 to WebSockets.',
      difficulty: 'medium',
      subject: 'Computer Science',
      topic: 'Networking',
      marks: 100,
      negativeMarks: 0,
    },
    {
      qId: 'q_cs_numeric',
      vId: 'qv_cs_numeric',
      bankId: bank2.id,
      type: 'numeric',
      stemMd: 'How many distinct values can an unsigned **8-bit** byte represent ($2^8$)?',
      options: [],
      answerKey: { type: 'numeric', targetValue: 256, tolerance: 0 },
      explanationMd: '$2^8 = 256$ distinct values (from $0$ to $255$).',
      difficulty: 'easy',
      subject: 'Computer Science',
      topic: 'Systems',
      marks: 100,
      negativeMarks: 0,
    },
  ];

  const questions: Question[] = [];
  const versions: QuestionVersion[] = [];

  for (const raw of rawQuestions) {
    const hash = computeQuestionContentHashSync({
      type: raw.type,
      stemMd: raw.stemMd,
      options: raw.options,
    });
    const ver: QuestionVersion = {
      id: raw.vId,
      questionId: raw.qId,
      versionNum: 1,
      type: raw.type,
      stemMd: raw.stemMd,
      options: raw.options,
      answerKey: raw.answerKey,
      shortAnswerRules: raw.shortAnswerRules ?? null,
      explanationMd: raw.explanationMd,
      difficulty: raw.difficulty,
      subject: raw.subject,
      topic: raw.topic,
      tags: ['demo', raw.topic.toLowerCase()],
      marks: raw.marks,
      negativeMarks: raw.negativeMarks,
      sourceFileId: null,
      sourcePage: null,
      cropAssetKey: null,
      extractionMode: 'manual',
      reviewStatus: 'approved',
      confidence: 1,
      warnings: [],
      contentHash: hash,
      createdBy: creatorUser.id,
      createdAt: ts,
    };
    versions.push(ver);
    questions.push({
      id: raw.qId,
      bankId: raw.bankId,
      groupId: null,
      currentVersionId: ver.id,
      deletedAt: null,
      createdAt: ts,
      updatedAt: ts,
    });
  }

  const makeSnapshots = (quizId: string, qIds: string[]): QuizQuestionSnapshot[] =>
    qIds.map((qid, idx) => {
      const q = questions.find((item) => item.id === qid)!;
      const ver = versions.find((v) => v.id === q.currentVersionId)!;
      return {
        id: `qq_${quizId}_${idx}`,
        quizId,
        questionVersionId: ver.id,
        orderIndex: idx,
        poolGroup: null,
        marksOverride: null,
        negativeMarksOverride: null,
        snapshot: ver,
      };
    });

  const liveQuiz: Quiz = {
    id: 'qz_demo_live',
    creatorId: creatorUser.id,
    title: 'Cosmic Arcade Showdown',
    description: 'Fast-paced Wayground-style live game with math, physics & CS lightning rounds.',
    mode: 'live',
    joinCode: 'SPACE24',
    accessMode: 'open_guest',
    hasPasscode: false,
    config: { ...DEFAULT_CONFIG, shuffleOptions: false },
    startsAt: null,
    endsAt: null,
    durationSec: 25,
    resultsReleaseMode: 'immediate',
    status: 'published',
    publishedAt: ts,
    createdAt: ts,
    updatedAt: ts,
  };

  const practiceQuiz: Quiz = {
    id: 'qz_demo_practice',
    creatorId: creatorUser.id,
    title: 'Calculus & Relativity Practice Arena',
    description: 'Self-paced practice mode with instant explanations, streaks, and KaTeX equations.',
    mode: 'practice',
    joinCode: 'CALC101',
    accessMode: 'open_guest',
    hasPasscode: false,
    config: { ...DEFAULT_CONFIG },
    startsAt: null,
    endsAt: null,
    durationSec: 600,
    resultsReleaseMode: 'immediate',
    status: 'published',
    publishedAt: ts,
    createdAt: ts,
    updatedAt: ts,
  };

  const scheduledQuiz: Quiz = {
    id: 'qz_demo_exam',
    creatorId: creatorUser.id,
    title: 'CS Systems Timed Assessment',
    description: 'Timed exam simulation with deterministic grading and topic breakdown.',
    mode: 'scheduled',
    joinCode: 'EXAM99',
    accessMode: 'open_guest',
    hasPasscode: false,
    config: { ...DEFAULT_CONFIG },
    startsAt: null,
    endsAt: null,
    durationSec: 900,
    resultsReleaseMode: 'immediate',
    status: 'published',
    publishedAt: ts,
    createdAt: ts,
    updatedAt: ts,
  };

  const snapLive = makeSnapshots(liveQuiz.id, ['q_calc_sin', 'q_phys_escape', 'q_cs_bigo', 'q_phys_tf']);
  const snapPractice = makeSnapshots(practiceQuiz.id, ['q_calc_sin', 'q_phys_escape', 'q_calc_multi', 'q_phys_tf']);
  const snapExam = makeSnapshots(scheduledQuiz.id, ['q_cs_bigo', 'q_cs_ws', 'q_cs_numeric']);

  const sampleAttempt1: StoredAttemptRecord = {
    attempt: {
      id: 'att_demo_1',
      quizId: practiceQuiz.id,
      userId: creatorUser.id,
      guestId: null,
      displayName: 'Captain Nova',
      assignedQuestionIds: snapPractice.map((s) => s.questionVersionId),
      optionOrders: {},
      startedAt: new Date(Date.now() - 480_000).toISOString(),
      serverDeadlineAt: null,
      submittedAt: new Date(Date.now() - 360_000).toISOString(),
      status: 'submitted',
      score: 400,
      maxScore: 400,
      correctCount: 4,
      incorrectCount: 0,
      unansweredCount: 0,
      regradedAt: null,
    },
    answers: snapPractice.map((s, i) => ({
      id: `aa_demo_${i}`,
      attemptId: 'att_demo_1',
      questionVersionId: s.questionVersionId,
      answer: null,
      isCorrect: true,
      awardedMarks: 100,
      manualOverride: null,
      answeredAt: ts,
    })),
  };

  const sampleAttempt2: StoredAttemptRecord = {
    attempt: {
      id: 'att_demo_2',
      quizId: practiceQuiz.id,
      userId: null,
      guestId: 'gst_ada',
      displayName: 'Ada Lovelace',
      assignedQuestionIds: snapPractice.map((s) => s.questionVersionId),
      optionOrders: {},
      startedAt: new Date(Date.now() - 300_000).toISOString(),
      serverDeadlineAt: null,
      submittedAt: new Date(Date.now() - 210_000).toISOString(),
      status: 'submitted',
      score: 300,
      maxScore: 400,
      correctCount: 3,
      incorrectCount: 1,
      unansweredCount: 0,
      regradedAt: null,
    },
    answers: snapPractice.map((s, i) => ({
      id: `aa_demo_ada_${i}`,
      attemptId: 'att_demo_2',
      questionVersionId: s.questionVersionId,
      answer: null,
      isCorrect: i !== 1,
      awardedMarks: i !== 1 ? 100 : 0,
      manualOverride: null,
      answeredAt: ts,
    })),
  };

  return {
    actor: creatorActor,
    user: creatorUser,
    banks: [bank1, bank2],
    groups: [],
    questions,
    versions,
    quizzes: [liveQuiz, practiceQuiz, scheduledQuiz],
    quizDraftItems: {
      [liveQuiz.id]: ['q_calc_sin', 'q_phys_escape', 'q_cs_bigo', 'q_phys_tf'].map((qid) => ({ questionId: qid })),
      [practiceQuiz.id]: ['q_calc_sin', 'q_phys_escape', 'q_calc_multi', 'q_phys_tf'].map((qid) => ({ questionId: qid })),
      [scheduledQuiz.id]: ['q_cs_bigo', 'q_cs_ws', 'q_cs_numeric'].map((qid) => ({ questionId: qid })),
    },
    quizSnapshots: {
      [liveQuiz.id]: snapLive,
      [practiceQuiz.id]: snapPractice,
      [scheduledQuiz.id]: snapExam,
    },
    quizRosters: {},
    attempts: [sampleAttempt1, sampleAttempt2],
    badges: [
      {
        id: 'bdg_demo_1',
        userId: creatorUser.id,
        badgeCode: 'first_quiz_completed',
        title: 'First Launch',
        description: 'Completed your first QuizPilot assessment.',
        awardedAt: ts,
        metadata: null,
      },
      {
        id: 'bdg_demo_2',
        userId: creatorUser.id,
        badgeCode: 'perfect_score',
        title: 'Ace Marksman',
        description: 'Achieved a 100% score on a published assessment.',
        awardedAt: ts,
        metadata: null,
      },
    ],
    liveRooms: {
      [liveQuiz.joinCode]: {
        status: 'lobby',
        questionDurationSec: 25,
        initialized: true,
      },
    },
    assets: {},
  };
}

function loadState(): DemoState {
  if (typeof window === 'undefined') return createInitialSeed();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = createInitialSeed();
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
      return seed;
    }
    return JSON.parse(raw) as DemoState;
  } catch {
    const seed = createInitialSeed();
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
    return seed;
  }
}

function saveState(state: DemoState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in demo mode
  }
}

function hydrateQuestion(state: DemoState, q: Question): Question {
  const ver = state.versions.find((v) => v.id === q.currentVersionId) ?? null;
  const grp = q.groupId ? state.groups.find((g) => g.id === q.groupId) ?? null : null;
  return { ...q, currentVersion: ver, group: grp };
}

function toPublicQuestion(
  snap: QuizQuestionSnapshot,
  optionOrder?: string[]
): PublicQuizQuestion {
  const orderedOptions = optionOrder
    ? applyOptionOrder(snap.snapshot.options, optionOrder)
    : snap.snapshot.options;
  return {
    questionVersionId: snap.questionVersionId,
    orderIndex: snap.orderIndex,
    type: snap.snapshot.type,
    stemMd: snap.snapshot.stemMd,
    stimulusMd: null,
    mediaAssetKey: null,
    cropAssetKey: snap.snapshot.cropAssetKey,
    options: orderedOptions,
    marks: snap.marksOverride ?? snap.snapshot.marks,
    negativeMarks: snap.negativeMarksOverride ?? snap.snapshot.negativeMarks,
  };
}

function awardBadgeIfMissing(
  state: DemoState,
  userId: string,
  badgeCode: BadgeCode,
  title: string,
  description: string
): UserBadge | null {
  if (state.badges.some((b) => b.userId === userId && b.badgeCode === badgeCode)) {
    return null;
  }
  const badge: UserBadge = {
    id: id('bdg'),
    userId,
    badgeCode,
    title,
    description,
    awardedAt: nowIso(),
    metadata: null,
  };
  state.badges.push(badge);
  return badge;
}

export class DemoApiHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export function getDemoQuizSnapshotsByCode(code: string): {
  quiz: Quiz | null;
  snapshots: QuizQuestionSnapshot[];
  actor: SessionActor | null;
} {
  const state = loadState();
  const normalized = code.trim().toUpperCase();
  const quiz = state.quizzes.find((q) => q.joinCode === normalized) ?? null;
  return {
    quiz,
    snapshots: quiz ? state.quizSnapshots[quiz.id] ?? [] : [],
    actor: state.actor,
  };
}

export function recordDemoLiveAttempts(
  quizId: string,
  entries: Array<{
    participantId: string;
    displayName: string;
    score: number;
    maxScore: number;
    correctCount: number;
    incorrectCount: number;
    unansweredCount: number;
  }>
): string | null {
  const state = loadState();
  const snapshots = state.quizSnapshots[quizId] ?? [];
  const ts = nowIso();
  let firstId: string | null = null;
  for (const entry of entries) {
    const attemptId = id('att_live');
    if (!firstId) firstId = attemptId;
    const isSelf = state.actor && (entry.participantId === state.actor.userId || entry.participantId === state.actor.guestId);
    state.attempts.unshift({
      attempt: {
        id: attemptId,
        quizId,
        userId: isSelf && state.actor?.userId ? state.actor.userId : null,
        guestId: isSelf && state.actor?.guestId ? state.actor.guestId : entry.participantId,
        displayName: entry.displayName,
        assignedQuestionIds: snapshots.map((s) => s.questionVersionId),
        optionOrders: {},
        startedAt: ts,
        serverDeadlineAt: null,
        submittedAt: ts,
        status: 'submitted',
        score: entry.score,
        maxScore: entry.maxScore,
        correctCount: entry.correctCount,
        incorrectCount: entry.incorrectCount,
        unansweredCount: entry.unansweredCount,
        regradedAt: null,
      },
      answers: [],
    });
  }
  saveState(state);
  return firstId;
}

export async function handleDemoApiRequest<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const url = new URL(path, 'https://demo.quizpilot.local');
  const pathname = url.pathname;
  const method = (init.method ?? 'GET').toUpperCase();
  const body =
    typeof init.body === 'string' && init.body.trim().length > 0
      ? (JSON.parse(init.body) as Record<string, unknown>)
      : ({} as Record<string, unknown>);

  const state = loadState();
  const providers = {
    github: false,
    google: false,
    localDev: true,
    magicLink: true,
  };

  // ---------------- AUTH ----------------
  if (pathname === '/api/auth/me' && method === 'GET') {
    return {
      actor: state.actor,
      user: state.user,
      providers,
    } as T;
  }

  if (pathname === '/api/auth/local-dev' && method === 'POST') {
    const email = String(body.email ?? 'host@quizpilot.demo').trim();
    const role = (body.role as User['role']) || 'creator';
    const name = String(body.name ?? 'Captain Nova').trim() || 'Captain Nova';
    const ts = nowIso();
    const user: User = {
      id: role === 'creator' ? 'usr_demo_creator' : id('usr'),
      email,
      name,
      avatarUrl: null,
      role,
      createdAt: ts,
      updatedAt: ts,
    };
    const actor: SessionActor = {
      userId: user.id,
      guestId: null,
      email: user.email,
      name: user.name,
      role: user.role,
      isGuest: false,
      scopedQuizId: null,
    };
    state.user = user;
    state.actor = actor;
    saveState(state);
    return { user, actor } as T;
  }

  if (pathname === '/api/auth/magic-link/request' && method === 'POST') {
    const token = `demo_magic_${Date.now()}`;
    return {
      ok: true,
      delivered: false,
      mode: 'local_preview',
      previewToken: token,
      previewUrl: `#/auth/verify?token=${token}`,
    } as T;
  }

  if (pathname === '/api/auth/magic-link/verify' && method === 'POST') {
    const ts = nowIso();
    const user = state.user ?? {
      id: 'usr_demo_creator',
      email: 'host@quizpilot.demo',
      name: 'Captain Nova',
      avatarUrl: null,
      role: 'creator' as const,
      createdAt: ts,
      updatedAt: ts,
    };
    const actor: SessionActor = {
      userId: user.id,
      guestId: null,
      email: user.email,
      name: user.name,
      role: user.role,
      isGuest: false,
      scopedQuizId: null,
    };
    state.user = user;
    state.actor = actor;
    saveState(state);
    return { user, actor, redirectTo: '/' } as T;
  }

  if (pathname === '/api/auth/guest-join' && method === 'POST') {
    const joinCode = String(body.joinCode ?? '').trim().toUpperCase();
    const displayName = String(body.displayName ?? 'Player').trim() || 'Player';
    const quiz = state.quizzes.find((q) => q.joinCode === joinCode && q.status !== 'draft');
    if (!quiz) {
      throw new DemoApiHttpError(
        404,
        'QUIZ_NOT_FOUND',
        `No active quiz found for code "${joinCode}". Try SPACE24, CALC101, or EXAM99.`
      );
    }
    const actor: SessionActor = {
      userId: null,
      guestId: id('gst'),
      email: null,
      name: displayName,
      role: 'participant',
      isGuest: true,
      scopedQuizId: quiz.id,
    };
    state.actor = actor;
    state.user = null;
    saveState(state);
    return {
      actor,
      quiz: {
        id: quiz.id,
        title: quiz.title,
        mode: quiz.mode,
        joinCode: quiz.joinCode,
        accessMode: quiz.accessMode,
        status: quiz.status,
      },
    } as T;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    state.actor = null;
    state.user = null;
    saveState(state);
    return { ok: true } as T;
  }

  // ---------------- BANKS ----------------
  if (pathname === '/api/banks' && method === 'GET') {
    const qFilter = url.searchParams.get('q')?.trim().toLowerCase() ?? '';
    const banks = state.banks
      .filter((b) => !qFilter || b.title.toLowerCase().includes(qFilter))
      .map((b) => ({
        ...b,
        questionCount: state.questions.filter((q) => q.bankId === b.id && !q.deletedAt).length,
      }));
    return { banks } as T;
  }

  if (pathname === '/api/banks' && method === 'POST') {
    const ts = nowIso();
    const bank: QuestionBank = {
      id: id('bank'),
      ownerId: state.actor?.userId ?? 'usr_demo_creator',
      title: String(body.title ?? 'Untitled Bank').trim(),
      description: (body.description as string | null) ?? null,
      subject: (body.subject as string | null) ?? null,
      isPublic: Boolean(body.isPublic ?? false),
      questionCount: 0,
      createdAt: ts,
      updatedAt: ts,
    };
    state.banks.unshift(bank);
    saveState(state);
    return { bank } as T;
  }

  const bankMatch = pathname.match(/^\/api\/banks\/([^/]+)(?:\/(.*))?$/);
  if (bankMatch) {
    const bankId = decodeURIComponent(bankMatch[1]!);
    const sub = bankMatch[2] ?? '';
    const bank = state.banks.find((b) => b.id === bankId);
    if (!bank) throw new DemoApiHttpError(404, 'BANK_NOT_FOUND', 'Question bank not found.');

    if (!sub && method === 'GET') {
      const bankQuestions = state.questions
        .filter((q) => q.bankId === bankId && !q.deletedAt)
        .map((q) => hydrateQuestion(state, q));
      const subjects = Array.from(
        new Set(bankQuestions.map((q) => q.currentVersion?.subject).filter(Boolean) as string[])
      );
      const topics = Array.from(
        new Set(bankQuestions.map((q) => q.currentVersion?.topic).filter(Boolean) as string[])
      );
      return {
        bank: { ...bank, questionCount: bankQuestions.length },
        groups: state.groups.filter((g) => g.bankId === bankId),
        facets: { subjects, topics },
      } as T;
    }

    if (!sub && method === 'PATCH') {
      if (typeof body.title === 'string') bank.title = body.title.trim();
      if ('description' in body) bank.description = (body.description as string | null) ?? null;
      if ('subject' in body) bank.subject = (body.subject as string | null) ?? null;
      if (typeof body.isPublic === 'boolean') bank.isPublic = body.isPublic;
      bank.updatedAt = nowIso();
      saveState(state);
      return { bank } as T;
    }

    if (!sub && method === 'DELETE') {
      state.banks = state.banks.filter((b) => b.id !== bankId);
      saveState(state);
      return { ok: true } as T;
    }

    if (sub === 'questions' && method === 'GET') {
      const page = Math.max(1, Number(url.searchParams.get('page') ?? 1));
      const pageSize = Math.max(1, Number(url.searchParams.get('pageSize') ?? 25));
      const qSearch = url.searchParams.get('q')?.trim().toLowerCase() ?? '';
      const diff = url.searchParams.get('difficulty') ?? '';
      const qType = url.searchParams.get('type') ?? '';
      const subj = url.searchParams.get('subject') ?? '';
      const topic = url.searchParams.get('topic') ?? '';

      const filtered = state.questions
        .filter((q) => q.bankId === bankId && !q.deletedAt)
        .map((q) => hydrateQuestion(state, q))
        .filter((q) => {
          const v = q.currentVersion;
          if (!v) return false;
          if (diff && v.difficulty !== diff) return false;
          if (qType && v.type !== qType) return false;
          if (subj && v.subject !== subj) return false;
          if (topic && v.topic !== topic) return false;
          if (qSearch) {
            const hay = `${v.stemMd} ${v.topic ?? ''} ${v.subject ?? ''}`.toLowerCase();
            if (!hay.includes(qSearch)) return false;
          }
          return true;
        });

      const start = (page - 1) * pageSize;
      return {
        items: filtered.slice(start, start + pageSize),
        total: filtered.length,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)),
      } as T;
    }

    if (sub === 'questions' && method === 'POST') {
      const ts = nowIso();
      const qId = id('q');
      const vId = id('qv');
      const ver: QuestionVersion = {
        id: vId,
        questionId: qId,
        versionNum: 1,
        type: (body.type as QuestionVersion['type']) ?? 'single_mcq',
        stemMd: String(body.stemMd ?? ''),
        options: (body.options as QuestionVersion['options']) ?? [],
        answerKey: (body.answerKey as QuestionVersion['answerKey']) ?? null,
        shortAnswerRules: (body.shortAnswerRules as QuestionVersion['shortAnswerRules']) ?? null,
        explanationMd: (body.explanationMd as string | null) ?? null,
        difficulty: (body.difficulty as QuestionVersion['difficulty']) ?? 'medium',
        subject: (body.subject as string | null) ?? null,
        topic: (body.topic as string | null) ?? null,
        tags: (body.tags as string[]) ?? [],
        marks: Number(body.marks ?? 1),
        negativeMarks: Number(body.negativeMarks ?? 0),
        sourceFileId: null,
        sourcePage: null,
        cropAssetKey: (body.cropAssetKey as string | null) ?? null,
        extractionMode: (body.extractionMode as QuestionVersion['extractionMode']) ?? 'manual',
        reviewStatus: (body.reviewStatus as QuestionVersion['reviewStatus']) ?? 'approved',
        confidence: (body.confidence as number | null) ?? null,
        warnings: (body.warnings as string[]) ?? [],
        contentHash: computeQuestionContentHashSync({
          type: (body.type as QuestionVersion['type']) ?? 'single_mcq',
          stemMd: String(body.stemMd ?? ''),
          options: (body.options as QuestionVersion['options']) ?? [],
        }),
        createdBy: state.actor?.userId ?? 'usr_demo_creator',
        createdAt: ts,
      };
      const question: Question = {
        id: qId,
        bankId,
        groupId: (body.groupId as string | null) ?? null,
        currentVersionId: vId,
        deletedAt: null,
        createdAt: ts,
        updatedAt: ts,
      };
      state.versions.push(ver);
      state.questions.unshift(question);
      saveState(state);
      return { question: hydrateQuestion(state, question) } as T;
    }

    if (sub === 'duplicates' && method === 'GET') {
      const active = state.questions
        .filter((q) => q.bankId === bankId && !q.deletedAt)
        .map((q) => hydrateQuestion(state, q))
        .filter((q) => q.currentVersion)
        .map((q) => ({
          id: q.id,
          type: q.currentVersion!.type,
          stemMd: q.currentVersion!.stemMd,
          options: q.currentVersion!.options,
          contentHash: q.currentVersion!.contentHash,
        }));
      return scanQuestionDuplicates(active) as T;
    }

    if (sub === 'export' && method === 'GET') {
      const items = state.questions
        .filter((q) => q.bankId === bankId && !q.deletedAt)
        .map((q) => hydrateQuestion(state, q));
      return { bank, items } as T;
    }

    const qEditMatch = sub.match(/^questions\/([^/]+)(?:\/(.*))?$/);
    if (qEditMatch) {
      const questionId = decodeURIComponent(qEditMatch[1]!);
      const qSub = qEditMatch[2] ?? '';
      const q = state.questions.find((item) => item.id === questionId && item.bankId === bankId);
      if (!q) throw new DemoApiHttpError(404, 'QUESTION_NOT_FOUND', 'Question not found.');

      if (!qSub && method === 'PATCH') {
        const prev = state.versions.find((v) => v.id === q.currentVersionId);
        const nextNum = (prev?.versionNum ?? 0) + 1;
        const ts = nowIso();
        const ver: QuestionVersion = {
          id: id('qv'),
          questionId,
          versionNum: nextNum,
          type: (body.type as QuestionVersion['type']) ?? prev?.type ?? 'single_mcq',
          stemMd: String(body.stemMd ?? prev?.stemMd ?? ''),
          options: (body.options as QuestionVersion['options']) ?? prev?.options ?? [],
          answerKey: 'answerKey' in body ? (body.answerKey as QuestionVersion['answerKey']) : (prev?.answerKey ?? null),
          shortAnswerRules: 'shortAnswerRules' in body ? (body.shortAnswerRules as QuestionVersion['shortAnswerRules']) : (prev?.shortAnswerRules ?? null),
          explanationMd: 'explanationMd' in body ? (body.explanationMd as string | null) : (prev?.explanationMd ?? null),
          difficulty: (body.difficulty as QuestionVersion['difficulty']) ?? prev?.difficulty ?? 'medium',
          subject: 'subject' in body ? (body.subject as string | null) : (prev?.subject ?? null),
          topic: 'topic' in body ? (body.topic as string | null) : (prev?.topic ?? null),
          tags: (body.tags as string[]) ?? prev?.tags ?? [],
          marks: Number(body.marks ?? prev?.marks ?? 1),
          negativeMarks: Number(body.negativeMarks ?? prev?.negativeMarks ?? 0),
          sourceFileId: prev?.sourceFileId ?? null,
          sourcePage: prev?.sourcePage ?? null,
          cropAssetKey: prev?.cropAssetKey ?? null,
          extractionMode: prev?.extractionMode ?? 'manual',
          reviewStatus: 'approved',
          confidence: prev?.confidence ?? 1,
          warnings: [],
          contentHash: computeQuestionContentHashSync({
            type: (body.type as QuestionVersion['type']) ?? prev?.type ?? 'single_mcq',
            stemMd: String(body.stemMd ?? prev?.stemMd ?? ''),
            options: (body.options as QuestionVersion['options']) ?? prev?.options ?? [],
          }),
          createdBy: state.actor?.userId ?? 'usr_demo_creator',
          createdAt: ts,
        };
        state.versions.push(ver);
        q.currentVersionId = ver.id;
        q.updatedAt = ts;
        saveState(state);
        return { question: hydrateQuestion(state, q) } as T;
      }

      if (!qSub && method === 'DELETE') {
        q.deletedAt = nowIso();
        saveState(state);
        return { ok: true } as T;
      }

      if (qSub === 'versions' && method === 'GET') {
        const versions = state.versions
          .filter((v) => v.questionId === questionId)
          .sort((a, b) => b.versionNum - a.versionNum);
        return { questionId, versions } as T;
      }
    }
  }

  // ---------------- QUIZZES ----------------
  if (pathname === '/api/quizzes' && method === 'GET') {
    const quizzes = state.quizzes.map((qz) => ({
      ...qz,
      questionCount:
        qz.status === 'draft'
          ? (state.quizDraftItems[qz.id] ?? []).length
          : (state.quizSnapshots[qz.id] ?? []).length,
      attemptCount: state.attempts.filter((a) => a.attempt.quizId === qz.id).length,
    }));
    return { quizzes } as T;
  }

  if (pathname === '/api/quizzes' && method === 'POST') {
    const ts = nowIso();
    const joinCode = `QP${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    const qz: Quiz = {
      id: id('qz'),
      creatorId: state.actor?.userId ?? 'usr_demo_creator',
      title: String(body.title ?? 'New Quiz').trim(),
      description: (body.description as string | null) ?? null,
      mode: (body.mode as Quiz['mode']) ?? 'practice',
      joinCode,
      accessMode: (body.accessMode as Quiz['accessMode']) ?? 'open_guest',
      hasPasscode: Boolean(body.passcode),
      config: { ...DEFAULT_CONFIG, ...((body.config as Partial<QuizConfig>) ?? {}) },
      startsAt: (body.startsAt as string | null) ?? null,
      endsAt: (body.endsAt as string | null) ?? null,
      durationSec: body.durationSec ? Number(body.durationSec) : null,
      resultsReleaseMode: (body.resultsReleaseMode as Quiz['resultsReleaseMode']) ?? 'immediate',
      status: 'draft',
      publishedAt: null,
      createdAt: ts,
      updatedAt: ts,
    };
    const questionItems = (body.questionItems as DemoState['quizDraftItems'][string]) ?? [];
    state.quizzes.unshift(qz);
    state.quizDraftItems[qz.id] = questionItems;
    saveState(state);
    return { quiz: qz, questionItems } as T;
  }

  const quizMatch = pathname.match(/^\/api\/quizzes\/([^/]+)(?:\/(.*))?$/);
  if (quizMatch) {
    const quizId = decodeURIComponent(quizMatch[1]!);
    const sub = quizMatch[2] ?? '';
    const quiz = state.quizzes.find((q) => q.id === quizId);
    if (!quiz) throw new DemoApiHttpError(404, 'QUIZ_NOT_FOUND', 'Quiz not found.');

    if (!sub && method === 'GET') {
      const draftItems = state.quizDraftItems[quizId] ?? [];
      const draftPreviews = draftItems
        .map((item) => {
          const q = state.questions.find((itemQ) => itemQ.id === item.questionId);
          const v = q ? state.versions.find((ver) => ver.id === q.currentVersionId) : null;
          if (!v) return null;
          return {
            ...item,
            questionVersionId: v.id,
            stemMd: v.stemMd,
            type: v.type,
            marks: item.marksOverride ?? v.marks,
            negativeMarks: item.negativeMarksOverride ?? v.negativeMarks,
            difficulty: v.difficulty,
            topic: v.topic,
          };
        })
        .filter(Boolean);
      return {
        quiz,
        questionItems: draftItems,
        draftPreviews,
        snapshots: state.quizSnapshots[quizId] ?? [],
        rosterCount: (state.quizRosters[quizId] ?? []).length,
      } as T;
    }

    if (!sub && method === 'PATCH') {
      if (typeof body.title === 'string') quiz.title = body.title.trim();
      if ('description' in body) quiz.description = (body.description as string | null) ?? null;
      if (body.mode) quiz.mode = body.mode as Quiz['mode'];
      if (body.accessMode) quiz.accessMode = body.accessMode as Quiz['accessMode'];
      if (body.config) quiz.config = { ...quiz.config, ...(body.config as Partial<QuizConfig>) };
      if ('durationSec' in body) quiz.durationSec = body.durationSec ? Number(body.durationSec) : null;
      if (body.resultsReleaseMode) quiz.resultsReleaseMode = body.resultsReleaseMode as Quiz['resultsReleaseMode'];
      if (Array.isArray(body.questionItems)) {
        state.quizDraftItems[quizId] = body.questionItems as DemoState['quizDraftItems'][string];
      }
      quiz.updatedAt = nowIso();
      saveState(state);
      return { quiz, questionItems: state.quizDraftItems[quizId] ?? [] } as T;
    }

    if (!sub && method === 'DELETE') {
      state.quizzes = state.quizzes.filter((q) => q.id !== quizId);
      saveState(state);
      return { ok: true } as T;
    }

    if (sub === 'publish' && method === 'POST') {
      const items = (body.questionItems as DemoState['quizDraftItems'][string]) ?? state.quizDraftItems[quizId] ?? [];
      if (items.length === 0) {
        throw new DemoApiHttpError(400, 'NO_QUESTIONS', 'Add at least one question before publishing.');
      }
      const snapshots: QuizQuestionSnapshot[] = items.map((item, idx) => {
        const q = state.questions.find((itemQ) => itemQ.id === item.questionId);
        const v = q ? state.versions.find((ver) => ver.id === q.currentVersionId) : null;
        if (!v) throw new DemoApiHttpError(400, 'QUESTION_NOT_FOUND', `Question ${item.questionId} missing.`);
        return {
          id: id('qq'),
          quizId,
          questionVersionId: v.id,
          orderIndex: idx,
          poolGroup: item.poolGroup ?? null,
          marksOverride: item.marksOverride ?? null,
          negativeMarksOverride: item.negativeMarksOverride ?? null,
          snapshot: v,
        };
      });
      state.quizSnapshots[quizId] = snapshots;
      quiz.status = 'published';
      quiz.publishedAt = nowIso();
      quiz.updatedAt = quiz.publishedAt;
      saveState(state);
      return { quiz, snapshots } as T;
    }

    if (sub === 'close' && method === 'POST') {
      quiz.status = 'closed';
      quiz.updatedAt = nowIso();
      saveState(state);
      return { quiz } as T;
    }

    if (sub === 'release-results' && method === 'POST') {
      quiz.resultsReleasedAt = nowIso();
      saveState(state);
      return { quiz } as T;
    }

    if (sub === 'attempts' && method === 'GET') {
      const attempts = state.attempts
        .filter((a) => a.attempt.quizId === quizId)
        .map((a) => ({ ...a.attempt, answers: a.answers }));
      return { attempts } as T;
    }

    if (sub === 'roster' && method === 'GET') {
      return { entries: state.quizRosters[quizId] ?? [] } as T;
    }
  }

  // ---------------- ATTEMPTS ----------------
  if (pathname.startsWith('/api/attempts/quiz/') && method === 'GET') {
    const quizId = decodeURIComponent(pathname.replace('/api/attempts/quiz/', ''));
    const quiz = state.quizzes.find((q) => q.id === quizId);
    if (!quiz) throw new DemoApiHttpError(404, 'QUIZ_NOT_FOUND', 'Quiz not found.');
    const snaps = state.quizSnapshots[quizId] ?? [];
    const actorId = state.actor?.userId ?? state.actor?.guestId;
    const prev = state.attempts
      .filter((a) => a.attempt.quizId === quizId && (a.attempt.userId === actorId || a.attempt.guestId === actorId))
      .map((a) => a.attempt);
    const active = prev.find((a) => a.status === 'in_progress') ?? null;

    return {
      quiz: {
        id: quiz.id,
        title: quiz.title,
        description: quiz.description,
        mode: quiz.mode,
        joinCode: quiz.joinCode,
        accessMode: quiz.accessMode,
        hasPasscode: quiz.hasPasscode,
        config: quiz.config,
        startsAt: quiz.startsAt,
        endsAt: quiz.endsAt,
        durationSec: quiz.durationSec,
        resultsReleaseMode: quiz.resultsReleaseMode,
        status: quiz.status,
        questionCount: snaps.length,
      },
      activeAttempt: active,
      previousAttempts: prev.filter((a) => a.status !== 'in_progress'),
      resultsReleased: true,
      serverNowMs: Date.now(),
    } as T;
  }

  if (pathname === '/api/attempts/start' && method === 'POST') {
    const quizId = String(body.quizId ?? '');
    const quiz = state.quizzes.find((q) => q.id === quizId);
    if (!quiz) throw new DemoApiHttpError(404, 'QUIZ_NOT_FOUND', 'Quiz not found.');
    const snaps = state.quizSnapshots[quizId] ?? [];
    const attemptId = id('att');
    const sampled = sampleQuizQuestions(snaps, {
      pools: quiz.config.pools,
      shuffleQuestions: quiz.config.shuffleQuestions,
      seed: `${attemptId}:${quizId}`,
    });
    const optionOrders = buildOptionOrders(
      sampled.map((s) => ({
        questionVersionId: s.questionVersionId,
        type: s.snapshot.type,
        options: s.snapshot.options,
      })),
      {
        shuffleOptions: quiz.config.shuffleOptions,
        seed: `${attemptId}:opts`,
      }
    );
    const startedAt = nowIso();
    const serverDeadlineAt = quiz.durationSec
      ? new Date(Date.now() + quiz.durationSec * 1000).toISOString()
      : null;
    const attempt: Attempt = {
      id: attemptId,
      quizId,
      userId: state.actor?.userId ?? null,
      guestId: state.actor?.guestId ?? (state.actor?.userId ? null : id('gst')),
      displayName: state.actor?.name ?? String(body.displayName ?? 'Player'),
      assignedQuestionIds: sampled.map((s) => s.questionVersionId),
      optionOrders,
      startedAt,
      serverDeadlineAt,
      submittedAt: null,
      status: 'in_progress',
      score: null,
      maxScore: sampled.reduce((acc, s) => acc + (s.marksOverride ?? s.snapshot.marks), 0),
      correctCount: 0,
      incorrectCount: 0,
      unansweredCount: sampled.length,
      regradedAt: null,
    };
    state.attempts.unshift({ attempt, answers: [] });
    saveState(state);

    return {
      attempt,
      questions: sampled.map((s) => toPublicQuestion(s, optionOrders[s.questionVersionId])),
      answers: [],
      serverNowMs: Date.now(),
      serverDeadlineAt,
      quiz: {
        id: quiz.id,
        title: quiz.title,
        description: quiz.description,
        mode: quiz.mode,
        joinCode: quiz.joinCode,
        accessMode: quiz.accessMode,
        hasPasscode: quiz.hasPasscode,
        config: quiz.config,
        startsAt: quiz.startsAt,
        endsAt: quiz.endsAt,
        durationSec: quiz.durationSec,
        resultsReleaseMode: quiz.resultsReleaseMode,
        status: quiz.status,
        questionCount: sampled.length,
      },
      resumed: false,
      resultsReleased: true,
    } as T;
  }

  const attemptMatch = pathname.match(/^\/api\/attempts\/([^/]+)(?:\/(.*))?$/);
  if (attemptMatch) {
    const attemptId = decodeURIComponent(attemptMatch[1]!);
    const sub = attemptMatch[2] ?? '';
    const rec = state.attempts.find((a) => a.attempt.id === attemptId);
    if (!rec) throw new DemoApiHttpError(404, 'ATTEMPT_NOT_FOUND', 'Attempt not found.');
    const quiz = state.quizzes.find((q) => q.id === rec.attempt.quizId)!;
    const snaps = state.quizSnapshots[quiz.id] ?? [];

    if (sub === 'answers' && method === 'PUT') {
      const incoming = (body.answers as Array<{ questionVersionId: string; answer: SubmittedAnswerValue | null }>) ?? [];
      for (const item of incoming) {
        const existing = rec.answers.find((a) => a.questionVersionId === item.questionVersionId);
        if (existing) {
          existing.answer = item.answer;
          existing.answeredAt = nowIso();
        } else {
          rec.answers.push({
            id: id('aa'),
            attemptId,
            questionVersionId: item.questionVersionId,
            answer: item.answer,
            isCorrect: null,
            awardedMarks: null,
            manualOverride: null,
            answeredAt: nowIso(),
          });
        }
      }
      saveState(state);
      return { ok: true, savedCount: incoming.length } as T;
    }

    if (sub === 'submit' && method === 'POST') {
      if (Array.isArray(body.answers)) {
        for (const item of body.answers as Array<{ questionVersionId: string; answer: SubmittedAnswerValue | null }>) {
          const existing = rec.answers.find((a) => a.questionVersionId === item.questionVersionId);
          if (existing) existing.answer = item.answer;
          else {
            rec.answers.push({
              id: id('aa'),
              attemptId,
              questionVersionId: item.questionVersionId,
              answer: item.answer,
              isCorrect: null,
              awardedMarks: null,
              manualOverride: null,
              answeredAt: nowIso(),
            });
          }
        }
      }

      const assignedSnaps = rec.attempt.assignedQuestionIds
        .map((qvid) => snaps.find((s) => s.questionVersionId === qvid))
        .filter((s): s is QuizQuestionSnapshot => Boolean(s));

      const answerLookup = new Map(rec.answers.map((a) => [a.questionVersionId, a.answer]));
      const gradeRes = gradeAttempt({
        questions: assignedSnaps.map((s) => ({
          questionVersionId: s.questionVersionId,
          type: s.snapshot.type,
          answerKey: s.snapshot.answerKey,
          shortAnswerRules: s.snapshot.shortAnswerRules,
          marks: s.marksOverride ?? s.snapshot.marks,
          negativeMarks: s.negativeMarksOverride ?? s.snapshot.negativeMarks,
        })),
        answers: assignedSnaps.map((s) => ({
          questionVersionId: s.questionVersionId,
          answer: answerLookup.get(s.questionVersionId) ?? null,
        })),
        partialCreditEnabled: quiz.config.partialCreditEnabled,
        negativeMarkingFloorZero: quiz.config.negativeMarkingFloorZero,
      });

      rec.attempt.status = 'submitted';
      rec.attempt.submittedAt = nowIso();
      rec.attempt.score = gradeRes.score;
      rec.attempt.maxScore = gradeRes.maxScore;
      rec.attempt.correctCount = gradeRes.correctCount;
      rec.attempt.incorrectCount = gradeRes.incorrectCount;
      rec.attempt.unansweredCount = gradeRes.unansweredCount;

      for (const item of gradeRes.results) {
        const ansRow = rec.answers.find((a) => a.questionVersionId === item.questionVersionId);
        if (ansRow) {
          ansRow.isCorrect = item.isCorrect;
          ansRow.awardedMarks = item.awardedMarks;
        } else {
          rec.answers.push({
            id: id('aa'),
            attemptId,
            questionVersionId: item.questionVersionId,
            answer: null,
            isCorrect: item.isCorrect,
            awardedMarks: item.awardedMarks,
            manualOverride: null,
            answeredAt: nowIso(),
          });
        }
      }

      const newlyAwardedBadges: UserBadge[] = [];
      if (state.actor?.userId) {
        const b1 = awardBadgeIfMissing(state, state.actor.userId, 'first_quiz_completed', 'First Launch', 'Completed your first QuizPilot assessment.');
        if (b1) newlyAwardedBadges.push(b1);
        if (gradeRes.maxScore > 0 && gradeRes.score >= gradeRes.maxScore) {
          const b2 = awardBadgeIfMissing(state, state.actor.userId, 'perfect_score', 'Ace Marksman', 'Achieved a 100% score on an assessment.');
          if (b2) newlyAwardedBadges.push(b2);
        }
      }

      saveState(state);
      return {
        attempt: rec.attempt,
        resultsReleased: true,
        newlyAwardedBadges,
        alreadySubmitted: false,
      } as T;
    }

    if (sub === 'activity' && method === 'POST') {
      return { ok: true } as T;
    }

    if (sub === 'results' && method === 'GET') {
      const assignedSnaps = rec.attempt.assignedQuestionIds
        .map((qvid, idx) => {
          const s = snaps.find((item) => item.questionVersionId === qvid);
          return s ? { s, idx } : null;
        })
        .filter((x): x is { s: QuizQuestionSnapshot; idx: number } => Boolean(x));

      const breakdown = assignedSnaps.map(({ s, idx }) => {
        const ans = rec.answers.find((a) => a.questionVersionId === s.questionVersionId);
        return {
          questionVersionId: s.questionVersionId,
          orderIndex: idx,
          type: s.snapshot.type,
          stemMd: s.snapshot.stemMd,
          stimulusMd: null,
          mediaAssetKey: null,
          cropAssetKey: s.snapshot.cropAssetKey,
          options: s.snapshot.options,
          marks: s.marksOverride ?? s.snapshot.marks,
          negativeMarks: s.negativeMarksOverride ?? s.snapshot.negativeMarks,
          submittedAnswer: ans?.answer ?? null,
          answerKey: s.snapshot.answerKey,
          shortAnswerRules: s.snapshot.shortAnswerRules,
          explanationMd: s.snapshot.explanationMd,
          isCorrect: Boolean(ans?.isCorrect),
          awardedMarks: ans?.awardedMarks ?? 0,
          manualOverride: ans?.manualOverride ?? null,
          effectiveMarks: ans?.manualOverride ?? ans?.awardedMarks ?? 0,
        };
      });

      return {
        attempt: rec.attempt,
        resultsReleased: true,
        releaseMode: quiz.resultsReleaseMode,
        endsAt: quiz.endsAt,
        quizTitle: quiz.title,
        quizMode: quiz.mode,
        breakdown,
        badges: state.badges,
        serverNowMs: Date.now(),
      } as T;
    }
  }

  // ---------------- LIVE ROOM METADATA ----------------
  if (pathname === '/api/live/sessions' && method === 'GET') {
    const sessions = state.quizzes
      .filter((q) => q.mode === 'live')
      .map((q) => ({
        id: q.id,
        title: q.title,
        description: q.description,
        joinCode: q.joinCode,
        accessMode: q.accessMode,
        status: q.status,
        durationSec: q.durationSec,
        publishedAt: q.publishedAt,
        createdAt: q.createdAt,
        updatedAt: q.updatedAt,
      }));
    return { sessions } as T;
  }

  const liveMatch = pathname.match(/^\/api\/live\/([^/]+)\/(state|init|ticket|cohost-token|cohost-claim)$/);
  if (liveMatch) {
    const code = decodeURIComponent(liveMatch[1]!).toUpperCase();
    const action = liveMatch[2]!;
    const quiz = state.quizzes.find((q) => q.joinCode === code);
    if (!quiz) throw new DemoApiHttpError(404, 'QUIZ_NOT_FOUND', `No live room for code ${code}.`);
    const snaps = state.quizSnapshots[quiz.id] ?? [];
    const existingRoom = state.liveRooms[code] ?? {
      status: 'lobby' as LiveRoomStatus,
      questionDurationSec: quiz.durationSec ?? 25,
      initialized: true,
    };

    const isHost = Boolean(state.actor && !state.actor.isGuest && state.actor.role !== 'participant');

    if (action === 'state') {
      return {
        quiz: {
          id: quiz.id,
          title: quiz.title,
          description: quiz.description,
          mode: quiz.mode,
          joinCode: quiz.joinCode,
          accessMode: quiz.accessMode,
          hasPasscode: quiz.hasPasscode,
          status: quiz.status,
          durationSec: quiz.durationSec,
          resultsReleaseMode: quiz.resultsReleaseMode,
          config: quiz.config,
        },
        isHost,
        room: {
          initialized: existingRoom.initialized,
          quizId: quiz.id,
          joinCode: quiz.joinCode,
          status: existingRoom.status,
          currentIndex: 0,
          totalQuestions: snaps.length,
          phaseDeadlineMs: null,
          pausedRemainingMs: null,
          participantCount: 5,
          connectedSockets: 5,
          lateJoinAllowed: quiz.config.lateJoinAllowed,
          profanityFilterEnabled: quiz.config.profanityFilterEnabled,
        },
      } as T;
    }

    if (action === 'init') {
      state.liveRooms[code] = {
        status: 'lobby',
        questionDurationSec: Number(body.questionDurationSec ?? quiz.durationSec ?? 25),
        initialized: true,
      };
      saveState(state);
      return {
        ok: true,
        alreadyInitialized: false,
        quizId: quiz.id,
        joinCode: quiz.joinCode,
        status: 'lobby',
        currentIndex: 0,
        totalQuestions: snaps.length,
        questionDurationSec: state.liveRooms[code].questionDurationSec,
        cohostToken: 'demo_cohost_token',
      } as T;
    }

    if (action === 'ticket' || action === 'cohost-claim') {
      return {
        ok: true,
        ticket: `demo_ticket_${code}`,
        wsUrl: `/ws/live/${code}?ticket=demo`,
        quizId: quiz.id,
        joinCode: code,
        isHost: action === 'cohost-claim' ? true : isHost,
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      } as T;
    }
  }

  // ---------------- ANALYTICS & ADMIN & AI ----------------
  if (pathname === '/api/analytics/overview' && method === 'GET') {
    const completed = state.attempts.filter((a) => a.attempt.status !== 'in_progress');
    const avgPct =
      completed.length > 0
        ? Math.round(
            completed.reduce((sum, a) => {
              const max = a.attempt.maxScore || 1;
              return sum + ((a.attempt.score ?? 0) / max) * 100;
            }, 0) / completed.length
          )
        : 0;
    return {
      metrics: {
        totalBanks: state.banks.length,
        totalQuestions: state.questions.filter((q) => !q.deletedAt).length,
        totalQuizzes: state.quizzes.length,
        activeQuizzes: state.quizzes.filter((q) => q.status === 'published' || q.status === 'active').length,
        totalAttemptsReceived: state.attempts.length,
        completedAttemptsReceived: completed.length,
        averageScorePct: avgPct,
      },
      recentQuizzes: state.quizzes.slice(0, 6).map((qz) => {
        const qAttempts = state.attempts.filter((a) => a.attempt.quizId === qz.id);
        const qComp = qAttempts.filter((a) => a.attempt.status !== 'in_progress');
        return {
          id: qz.id,
          title: qz.title,
          mode: qz.mode,
          joinCode: qz.joinCode,
          status: qz.status,
          durationSec: qz.durationSec,
          publishedAt: qz.publishedAt,
          createdAt: qz.createdAt,
          updatedAt: qz.updatedAt,
          attemptCount: qAttempts.length,
          completedCount: qComp.length,
          averageScorePct:
            qComp.length > 0
              ? Math.round(
                  qComp.reduce(
                    (s, a) => s + ((a.attempt.score ?? 0) / (a.attempt.maxScore || 1)) * 100,
                    0
                  ) / qComp.length
                )
              : null,
        };
      }),
      recentBanks: state.banks.slice(0, 6).map((b) => ({
        id: b.id,
        title: b.title,
        subject: b.subject,
        isPublic: b.isPublic,
        questionCount: state.questions.filter((q) => q.bankId === b.id && !q.deletedAt).length,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
      })),
    } as T;
  }

  if (pathname === '/api/analytics/me' && method === 'GET') {
    const completed = state.attempts.filter((a) => a.attempt.status !== 'in_progress');
    const history = completed.map((a) => {
      const qz = state.quizzes.find((q) => q.id === a.attempt.quizId);
      const max = a.attempt.maxScore || 1;
      return {
        attemptId: a.attempt.id,
        quizId: a.attempt.quizId,
        quizTitle: qz?.title ?? 'Quiz',
        mode: qz?.mode ?? ('practice' as const),
        joinCode: qz?.joinCode ?? 'DEMO',
        status: a.attempt.status,
        score: a.attempt.score,
        maxScore: a.attempt.maxScore,
        percentage: Math.round(((a.attempt.score ?? 0) / max) * 100),
        correctCount: a.attempt.correctCount,
        incorrectCount: a.attempt.incorrectCount,
        unansweredCount: a.attempt.unansweredCount,
        durationMs: 95_000,
        startedAt: a.attempt.startedAt,
        submittedAt: a.attempt.submittedAt,
      };
    });
    const avgPct =
      history.length > 0
        ? Math.round(history.reduce((s, h) => s + (h.percentage ?? 0), 0) / history.length)
        : 0;
    const bestPct = history.reduce((m, h) => Math.max(m, h.percentage ?? 0), 0);

    return {
      summary: {
        totalAttempts: state.attempts.length,
        completedAttempts: completed.length,
        averageScorePct: avgPct,
        bestScorePct: bestPct,
        totalCorrect: history.reduce((s, h) => s + h.correctCount, 0),
        totalAnswered: history.reduce((s, h) => s + h.correctCount + h.incorrectCount, 0),
        overallAccuracyRate: avgPct / 100,
      },
      personalBests: {
        highestScorePct: bestPct,
        highestScoreQuiz: history[0]
          ? {
              attemptId: history[0].attemptId,
              quizId: history[0].quizId,
              quizTitle: history[0].quizTitle,
              score: history[0].score ?? 0,
              maxScore: history[0].maxScore ?? 100,
              percentage: history[0].percentage ?? 0,
              submittedAt: history[0].submittedAt,
            }
          : null,
        fastestPerfectAttempt: null,
        longestCorrectStreak: 4,
        bestByQuiz: [],
      },
      history,
      topicPerformance: [
        { subject: 'Calculus', topic: 'Integration', attempted: 4, correct: 4, accuracyRate: 1 },
        { subject: 'Physics', topic: 'Gravitation', attempted: 4, correct: 3, accuracyRate: 0.75 },
      ],
      strongestTopics: [{ subject: 'Calculus', topic: 'Integration', attempted: 4, correct: 4, accuracyRate: 1 }],
      weakestTopics: [{ subject: 'Physics', topic: 'Gravitation', attempted: 4, correct: 3, accuracyRate: 0.75 }],
      trends: history.map((h) => ({
        attemptId: h.attemptId,
        quizId: h.quizId,
        quizTitle: h.quizTitle,
        date: h.submittedAt ?? h.startedAt,
        score: h.score ?? 0,
        maxScore: h.maxScore ?? 100,
        percentage: h.percentage ?? 0,
        accuracyRate: (h.percentage ?? 0) / 100,
      })),
      trendDirection: 'improving',
      badges: state.badges,
      badgeCatalog: [
        {
          code: 'first_quiz_completed',
          title: 'First Launch',
          description: 'Complete your first assessment.',
          criteriaLabel: '1 completed attempt',
          earned: state.badges.some((b) => b.badgeCode === 'first_quiz_completed'),
          awardedAt: state.badges.find((b) => b.badgeCode === 'first_quiz_completed')?.awardedAt ?? null,
          metadata: null,
        },
        {
          code: 'perfect_score',
          title: 'Ace Marksman',
          description: 'Score 100% on any quiz.',
          criteriaLabel: '100% score',
          earned: state.badges.some((b) => b.badgeCode === 'perfect_score'),
          awardedAt: state.badges.find((b) => b.badgeCode === 'perfect_score')?.awardedAt ?? null,
          metadata: null,
        },
      ],
    } as T;
  }

  const quizAnalyticsMatch = pathname.match(/^\/api\/analytics\/quizzes\/([^/]+)(?:\/(.*))?$/);
  if (quizAnalyticsMatch) {
    const quizId = decodeURIComponent(quizAnalyticsMatch[1]!);
    const sub = quizAnalyticsMatch[2] ?? '';
    const quiz = state.quizzes.find((q) => q.id === quizId) ?? state.quizzes[0]!;
    const snaps = state.quizSnapshots[quiz.id] ?? [];
    const qAttempts = state.attempts.filter((a) => a.attempt.quizId === quiz.id);
    const completed = qAttempts.filter((a) => a.attempt.status !== 'in_progress');
    const scores = completed.map((a) => a.attempt.score ?? 0).sort((a, b) => a - b);
    const avg = scores.length ? scores.reduce((s, x) => s + x, 0) / scores.length : 0;

    if (!sub) {
      return {
        quiz: {
          id: quiz.id,
          title: quiz.title,
          description: quiz.description,
          mode: quiz.mode,
          joinCode: quiz.joinCode,
          status: quiz.status,
          durationSec: quiz.durationSec,
          publishedAt: quiz.publishedAt,
          createdAt: quiz.createdAt,
        },
        quizId: quiz.id,
        totalAttempts: qAttempts.length,
        completedAttempts: completed.length,
        averageScore: Math.round(avg),
        medianScore: scores.length ? scores[Math.floor(scores.length / 2)]! : 0,
        minScore: scores[0] ?? 0,
        maxScore: scores[scores.length - 1] ?? 0,
        maxPossibleScore: snaps.reduce((s, item) => s + (item.marksOverride ?? item.snapshot.marks), 0),
        averageDurationMs: 110_000,
        scoreDistribution: [
          { label: '0-25%', minPct: 0, maxPct: 25, count: 0, percentage: 0 },
          { label: '25-50%', minPct: 25, maxPct: 50, count: 0, percentage: 0 },
          { label: '50-75%', minPct: 50, maxPct: 75, count: 1, percentage: 50 },
          { label: '75-100%', minPct: 75, maxPct: 100, count: 1, percentage: 50 },
        ],
        questionStats: snaps.map((s) => ({
          questionVersionId: s.questionVersionId,
          stemPreview: s.snapshot.stemMd.slice(0, 120),
          servedCount: Math.max(1, completed.length),
          answeredCount: completed.length,
          correctCount: completed.filter((a) => a.answers.find((ans) => ans.questionVersionId === s.questionVersionId)?.isCorrect).length,
          accuracyRate: 0.85,
          avgTimeMs: 14_000,
          orderIndex: s.orderIndex,
          poolGroup: s.poolGroup,
          type: s.snapshot.type,
          difficulty: s.snapshot.difficulty,
          subject: s.snapshot.subject,
          topic: s.snapshot.topic,
          marks: s.marksOverride ?? s.snapshot.marks,
          isDifficult: false,
        })),
        difficultQuestions: [],
        topicBreakdown: [
          { subject: 'Calculus', topic: 'Integration', attempted: 2, correct: 2, accuracyRate: 1 },
        ],
        insights: {
          headline: `Participants averaged ${Math.round(avg)} pts across ${completed.length} completed run(s).`,
          highlights: ['Strong command of Calculus & Algorithms basics'],
          focusAreas: ['Gravitation formulas'],
        },
      } as T;
    }

    if (sub === 'attempts') {
      const rows = qAttempts.map((a) => ({
        id: a.attempt.id,
        quizId: a.attempt.quizId,
        userId: a.attempt.userId,
        guestId: a.attempt.guestId,
        displayName: a.attempt.displayName,
        participantEmail: a.attempt.userId ? 'host@quizpilot.demo' : null,
        actorType: a.attempt.userId ? ('account' as const) : ('guest' as const),
        status: a.attempt.status,
        score: a.attempt.score,
        maxScore: a.attempt.maxScore,
        percentage: a.attempt.maxScore ? Math.round(((a.attempt.score ?? 0) / a.attempt.maxScore) * 100) : 0,
        correctCount: a.attempt.correctCount,
        incorrectCount: a.attempt.incorrectCount,
        unansweredCount: a.attempt.unansweredCount,
        assignedCount: a.attempt.assignedQuestionIds.length,
        durationMs: 105_000,
        startedAt: a.attempt.startedAt,
        submittedAt: a.attempt.submittedAt,
        regradedAt: a.attempt.regradedAt,
      }));
      return {
        quizId: quiz.id,
        attempts: rows,
        pagination: { page: 1, pageSize: 20, total: rows.length, totalPages: 1 },
      } as T;
    }
  }

  if (pathname === '/api/ai/config') {
    const emptyCfg: AIConfigSummary = {
      enabled: false,
      provider: null,
      mode: null,
      maskedHint: null,
      baseUrl: null,
      model: null,
      updatedAt: null,
    };
    if (method === 'GET' || method === 'DELETE') {
      return { ok: true, config: emptyCfg } as T;
    }
    throw new DemoApiHttpError(
      400,
      'STATIC_DEMO_BYOK_DISABLED',
      'Cloud BYOK proxy requires a Cloudflare Worker API. On GitHub Pages static mode, choose Local Ollama (browser-direct) or connect your Cloudflare Worker URL in Settings.'
    );
  }

  if (pathname === '/api/ai/insights/stats') {
    return {
      stats: {
        scope: 'overview',
        audience: 'creator',
        totalAttempts: state.attempts.length,
        averageScorePct: 88,
        topicBreakdown: [],
        difficultQuestions: [],
      },
    } as T;
  }

  if (pathname === '/api/imports/batches' && method === 'GET') {
    return { batches: [] } as T;
  }

  if (pathname === '/api/imports/batches' && method === 'POST') {
    const files = (body.files as Array<{ filename: string; mimeType: string; sizeBytes: number }>) ?? [];
    const batchId = id('batch');
    const ts = nowIso();
    return {
      batch: {
        id: batchId,
        ownerId: state.actor?.userId ?? 'usr_demo_creator',
        targetBankId: null,
        mergeStrategy: body.mergeStrategy ?? 'combined',
        status: 'ready_for_review',
        totalFiles: files.length,
        extractedCount: 0,
        approvedCount: 0,
        createdAt: ts,
        expiresAt: ts,
      },
      files: files.map((f) => ({
        id: id('ifile'),
        batchId,
        filename: f.filename,
        mimeType: f.mimeType,
        sizeBytes: f.sizeBytes,
        pageCount: null,
        status: 'ready_for_review',
        extractedCount: 0,
        approvedCount: 0,
        errorMessage: null,
        rawAssetKey: null,
        expiresAt: ts,
        createdAt: ts,
      })),
    } as T;
  }

  const importFilePatch = pathname.match(/^\/api\/imports\/batches\/([^/]+)\/files\/([^/]+)$/);
  if (importFilePatch && method === 'PATCH') {
    const batchId = decodeURIComponent(importFilePatch[1]!);
    const fileId = decodeURIComponent(importFilePatch[2]!);
    const ts = nowIso();
    return {
      batch: {
        id: batchId,
        ownerId: state.actor?.userId ?? 'usr_demo_creator',
        targetBankId: null,
        mergeStrategy: 'combined',
        status: 'ready_for_review',
        totalFiles: 1,
        extractedCount: Number(body.extractedCount ?? 0),
        approvedCount: 0,
        createdAt: ts,
        expiresAt: ts,
      },
      file: {
        id: fileId,
        batchId,
        filename: 'document',
        mimeType: 'application/pdf',
        sizeBytes: 1024,
        pageCount: (body.pageCount as number | null) ?? null,
        status: (body.status as string) ?? 'ready_for_review',
        extractedCount: Number(body.extractedCount ?? 0),
        approvedCount: 0,
        errorMessage: (body.errorMessage as string | null) ?? null,
        rawAssetKey: null,
        expiresAt: ts,
        createdAt: ts,
      },
    } as T;
  }

  if (pathname.startsWith('/api/imports/batches/') && pathname.endsWith('/finalize') && method === 'POST') {
    const batchId = pathname.split('/')[4] ?? id('batch');
    const allDrafts = (body.drafts as Array<Record<string, unknown>>) ?? [];
    const approvedDrafts = allDrafts.filter((d) => d.approved !== false);
    const ts = nowIso();
    const targetBank: QuestionBank = {
      id: id('bank'),
      ownerId: state.actor?.userId ?? 'usr_demo_creator',
      title: String(body.bankTitle ?? 'Imported Question Bank'),
      description: 'Imported via browser Web Worker pipeline.',
      subject: null,
      isPublic: false,
      createdAt: ts,
      updatedAt: ts,
    };
    state.banks.unshift(targetBank);
    for (const d of approvedDrafts) {
      const qId = id('q');
      const vId = id('qv');
      const ver: QuestionVersion = {
        id: vId,
        questionId: qId,
        versionNum: 1,
        type: (d.type as QuestionVersion['type']) ?? 'single_mcq',
        stemMd: String(d.stemMd ?? ''),
        options: (d.options as QuestionVersion['options']) ?? [],
        answerKey: (d.answerKey as QuestionVersion['answerKey']) ?? null,
        shortAnswerRules: null,
        explanationMd: (d.explanationMd as string | null) ?? null,
        difficulty: (d.difficulty as QuestionVersion['difficulty']) ?? 'medium',
        subject: (d.subject as string | null) ?? null,
        topic: (d.topic as string | null) ?? null,
        tags: ['imported'],
        marks: Number(d.marks ?? 1),
        negativeMarks: Number(d.negativeMarks ?? 0),
        sourceFileId: null,
        sourcePage: (d.sourcePage as number | null) ?? null,
        cropAssetKey: null,
        extractionMode: 'exact',
        reviewStatus: 'approved',
        confidence: (d.confidence as number | null) ?? 1,
        warnings: [],
        contentHash: computeQuestionContentHashSync({
          type: (d.type as QuestionVersion['type']) ?? 'single_mcq',
          stemMd: String(d.stemMd ?? ''),
          options: (d.options as QuestionVersion['options']) ?? [],
        }),
        createdBy: state.actor?.userId ?? 'usr_demo_creator',
        createdAt: ts,
      };
      state.versions.push(ver);
      state.questions.unshift({
        id: qId,
        bankId: targetBank.id,
        groupId: null,
        currentVersionId: vId,
        deletedAt: null,
        createdAt: ts,
        updatedAt: ts,
      });
    }
    saveState(state);
    return {
      batchId,
      mergeStrategy: 'combined',
      banks: [
        {
          id: targetBank.id,
          title: targetBank.title,
          sourceFileId: null,
          importedCount: approvedDrafts.length,
          created: true,
        },
      ],
      importedCount: approvedDrafts.length,
      skippedUnapprovedCount: allDrafts.length - approvedDrafts.length,
    } as T;
  }

  if (pathname === '/api/admin/reports' && method === 'POST') {
    return { ok: true, reportId: id('rep') } as T;
  }

  throw new DemoApiHttpError(404, 'DEMO_ROUTE_NOT_FOUND', `Static demo mode does not implement ${method} ${pathname}.`);
}
