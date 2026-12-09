import type { z } from 'zod';
import type {
  AIConnectionTestResult,
  AIProviderAdapter,
  AIProviderCapabilities,
  AIProviderId,
  AIProviderRuntimeConfig,
  AIStructuredCompletionRequest,
  AIStructuredCompletionResult,
} from '@quizpilot/shared';
import {
  composeUserMessage,
  extractJsonCandidate,
  parseAIStructuredJson,
} from '@quizpilot/shared/ai-prompts';
import type { Bindings } from '../env.js';
import { fromBase64Url, getSessionSecret, toBase64Url } from '../lib/crypto.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const AI_BYOK_COOKIE_NAME = 'qp_ai_byok';
export const AI_BYOK_COOKIE_TTL_SECONDS = 60 * 60 * 24; // 24 hours

export class AIProxyError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number = 400
  ) {
    super(message);
    this.name = 'AIProxyError';
  }
}

// ============================================================================
// SSRF Guard for Custom OpenAI-Compatible Base URLs
// ============================================================================

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'host.docker.internal',
  'gateway.docker.internal',
  'kubernetes.default',
  'kubernetes.default.svc',
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.localdomain',
  '.arpa',
  '.home.arpa',
];

function isBlockedIPv4Octets(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  // 0.0.0.0/8 (this network)
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC1918)
  if (a === 10) return true;
  // 100.64.0.0/10 (CGNAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local & cloud metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC1918)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 0) return true;
  // 192.168.0.0/16 (RFC1918)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (benchmarking)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved/broadcast)
  if (a >= 224) return true;

  return false;
}

