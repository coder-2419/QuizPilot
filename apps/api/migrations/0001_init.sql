-- QuizPilot Initial D1 Schema (Milestone 1)
-- Covers identity/auth, optional encrypted BYOK config, universal import,
-- versioned question banks & groups, immutable quiz snapshots, attempts,
-- badges, abuse reports, and cardless asset blob storage.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- 1. Identity & Auth
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'creator' CHECK (role IN ('creator', 'participant', 'admin')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_accounts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('github', 'google')),
  provider_account_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (provider, provider_account_id)
);

CREATE INDEX IF NOT EXISTS idx_oauth_accounts_user ON oauth_accounts(user_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS magic_link_tokens (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  redirect_to TEXT,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_magic_links_email ON magic_link_tokens(email);

-- ---------------------------------------------------------------------------
-- 2. Optional AI Studio Persistent Encrypted Config
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ai_provider_configs (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  encrypted_api_key TEXT NOT NULL,
  key_hint TEXT NOT NULL,
  base_url TEXT,
  model TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- 3. Cardless Blob Storage (D1 fallback when R2 is not configured)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS asset_blobs (
  key TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  data BLOB NOT NULL,
  metadata_json TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_asset_blobs_expires ON asset_blobs(expires_at);

-- ---------------------------------------------------------------------------
-- 4. Question Banks, Universal Import, Groups & Versioned Questions
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS question_banks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  subject TEXT,
  is_public INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_question_banks_owner ON question_banks(owner_id);

CREATE TABLE IF NOT EXISTS import_batches (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_bank_id TEXT REFERENCES question_banks(id) ON DELETE SET NULL,
  merge_strategy TEXT NOT NULL DEFAULT 'combined' CHECK (merge_strategy IN ('combined', 'separate')),
  status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'processing', 'ready_for_review', 'completed', 'failed')),
  total_files INTEGER NOT NULL DEFAULT 0,
  extracted_count INTEGER NOT NULL DEFAULT 0,
  approved_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_import_batches_owner ON import_batches(owner_id);

CREATE TABLE IF NOT EXISTS import_files (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  page_count INTEGER,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'extracting', 'ready_for_review', 'approved', 'failed')),
  extracted_count INTEGER NOT NULL DEFAULT 0,
  approved_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  raw_asset_key TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_import_files_batch ON import_files(batch_id);

CREATE TABLE IF NOT EXISTS question_groups (
  id TEXT PRIMARY KEY,
  bank_id TEXT NOT NULL REFERENCES question_banks(id) ON DELETE CASCADE,
  title TEXT,
  stimulus_md TEXT NOT NULL,
  media_asset_key TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_question_groups_bank ON question_groups(bank_id);

CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  bank_id TEXT NOT NULL REFERENCES question_banks(id) ON DELETE CASCADE,
  group_id TEXT REFERENCES question_groups(id) ON DELETE SET NULL,
  current_version_id TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_questions_bank_active ON questions(bank_id, deleted_at);

CREATE TABLE IF NOT EXISTS question_versions (
  id TEXT PRIMARY KEY,
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  version_num INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('single_mcq', 'multi_mcq', 'true_false', 'short_answer', 'numeric')),
  stem_md TEXT NOT NULL,
  options_json TEXT NOT NULL DEFAULT '[]',
  answer_key_json TEXT,
  short_answer_rules_json TEXT,
  explanation_md TEXT,
  difficulty TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
  subject TEXT,
  topic TEXT,
  tags_json TEXT NOT NULL DEFAULT '[]',
  marks REAL NOT NULL DEFAULT 1,
  negative_marks REAL NOT NULL DEFAULT 0,
  source_file_id TEXT REFERENCES import_files(id) ON DELETE SET NULL,
  source_page INTEGER,
  crop_asset_key TEXT,
  extraction_mode TEXT NOT NULL DEFAULT 'manual' CHECK (extraction_mode IN ('exact', 'ai_generated', 'manual')),
  review_status TEXT NOT NULL DEFAULT 'approved' CHECK (review_status IN ('pending', 'approved', 'rejected')),
  confidence REAL,
  warnings_json TEXT NOT NULL DEFAULT '[]',
  content_hash TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  UNIQUE (question_id, version_num)
);

CREATE INDEX IF NOT EXISTS idx_question_versions_question ON question_versions(question_id);
CREATE INDEX IF NOT EXISTS idx_question_versions_hash ON question_versions(content_hash);
CREATE INDEX IF NOT EXISTS idx_question_versions_filter ON question_versions(subject, topic, difficulty, type);

-- ---------------------------------------------------------------------------
-- 5. Quizzes & Immutable Snapshots
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS quizzes (
  id TEXT PRIMARY KEY,
  creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'scheduled', 'practice')),
  join_code TEXT NOT NULL UNIQUE,
  passcode_hash TEXT,
  access_mode TEXT NOT NULL DEFAULT 'open_guest' CHECK (access_mode IN ('open_guest', 'passcode', 'roster_verified')),
  config_json TEXT NOT NULL,
  starts_at TEXT,
  ends_at TEXT,
  duration_sec INTEGER,
  results_release_mode TEXT NOT NULL DEFAULT 'immediate' CHECK (results_release_mode IN ('immediate', 'after_close', 'manual_release')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'active', 'closed', 'archived')),
  published_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_quizzes_creator ON quizzes(creator_id);
