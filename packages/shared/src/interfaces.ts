import type {
  AIProviderId,
  AuthProvider,
  UserRole,
} from './types.js';

// ============================================================================
// Storage Adapter (Cardless D1/Local Blobs + Optional Cloudflare R2)
// ============================================================================

export interface StoragePutOptions {
  contentType: string;
  expiresAt?: string | null;
  metadata?: Record<string, string>;
}

export interface StorageObjectMetadata {
  key: string;
  contentType: string;
  sizeBytes: number;
  expiresAt: string | null;
  createdAt: string;
}

export interface StorageObjectResult {
  metadata: StorageObjectMetadata;
  data: Uint8Array;
}

export interface StorageAdapter {
  readonly backend: 'd1' | 'r2' | 'memory';
  putObject(
    key: string,
    data: Uint8Array | ArrayBuffer,
    options: StoragePutOptions
  ): Promise<StorageObjectMetadata>;
  getObject(key: string): Promise<StorageObjectResult | null>;
  deleteObject(key: string): Promise<void>;
  purgeExpired(nowIso?: string): Promise<number>;
}

// ============================================================================
// AI Provider Adapter (Optional BYOK Cloud Proxy + Local Ollama)
// ============================================================================

export interface AIProviderRuntimeConfig {
  provider: AIProviderId;
  apiKey?: string;
  baseUrl?: string;
  model: string;
  timeoutMs?: number;
}

export interface AIProviderCapabilities {
  supportsVision: boolean;
  supportsJsonSchema: boolean;
  maxContextTokens: number;
}

export interface AIStructuredCompletionRequest {
  systemPrompt: string;
  userPrompt: string;
  untrustedContextBlocks?: string[];
  jsonSchemaName: string;
  jsonSchema: Record<string, unknown>;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface AIStructuredCompletionResult<T> {
  data: T;
  rawText: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
  } | null;
  model: string;
  provider: AIProviderId;
}

export interface AIConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  models: string[];
  error?: string;
}

export interface AIProviderAdapter {
  readonly providerId: AIProviderId;
  readonly capabilities: AIProviderCapabilities;
  testConnection(
    config: AIProviderRuntimeConfig
  ): Promise<AIConnectionTestResult>;
  generateStructured<T>(
    request: AIStructuredCompletionRequest,
    config: AIProviderRuntimeConfig
  ): Promise<AIStructuredCompletionResult<T>>;
}

// ============================================================================
// Auth & Email Delivery Adapters
// ============================================================================

export interface OAuthUserProfile {
  provider: Extract<AuthProvider, 'github' | 'google'>;
  providerAccountId: string;
  email: string;
  name: string;
  avatarUrl: string | null;
}

export interface AuthAdapter {
  verifyLocalDevLogin?(email: string, role?: UserRole): Promise<OAuthUserProfile | null>;
  exchangeOAuthCode?(
    provider: Extract<AuthProvider, 'github' | 'google'>,
    code: string,
    redirectUri: string
  ): Promise<OAuthUserProfile>;
}

export interface MagicLinkEmailPayload {
  to: string;
  loginUrl: string;
  expiresInMinutes: number;
}

export interface EmailAdapter {
  sendMagicLink(payload: MagicLinkEmailPayload): Promise<{ delivered: boolean; previewUrl?: string }>;
}