function parseIpv4Dotted(host: string): [number, number, number, number] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith('0')) {
      // Reject octal-ambiguous dotted segments like 0177.0.0.1
      return null;
    }
    const val = Number(part);
    if (val < 0 || val > 255) return null;
    nums.push(val);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function parseIpv6Hextets(rawIpv6: string): number[] | null {
  const withoutZone = rawIpv6.split('%')[0] ?? '';
  if (!withoutZone || rawIpv6.includes('%')) {
    return null;
  }

  const doubleColonParts = withoutZone.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSegmentList = (segStr: string): number[] | null => {
    if (!segStr) return [];
    const tokens = segStr.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      if (token.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const ipv4 = parseIpv4Dotted(token);
        if (!ipv4) return null;
        out.push((ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(token)) return null;
        out.push(Number.parseInt(token, 16));
      }
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegmentList(doubleColonParts[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSegmentList(doubleColonParts[0]!);
  const right = parseSegmentList(doubleColonParts[1]!);
  if (!left || !right) return null;

  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIPv6(rawHost: string): boolean {
  const hextets = parseIpv6Hextets(rawHost);
  if (!hextets) {
    // Any unparseable IPv6-like literal is rejected safely.
    return true;
  }

  const h0 = hextets[0]!;
  const h1 = hextets[1]!;
  const h2 = hextets[2]!;
  const h3 = hextets[3]!;
  const h4 = hextets[4]!;
  const h5 = hextets[5]!;
  const h6 = hextets[6]!;
  const h7 = hextets[7]!;

  // :: (unspecified) and ::1 (loopback)
  const firstSixZero = h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0;
  if (firstSixZero && h6 === 0 && (h7 === 0 || h7 === 1)) {
    return true;
  }

  // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96
  if (
    (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) ||
    (firstSixZero && (h6 !== 0 || h7 > 1))
  ) {
    const a = (h6 >> 8) & 0xff;
    const b = h6 & 0xff;
    const c = (h7 >> 8) & 0xff;
    const d = h7 & 0xff;
    if (isBlockedIPv4Octets(a, b, c, d)) {
      return true;
    }
  }

  // NAT64 well-known prefix 64:ff9b::/96 (check embedded IPv4)
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    const a = (h6 >> 8) & 0xff;
    const b = h6 & 0xff;
    const c = (h7 >> 8) & 0xff;
    const d = h7 & 0xff;
    if (isBlockedIPv4Octets(a, b, c, d)) {
      return true;
    }
  }

  // fc00::/7 Unique Local IPv6 (fc00..fdff)
  if ((h0 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 Link-local IPv6
  if ((h0 & 0xffc0) === 0xfe80) return true;
  // fec0::/10 Deprecated site-local
  if ((h0 & 0xffc0) === 0xfec0) return true;
  // ff00::/8 Multicast
  if ((h0 & 0xff00) === 0xff00) return true;

  return false;
}

export function validateCustomBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new AIProxyError('INVALID_BASE_URL', 'Custom baseUrl is required.', 400);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AIProxyError('INVALID_BASE_URL', 'Custom baseUrl must be a valid URL.', 400);
  }

  if (parsed.username || parsed.password) {
    throw new AIProxyError(
      'SSRF_BLOCKED',
      'Custom baseUrl must not include embedded credentials.',
      400
    );
  }

  const rawHost = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const unwrappedHost =
    rawHost.startsWith('[') && rawHost.endsWith(']')
      ? rawHost.slice(1, -1)
      : rawHost;

  if (!unwrappedHost) {
    throw new AIProxyError('INVALID_BASE_URL', 'Custom baseUrl hostname is missing.', 400);
  }

  if (BLOCKED_HOSTNAMES.has(unwrappedHost)) {
    throw new AIProxyError(
      'SSRF_BLOCKED',
      'Custom baseUrl cannot target localhost, loopback, or metadata hosts.',
      400
    );
  }

  for (const suffix of BLOCKED_HOSTNAME_SUFFIXES) {
    if (unwrappedHost.endsWith(suffix)) {
      throw new AIProxyError(
        'SSRF_BLOCKED',
        `Custom baseUrl cannot target internal/local domain "${suffix}".`,
        400
      );
    }
  }

  // Reject IPv6 addresses that are loopback/ULA/link-local/mapped-private.
  if (unwrappedHost.includes(':')) {
    if (isBlockedIPv6(unwrappedHost)) {
      throw new AIProxyError(
        'SSRF_BLOCKED',
        'Custom baseUrl cannot target loopback, private, link-local, or ULA IPv6 addresses.',
        400
      );
    }
  } else {
    // Reject single-integer, hex, or octal IPv4 obfuscations (e.g. 2130706433, 0x7f000001, 0177.0.0.1).
    if (
      /^\d+$/.test(unwrappedHost) ||
      /^0x[0-9a-f]+$/i.test(unwrappedHost) ||
      unwrappedHost.split('.').some((seg) => /^0\d+/.test(seg) || /^0x/i.test(seg))
    ) {
      throw new AIProxyError(
        'SSRF_BLOCKED',
        'Custom baseUrl cannot use obfuscated numeric or hex IP hostnames.',
        400
      );
    }

    const ipv4 = parseIpv4Dotted(unwrappedHost);
    if (ipv4) {
      if (isBlockedIPv4Octets(ipv4[0], ipv4[1], ipv4[2], ipv4[3])) {
        throw new AIProxyError(
          'SSRF_BLOCKED',
          'Custom baseUrl cannot target loopback, private, link-local, or metadata IPv4 ranges.',
          400
        );
      }
    } else if (!unwrappedHost.includes('.')) {
      throw new AIProxyError(
        'SSRF_BLOCKED',
        'Custom baseUrl must use a fully qualified public domain name.',
        400
      );
    }
  }

  if (parsed.protocol !== 'https:') {
    throw new AIProxyError(
      'SSRF_BLOCKED',
      'Custom baseUrl must use HTTPS.',
      400
    );
  }

  if (parsed.search || parsed.hash) {
    throw new AIProxyError(
      'INVALID_BASE_URL',
      'Custom baseUrl must not contain query parameters or fragments.',
      400
    );
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${normalizedPath}`;
}

// ============================================================================
// AES-GCM Encryption & API Key Masking
// ============================================================================

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (trimmed.length >= 12) {
    return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`;
  }
  if (trimmed.length >= 6) {
    return `••••${trimmed.slice(-2)}`;
  }
  return '••••';
}

export function getAIEncryptionSecret(
  env: Pick<Bindings, 'AI_ENCRYPTION_KEY' | 'SESSION_SECRET' | 'ENVIRONMENT'>
): string {
  const configured = env.AI_ENCRYPTION_KEY?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  return getSessionSecret(env);
}

async function deriveAesGcmKey(
  env: Pick<Bindings, 'AI_ENCRYPTION_KEY' | 'SESSION_SECRET' | 'ENVIRONMENT'>
): Promise<CryptoKey> {
  const secret = getAIEncryptionSecret(env);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`quizpilot-ai-byok-aesgcm-v1:${secret}`)
  );
  return crypto.subtle.importKey(
    'raw',
    digest,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptAISecret(
  env: Pick<Bindings, 'AI_ENCRYPTION_KEY' | 'SESSION_SECRET' | 'ENVIRONMENT'>,
  plaintext: string,
  aad: string
): Promise<string> {
  const key = await deriveAesGcmKey(env);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);

  const cipherBuffer = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: encoder.encode(aad),
    },
    key,
    encoder.encode(plaintext)
  );

  return `v1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(cipherBuffer))}`;
}

export async function decryptAISecret(
  env: Pick<Bindings, 'AI_ENCRYPTION_KEY' | 'SESSION_SECRET' | 'ENVIRONMENT'>,
  ciphertextToken: string,
  aad: string
): Promise<string | null> {
  const parts = ciphertextToken.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') {
    return null;
  }

  try {
    const iv = fromBase64Url(parts[1]!);
    const cipherBytes = fromBase64Url(parts[2]!);
    if (iv.byteLength !== 12 || cipherBytes.byteLength === 0) {
      return null;
    }

    const key = await deriveAesGcmKey(env);
    const plainBuffer = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv as BufferSource,
        additionalData: encoder.encode(aad),
      },
      key,
      cipherBytes as BufferSource
    );
    return decoder.decode(plainBuffer);
  } catch {
    return null;
  }
}

