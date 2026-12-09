// Core domain types shared across QuizPilot Web, API, and Workers.

export type UserRole = 'creator' | 'participant' | 'admin';

export type AuthProvider = 'github' | 'google' | 'magic_link' | 'local_dev';

export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
}

export interface SessionActor {
  userId: string | null;
  guestId: string | null;
  email: string | null;
  name: string;
  role: UserRole;
  isGuest: boolean;
  scopedQuizId: string | null;
}

// ============================================================================
// Question Banks, Groups, Versions & Universal Import
// ============================================================================

export type QuestionType =
  | 'single_mcq'
  | 'multi_mcq'
  | 'true_false'
  | 'short_answer'
  | 'numeric';

export type DifficultyLevel = 'easy' | 'medium' | 'hard';

export type ExtractionMode = 'exact' | 'ai_generated' | 'manual';

export type ReviewStatus = 'pending' | 'approved' | 'rejected';

export type PartialCreditMode =
  | 'none'
  | 'proportional_no_penalty'
  | 'proportional_with_penalty';

export interface QuestionOption {
  id: string;
  textMd: string;
  mediaAssetKey?: string | null;
}

export interface ShortAnswerRules {
  acceptedAnswers: string[];
  caseSensitive: boolean;
  trimWhitespace: boolean;
  normalizeWhitespace: boolean;
  numericTolerance?: number | null;
  unit?: string | null;
}

export type AnswerKey =
  | {
      type: 'single_mcq';
      correctOptionId: string;
    }
  | {
      type: 'multi_mcq';
      correctOptionIds: string[];
      partialCreditMode?: PartialCreditMode;
    }
  | {
      type: 'true_false';
      correctBoolean: boolean;
    }
  | {
      type: 'short_answer';
      acceptedAnswers: string[];
    }
  | {
      type: 'numeric';
      targetValue: number;
      tolerance: number;
      unit?: string | null;
    };