CREATE INDEX IF NOT EXISTS idx_quizzes_join_code ON quizzes(join_code);

CREATE TABLE IF NOT EXISTS quiz_questions (
  id TEXT PRIMARY KEY,
  quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  question_version_id TEXT NOT NULL REFERENCES question_versions(id),
  order_index INTEGER NOT NULL,
  pool_group TEXT,
  marks_override REAL,
  negative_marks_override REAL,
  snapshot_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_quiz_questions_quiz ON quiz_questions(quiz_id, order_index);

CREATE TABLE IF NOT EXISTS quiz_roster (
  id TEXT PRIMARY KEY,
  quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  identifier TEXT NOT NULL,
  display_name TEXT NOT NULL,
  max_attempts INTEGER NOT NULL DEFAULT 1,
  UNIQUE (quiz_id, identifier)
);

-- ---------------------------------------------------------------------------
-- 6. Attempts, Answers & Telemetry
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY,
  quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  guest_id TEXT,
  display_name TEXT NOT NULL,
  assigned_questions_json TEXT NOT NULL,
  option_orders_json TEXT NOT NULL DEFAULT '{}',
  started_at TEXT NOT NULL,
  server_deadline_at TEXT,
  submitted_at TEXT,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted', 'timed_out', 'regraded')),
  score REAL,
  max_score REAL,
  correct_count INTEGER NOT NULL DEFAULT 0,
  incorrect_count INTEGER NOT NULL DEFAULT 0,
  unanswered_count INTEGER NOT NULL DEFAULT 0,
  regraded_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_attempts_quiz_user ON attempts(quiz_id, user_id);
CREATE INDEX IF NOT EXISTS idx_attempts_quiz_guest ON attempts(quiz_id, guest_id);

CREATE TABLE IF NOT EXISTS attempt_answers (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  question_version_id TEXT NOT NULL,
  answer_json TEXT,
  is_correct INTEGER,
  awarded_marks REAL,
  manual_override REAL,
  answered_at TEXT NOT NULL,
  UNIQUE (attempt_id, question_version_id)
);

CREATE INDEX IF NOT EXISTS idx_attempt_answers_attempt ON attempt_answers(attempt_id);

CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  duration_ms INTEGER,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_attempt ON activity_logs(attempt_id);

-- ---------------------------------------------------------------------------
-- 7. Gamification & Moderation
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS user_badges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge_code TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  metadata_json TEXT,
  awarded_at TEXT NOT NULL,
  UNIQUE (user_id, badge_code)
);

CREATE TABLE IF NOT EXISTS abuse_reports (
  id TEXT PRIMARY KEY,
  reporter_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('quiz', 'question_bank', 'user')),
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'investigating', 'resolved', 'dismissed')),
  resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  resolved_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_abuse_reports_status ON abuse_reports(status);