export interface EphemeralAICookiePayload {
  v: 1;
  uid: string;
  provider: Exclude<AIProviderId, 'ollama'>;
  apiKey: string;
  keyHint: string;
  baseUrl: string | null;
  model: string;
  updatedAt: string;
  exp: number;
}

// ============================================================================
// Provider Endpoints, Capabilities & Proxy Adapter
// ============================================================================

const PROVIDER_DEFAULT_URLS: Record<
  Exclude<AIProviderId, 'custom_openai' | 'ollama'>,
  string
> = {
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  anthropic: 'https://api.anthropic.com/v1',
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};

const PROVIDER_CAPABILITIES: Record<AIProviderId, AIProviderCapabilities> = {
  openai: { supportsVision: true, supportsJsonSchema: true, maxContextTokens: 128_000 },
  gemini: { supportsVision: true, supportsJsonSchema: true, maxContextTokens: 1_000_000 },
  anthropic: { supportsVision: true, supportsJsonSchema: false, maxContextTokens: 200_000 },
  groq: { supportsVision: false, supportsJsonSchema: false, maxContextTokens: 128_000 },
  openrouter: { supportsVision: true, supportsJsonSchema: false, maxContextTokens: 128_000 },
  custom_openai: { supportsVision: false, supportsJsonSchema: false, maxContextTokens: 32_768 },
  ollama: { supportsVision: true, supportsJsonSchema: false, maxContextTokens: 32_768 },
};

export function sanitizeProviderError(raw: string, apiKey?: string): string {
  let clean = raw;
  if (apiKey && apiKey.trim().length > 0) {
    clean = clean.split(apiKey.trim()).join('[REDACTED]');
  }
  clean = clean
    .replace(/Bearer\s+[A-Za-z0-9._\-+=/]+/gi, 'Bearer [REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-[REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{12,}/g, 'AIza[REDACTED]');
  return clean.slice(0, 400);
}

function resolveEndpoint(
  providerId: AIProviderId,
  config: AIProviderRuntimeConfig
): string {
  if (providerId === 'ollama') {
    throw new AIProxyError(
      'OLLAMA_BROWSER_ONLY',
      'Local Ollama connects directly from your browser to http://localhost:11434 and cannot be proxied through the cloud API.',
      400
    );
  }

  if (providerId === 'custom_openai') {
    if (!config.baseUrl) {
      throw new AIProxyError(
        'INVALID_BASE_URL',
        'A public HTTPS baseUrl is required for custom_openai providers.',
        400
      );
    }
    return validateCustomBaseUrl(config.baseUrl);
  }

  if (config.baseUrl?.trim()) {
    return validateCustomBaseUrl(config.baseUrl);
  }

  return PROVIDER_DEFAULT_URLS[providerId];
}

function buildSystemPromptWithSchema(request: AIStructuredCompletionRequest): string {
  return [
    request.systemPrompt,
    `Required JSON Schema (${request.jsonSchemaName}): ${JSON.stringify(request.jsonSchema)}`,
  ].join('\n\n');
}

function extractErrorMessageFromBody(
  bodyText: string,
  status: number,
  apiKey?: string
): string {
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { message?: string } | string;
      message?: string;
    };
    const msg =
      typeof parsed.error === 'string'
        ? parsed.error
        : parsed.error?.message ?? parsed.message ?? `Upstream status ${status}`;
    return sanitizeProviderError(msg, apiKey);
  } catch {
    return sanitizeProviderError(bodyText || `Upstream HTTP ${status}`, apiKey);
  }
}