export interface QuestionBank {
  id: string;
  ownerId: string;
  title: string;
  description: string | null;
  subject: string | null;
  isPublic: boolean;
  questionCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface QuestionGroup {
  id: string;
  bankId: string;
  title: string | null;
  stimulusMd: string;
  mediaAssetKey: string | null;
  createdAt: string;
}

export interface QuestionVersion {
  id: string;
  questionId: string;
  versionNum: number;
  type: QuestionType;
  stemMd: string;
  options: QuestionOption[];
  answerKey: AnswerKey | null;
  shortAnswerRules: ShortAnswerRules | null;
  explanationMd: string | null;
  difficulty: DifficultyLevel;
  subject: string | null;
  topic: string | null;
  tags: string[];
  marks: number;
  negativeMarks: number;
  sourceFileId: string | null;
  sourcePage: number | null;
  cropAssetKey: string | null;
  extractionMode: ExtractionMode;
  reviewStatus: ReviewStatus;
  confidence: number | null;
  warnings: string[];
  contentHash: string;
  createdBy: string | null;
  createdAt: string;
}

export interface Question {
  id: string;
  bankId: string;
  groupId: string | null;
  currentVersionId: string | null;
  currentVersion?: QuestionVersion | null;
  group?: QuestionGroup | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ImportBatchStatus =
  | 'uploading'
  | 'processing'
  | 'ready_for_review'
  | 'completed'
  | 'failed';

export type ImportFileStatus =
  | 'queued'
  | 'extracting'
  | 'ready_for_review'
  | 'approved'
  | 'failed';

export type ImportMergeStrategy = 'combined' | 'separate';

export interface ImportBatch {
  id: string;
  ownerId: string;
  targetBankId: string | null;
  mergeStrategy: ImportMergeStrategy;
  status: ImportBatchStatus;
  totalFiles: number;
  extractedCount: number;
  approvedCount: number;
  createdAt: string;
  expiresAt: string;
}

export interface ImportFile {
  id: string;
  batchId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  pageCount: number | null;
  status: ImportFileStatus;
  extractedCount: number;
  approvedCount: number;
  errorMessage: string | null;
  rawAssetKey: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
  page: number;
}

export interface ExtractedQuestionDraft {
  tempId: string;
  sourceFileId: string;
  sourcePage: number | null;
  groupTempId: string | null;
  stimulusMd: string | null;
  cropBbox: BoundingBox | null;
  cropAssetKey: string | null;
  type: QuestionType;
  stemMd: string;
  options: QuestionOption[];
  answerKey: AnswerKey | null;
  shortAnswerRules: ShortAnswerRules | null;
  explanationMd: string | null;
  difficulty: DifficultyLevel;
  subject: string | null;
  topic: string | null;
  marks: number;
  negativeMarks: number;
  extractionMode: ExtractionMode;
  confidence: number | null;
  warnings: string[];
}

// ============================================================================
// Optional AI Studio (BYOK + Local Ollama)
// ============================================================================

export type AIProviderId =
  | 'openai'
  | 'gemini'
  | 'anthropic'
  | 'groq'
  | 'openrouter'
  | 'custom_openai'
  | 'ollama';

export type AIKeyStorageMode =
  | 'ephemeral_cookie'
  | 'persistent_encrypted'
  | 'browser_local';

export interface AIConfigSummary {
  enabled: boolean;
  provider: AIProviderId | null;
  mode: AIKeyStorageMode | null;
  maskedHint: string | null;
  baseUrl: string | null;
  model: string | null;
  updatedAt: string | null;
}

export interface AIQualityIssue {
  code:
    | 'ambiguous_stem'
    | 'weak_distractor'
    | 'missing_answer_key'
    | 'duplicate_semantic'
    | 'formatting';
  severity: 'info' | 'warning' | 'error';
  message: string;
  suggestion?: string;
}

export interface AIInsightsSummary {
  headline: string;
  strengths: string[];
  focusTopics: Array<{
    topic: string;
    accuracyRate: number;
    recommendation: string;
  }>;
  generatedAt: string;
  provider: AIProviderId;
}

// ============================================================================
// Quizzes, Pools & Immutable Snapshots
// ============================================================================

export type QuizMode = 'live' | 'scheduled' | 'practice';

export type QuizAccessMode = 'open_guest' | 'passcode' | 'roster_verified';

export type ResultsReleaseMode =
  | 'immediate'
  | 'after_close'
  | 'manual_release';

export type QuizStatus = 'draft' | 'published' | 'active' | 'closed' | 'archived';

export interface QuizPoolConfig {
  poolGroup: string;
  label?: string;
  count: number;
  marksOverride?: number | null;
  negativeMarksOverride?: number | null;
}

export interface QuizConfig {
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  allowNavigation: boolean;
  allowMarkForReview: boolean;
  showCalculator: boolean;
  requireFullscreen: boolean;
  negativeMarkingFloorZero: boolean;
  partialCreditEnabled: boolean;
  lateJoinAllowed: boolean;
  profanityFilterEnabled: boolean;
  pools: QuizPoolConfig[];
}

export interface Quiz {
  id: string;
  creatorId: string;
  title: string;
  description: string | null;
  mode: QuizMode;
  joinCode: string;
  accessMode: QuizAccessMode;
  hasPasscode: boolean;
  config: QuizConfig;
  startsAt: string | null;
  endsAt: string | null;
  durationSec: number | null;
  resultsReleaseMode: ResultsReleaseMode;
  status: QuizStatus;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface QuizQuestionSnapshot {
  id: string;
  quizId: string;
  questionVersionId: string;
  orderIndex: number;
  poolGroup: string | null;
  marksOverride: number | null;
  negativeMarksOverride: number | null;
  snapshot: QuestionVersion;
}

export interface PublicQuizQuestion {
  questionVersionId: string;
  orderIndex: number;
  type: QuestionType;
  stemMd: string;
  stimulusMd: string | null;
  mediaAssetKey: string | null;
  cropAssetKey: string | null;
  options: QuestionOption[];
  marks: number;
  negativeMarks: number;
}

export interface QuizRosterEntry {
  id: string;
  quizId: string;
  identifier: string;
  displayName: string;
  maxAttempts: number;
}

// ============================================================================
// Attempts, Grading & Telemetry
// ============================================================================

export type AttemptStatus =
  | 'in_progress'
  | 'submitted'
  | 'timed_out'
  | 'regraded';

export type SubmittedAnswerValue =
  | { type: 'single_mcq'; optionId: string }
  | { type: 'multi_mcq'; optionIds: string[] }
  | { type: 'true_false'; value: boolean }
  | { type: 'short_answer'; text: string }
  | { type: 'numeric'; value: number; unit?: string | null };

export interface Attempt {
  id: string;
  quizId: string;
  userId: string | null;
  guestId: string | null;
  displayName: string;
  assignedQuestionIds: string[];
  optionOrders: Record<string, string[]>;
  startedAt: string;
  serverDeadlineAt: string | null;
  submittedAt: string | null;
  status: AttemptStatus;
  score: number | null;
  maxScore: number | null;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  regradedAt: string | null;
}

export interface AttemptAnswer {
  id: string;
  attemptId: string;
  questionVersionId: string;
  answer: SubmittedAnswerValue | null;
  isCorrect: boolean | null;
  awardedMarks: number | null;
  manualOverride: number | null;
  answeredAt: string;
}

export type ActivityEventType =
  | 'visibility_hidden'
  | 'visibility_visible'
  | 'fullscreen_exit'
  | 'offline_queued'
  | 'reconnected';

export interface ActivityLog {
  id: string;
  attemptId: string;
  eventType: ActivityEventType;
  durationMs: number | null;
  createdAt: string;
}

// ============================================================================
// Live Quiz Durable Object & WebSocket Protocol
// ============================================================================

export type LiveRoomStatus =
  | 'lobby'
  | 'question_active'
  | 'paused'
  | 'question_review'
  | 'ended';

export interface LiveParticipant {
  participantId: string;
  displayName: string;
  isBanned: boolean;
  isConnected: boolean;
  score: number;
  correctCount: number;
  totalTimeMs: number;
  joinedAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  participantId: string;
  displayName: string;
  score: number;
  correctCount: number;
  totalTimeMs: number;
}

export type LiveClientMessage =
  | {
      type: 'join';
      displayName: string;
      passcode?: string;
    }
  | {
      type: 'submit_answer';
      questionVersionId: string;
      answer: SubmittedAnswerValue;
      idempotencyKey: string;
    }
  | {
      type: 'ping';
      clientTimeMs: number;
    }
  | {
      type: 'host_start';
    }
  | {
      type: 'host_pause';
    }
  | {
      type: 'host_resume';
    }
  | {
      type: 'host_next';
    }
  | {
      type: 'host_reveal';
    }
  | {
      type: 'host_end';
    }
  | {
      type: 'host_kick';
      participantId: string;
    }
  | {
      type: 'host_ban';
      participantId: string;
    };

export type LiveServerMessage =
  | {
      type: 'room_state';
      quizId: string;
      status: LiveRoomStatus;
      currentIndex: number;
      totalQuestions: number;
      phaseDeadlineMs: number | null;
      pausedRemainingMs: number | null;
      serverNowMs: number;
      participantCount: number;
      selfParticipantId: string | null;
      isHost: boolean;
    }
  | {
      type: 'lobby_update';
      participants: Array<{
        participantId: string;
        displayName: string;
        isConnected: boolean;
      }>;
      participantCount: number;
    }
  | {
      type: 'question_push';
      currentIndex: number;
      totalQuestions: number;
      question: PublicQuizQuestion;
      phaseDeadlineMs: number;
      serverNowMs: number;
    }
  | {
      type: 'paused';
      pausedRemainingMs: number;
      serverNowMs: number;
    }
  | {
      type: 'resumed';
      phaseDeadlineMs: number;
      serverNowMs: number;
    }
  | {
      type: 'answer_ack';
      questionVersionId: string;
      idempotencyKey: string;
      accepted: boolean;
      serverNowMs: number;
    }
  | {
      type: 'question_review';
      questionVersionId: string;
      correctAnswer: AnswerKey | null;
      explanationMd: string | null;
      optionCounts: Record<string, number>;
      leaderboard: LeaderboardEntry[];
      selfRank: number | null;
      selfScore: number | null;
    }
  | {
      type: 'leaderboard_update';
      leaderboard: LeaderboardEntry[];
      selfRank: number | null;
      selfScore: number | null;
    }
  | {
      type: 'quiz_ended';
      leaderboard: LeaderboardEntry[];
      selfRank: number | null;
      selfScore: number | null;
      flushedAttemptId?: string | null;
    }
  | {
      type: 'kicked';
      banned: boolean;
      reason: string;
    }
  | {
      type: 'error';
      code: string;
      message: string;
    }
  | {
      type: 'pong';
      clientTimeMs: number;
      serverNowMs: number;
    };

// ============================================================================
// Analytics, Badges, Abuse Reports & Quota Telemetry
// ============================================================================

export type BadgeCode =
  | 'first_quiz_completed'
  | 'perfect_score'
  | 'streak_5'
  | 'speed_master'
  | 'bank_builder_50'
  | 'live_host_10';

export interface UserBadge {
  id: string;
  userId: string;
  badgeCode: BadgeCode;
  title: string;
  description: string;
  awardedAt: string;
  metadata?: Record<string, unknown> | null;
}

export interface QuestionAnalyticsItem {
  questionVersionId: string;
  stemPreview: string;
  servedCount: number;
  answeredCount: number;
  correctCount: number;
  accuracyRate: number;
  avgTimeMs: number | null;
}

export interface TopicBreakdownItem {
  subject: string | null;
  topic: string | null;
  attempted: number;
  correct: number;
  accuracyRate: number;
}

export interface QuizAnalyticsSummary {
  quizId: string;
  totalAttempts: number;
  completedAttempts: number;
  averageScore: number;
  medianScore: number;
  maxScore: number;
  averageDurationMs: number | null;
  questionStats: QuestionAnalyticsItem[];
  topicBreakdown: TopicBreakdownItem[];
}

export type AbuseReportTargetType = 'quiz' | 'question_bank' | 'user';

export type AbuseReportStatus =
  | 'open'
  | 'investigating'
  | 'resolved'
  | 'dismissed';

export interface AbuseReport {
  id: string;
  reporterUserId: string | null;
  targetType: AbuseReportTargetType;
  targetId: string;
  reason: string;
  details: string | null;
  status: AbuseReportStatus;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface QuotaTelemetry {
  d1RowsWrittenEstimate24h: number;
  d1DailyLimit: number;
  activeLiveRooms: number;
  storedBlobCount: number;
  storedBlobBytes: number;
  r2Enabled: boolean;
  updatedAt: string;
}
