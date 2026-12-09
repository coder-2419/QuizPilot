import type { SessionActor } from '@quizpilot/shared';

export interface Bindings {
  DB: D1Database;
  LIVE_QUIZ_ROOM: DurableObjectNamespace;
  ASSETS?: Fetcher;
  ASSETS_BUCKET?: R2Bucket;
  ENVIRONMENT: string;
  APP_ORIGIN?: string;
  SESSION_SECRET?: string;
  AI_ENCRYPTION_KEY?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
}

export interface Variables {
  actor: SessionActor | null;
  requestId: string;
}

export interface AppEnv {
  Bindings: Bindings;
  Variables: Variables;
}