export function createAIProviderAdapter(
  providerId: AIProviderId,
  fetchImpl?: typeof fetch
): AIProviderAdapter {
  const getFetcher = (): typeof fetch => fetchImpl ?? globalThis.fetch;
  const capabilities = PROVIDER_CAPABILITIES[providerId];

  return {
    providerId,
    capabilities,

    async testConnection(
      config: AIProviderRuntimeConfig
    ): Promise<AIConnectionTestResult> {
      const started = Date.now();
      let baseUrl: string;
      try {
        baseUrl = resolveEndpoint(providerId, config);
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          models: [],
          error: err instanceof Error ? err.message : 'Invalid provider configuration.',
        };
      }

      const apiKey = config.apiKey?.trim();
      if (!apiKey) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          models: [],
          error: 'API key is required to test cloud provider connectivity.',
        };
      }

      const signal = AbortSignal.timeout(config.timeoutMs ?? 15_000);
      const fetcher = getFetcher();

      try {
        let url = `${baseUrl}/models`;
        const headers: Record<string, string> = {
          Accept: 'application/json',
        };

        if (providerId === 'gemini') {
          headers['x-goog-api-key'] = apiKey;
        } else if (providerId === 'anthropic') {
          headers['x-api-key'] = apiKey;
          headers['anthropic-version'] = '2023-06-01';
        } else {
          headers.Authorization = `Bearer ${apiKey}`;
          if (providerId === 'openrouter') {
            headers['X-Title'] = 'QuizPilot';
          }
        }

        const res = await fetcher(url, {
          method: 'GET',
          headers,
          redirect: 'error',
          signal,
        });

        const latencyMs = Date.now() - started;
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          return {
            ok: false,
            latencyMs,
            models: [],
            error: extractErrorMessageFromBody(text, res.status, apiKey),
          };
        }

        const payload = (await res.json()) as {
          data?: Array<{ id?: string }>;
          models?: Array<{ name?: string }>;
        };
        const models =
          providerId === 'gemini'
            ? (payload.models ?? [])
                .map((m) => (m.name ?? '').replace(/^models\//, ''))
                .filter(Boolean)
            : (payload.data ?? []).map((m) => m.id ?? '').filter(Boolean);

        return {
          ok: true,
          latencyMs,
          models: models.slice(0, 50),
        };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          models: [],
          error: sanitizeProviderError(
            err instanceof Error ? err.message : 'Connection failed.',
            apiKey
          ),
        };
      }
    },

    async generateStructured<T>(
      request: AIStructuredCompletionRequest,
      config: AIProviderRuntimeConfig
    ): Promise<AIStructuredCompletionResult<T>> {
      const baseUrl = resolveEndpoint(providerId, config);
      const apiKey = config.apiKey?.trim();
      if (!apiKey) {
        throw new AIProxyError('API_KEY_REQUIRED', 'API key is required.', 400);
      }

      const fetcher = getFetcher();
      const signal = AbortSignal.timeout(config.timeoutMs ?? 25_000);
      const systemPrompt = buildSystemPromptWithSchema(request);
      const userPrompt = composeUserMessage(request);
      const temperature = request.temperature ?? 0.2;
      const maxOutputTokens = request.maxOutputTokens ?? 2048;

      let url: string;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      let body: Record<string, unknown>;

      if (providerId === 'gemini') {
        url = `${baseUrl}/models/${encodeURIComponent(config.model)}:generateContent`;
        headers['x-goog-api-key'] = apiKey;
        body = {
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature,
            maxOutputTokens,
            responseMimeType: 'application/json',
          },
        };
      } else if (providerId === 'anthropic') {
        url = `${baseUrl}/messages`;
        headers['x-api-key'] = apiKey;
        headers['anthropic-version'] = '2023-06-01';
        body = {
          model: config.model,
          max_tokens: maxOutputTokens,
          temperature,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        };
      } else {
        url = `${baseUrl}/chat/completions`;
        headers.Authorization = `Bearer ${apiKey}`;
        if (providerId === 'openrouter') {
          headers['X-Title'] = 'QuizPilot';
        }
        body = {
          model: config.model,
          temperature,
          max_tokens: maxOutputTokens,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          response_format:
            providerId === 'openai'
              ? {
                  type: 'json_schema',
                  json_schema: {
                    name: request.jsonSchemaName,
                    strict: false,
                    schema: request.jsonSchema,
                  },
                }
              : { type: 'json_object' },
        };
      }

      let response: Response;
      try {
        response = await fetcher(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          redirect: 'error',
          signal,
        });
      } catch (err) {
        throw new AIProxyError(
          'AI_UPSTREAM_ERROR',
          sanitizeProviderError(
            err instanceof Error ? err.message : 'Failed to reach AI provider.',
            apiKey
          ),
          502
        );
      }

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        throw new AIProxyError(
          'AI_UPSTREAM_ERROR',
          extractErrorMessageFromBody(errText, response.status, apiKey),
          response.status >= 400 && response.status < 500 ? 400 : 502
        );
      }

      const payload = (await response.json()) as Record<string, unknown>;
      let rawText = '';
      let usage: { inputTokens: number; outputTokens: number } | null = null;

      if (providerId === 'gemini') {
        const candidates = payload.candidates as
          | Array<{ content?: { parts?: Array<{ text?: string }> } }>
          | undefined;
        rawText =
          candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
        const meta = payload.usageMetadata as
          | { promptTokenCount?: number; candidatesTokenCount?: number }
          | undefined;
        if (meta) {
          usage = {
            inputTokens: meta.promptTokenCount ?? 0,
            outputTokens: meta.candidatesTokenCount ?? 0,
          };
        }
      } else if (providerId === 'anthropic') {
        const content = payload.content as
          | Array<{ type?: string; text?: string }>
          | undefined;
        rawText = (content ?? [])
          .filter((block) => block.type === 'text')
          .map((block) => block.text ?? '')
          .join('');
        const u = payload.usage as
          | { input_tokens?: number; output_tokens?: number }
          | undefined;
        if (u) {
          usage = {
            inputTokens: u.input_tokens ?? 0,
            outputTokens: u.output_tokens ?? 0,
          };
        }
      } else {
        const choices = payload.choices as
          | Array<{ message?: { content?: string | Array<{ text?: string }> } }>
          | undefined;
        const contentVal = choices?.[0]?.message?.content;
        if (typeof contentVal === 'string') {
          rawText = contentVal;
        } else if (Array.isArray(contentVal)) {
          rawText = contentVal.map((part) => part.text ?? '').join('');
        }
        const u = payload.usage as
          | { prompt_tokens?: number; completion_tokens?: number }
          | undefined;
        if (u) {
          usage = {
            inputTokens: u.prompt_tokens ?? 0,
            outputTokens: u.completion_tokens ?? 0,
          };
        }
      }

      const candidateJson = extractJsonCandidate(rawText);
      if (!candidateJson) {
        throw new AIProxyError(
          'MALFORMED_AI_RESPONSE',
          'AI provider returned an empty structured response.',
          502
        );
      }

      let parsedData: unknown;
      try {
        parsedData = JSON.parse(candidateJson);
      } catch {
        throw new AIProxyError(
          'MALFORMED_AI_RESPONSE',
          'AI provider returned malformed JSON that could not be parsed.',
          502
        );
      }

      return {
        data: parsedData as T,
        rawText,
        usage,
        model: config.model,
        provider: providerId,
      };
    },
  };
}

export async function generateValidatedStructured<T>(
  adapter: AIProviderAdapter,
  request: AIStructuredCompletionRequest,
  config: AIProviderRuntimeConfig,
  schema: z.ZodType<T>
): Promise<AIStructuredCompletionResult<T>> {
  const result = await adapter.generateStructured<unknown>(request, config);
  const validated = parseAIStructuredJson(result.rawText, schema);
  if (!validated.ok) {
    throw new AIProxyError('MALFORMED_AI_RESPONSE', validated.error, 502);
  }
  return {
    ...result,
    data: validated.data,
  };
}
