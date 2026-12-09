import type { z } from 'zod';
import type {
  AIStructuredCompletionRequest,
  AIStructuredCompletionResult,
} from '@quizpilot/shared';
import {
  composeUserMessage,
  parseAIStructuredJson,
} from '@quizpilot/shared/ai-prompts';

export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';

export class OllamaClientError extends Error {
  constructor(
    public readonly code:
      | 'INVALID_URL'
      | 'CORS_OR_UNREACHABLE'
      | 'HTTP_ERROR'
      | 'MALFORMED_AI_RESPONSE',
    message: string,
    public readonly corsLikelyBlocked = false
  ) {
    super(message);
    this.name = 'OllamaClientError';
  }
}

export interface OllamaConnectionResult {
  ok: boolean;
  baseUrl: string;
  latencyMs: number;
  models: string[];
  corsLikelyBlocked?: boolean;
  error?: string;
}

export interface OllamaCorsGuide {
  origin: string;
  envVar: string;
  commands: Array<{ platform: string; command: string }>;
  note: string;
}

export function normalizeOllamaBaseUrl(raw?: string | null): string {
  const candidate = (raw ?? '').trim() || DEFAULT_OLLAMA_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new OllamaClientError(
      'INVALID_URL',
      'Ollama URL must be a valid URL (for example, http://localhost:11434).'
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new OllamaClientError(
      'INVALID_URL',
      'Ollama URL must use http:// or https://.'
    );
  }

  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function getOllamaCorsInstructions(explicitOrigin?: string): OllamaCorsGuide {
  const origin =
    explicitOrigin?.trim() ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:5173');

  return {
    origin,
    envVar: 'OLLAMA_ORIGINS',
    commands: [
      {
        platform: 'Windows (PowerShell)',
        command: `$env:OLLAMA_ORIGINS="${origin}"; ollama serve`,
      },
      {
        platform: 'macOS (Terminal)',
        command: `launchctl setenv OLLAMA_ORIGINS "${origin}" && ollama serve`,
      },
      {
        platform: 'Linux (Shell)',
        command: `OLLAMA_ORIGINS="${origin}" ollama serve`,
      },
    ],
    note: `Browser security blocks requests from ${origin} to http://localhost:11434 unless OLLAMA_ORIGINS includes ${origin}. Restart Ollama after setting the environment variable.`,
  };
}

export async function testOllamaConnection(
  baseUrl?: string | null,
  timeoutMs = 5000
): Promise<OllamaConnectionResult> {
  const started = Date.now();
  let normalized: string;
  try {
    normalized = normalizeOllamaBaseUrl(baseUrl);
  } catch (err) {
    return {
      ok: false,
      baseUrl: (baseUrl ?? '').trim() || DEFAULT_OLLAMA_BASE_URL,
      latencyMs: Date.now() - started,
      models: [],
      error: err instanceof Error ? err.message : 'Invalid Ollama URL.',
    };
  }

  try {
    const response = await fetch(`${normalized}/api/tags`, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });

    const latencyMs = Date.now() - started;
    if (!response.ok) {
      return {
        ok: false,
        baseUrl: normalized,
        latencyMs,
        models: [],
        error: `Ollama returned HTTP ${response.status} from /api/tags.`,
      };
    }

    const payload = (await response.json()) as {
      models?: Array<{ name?: string; model?: string }>;
    };
    const models = (payload.models ?? [])
      .map((m) => m.name ?? m.model ?? '')
      .filter(Boolean);

    return {
      ok: true,
      baseUrl: normalized,
      latencyMs,
      models,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const isNetworkOrCors =
      err instanceof TypeError ||
      (err instanceof Error &&
        /fetch|network|cors/i.test(err.message));

    return {
      ok: false,
      baseUrl: normalized,
      latencyMs,
      models: [],
      corsLikelyBlocked: isNetworkOrCors,
      error: isNetworkOrCors
        ? `Could not reach ${normalized} from the browser. Ensure Ollama is running locally and OLLAMA_ORIGINS allows this site.`
        : err instanceof Error
          ? err.message
          : 'Failed to connect to Ollama.',
    };
  }
}

export async function generateOllamaStructured<T>(
  request: AIStructuredCompletionRequest,
  schema: z.ZodType<T>,
  config: { baseUrl?: string | null; model: string; timeoutMs?: number }
): Promise<AIStructuredCompletionResult<T>> {
  const baseUrl = normalizeOllamaBaseUrl(config.baseUrl);
  const model = config.model.trim();
  if (!model) {
    throw new OllamaClientError(
      'INVALID_URL',
      'Select or enter an installed Ollama model name.'
    );
  }

  const systemPrompt = [
    request.systemPrompt,
    `Required JSON Schema (${request.jsonSchemaName}): ${JSON.stringify(request.jsonSchema)}`,
  ].join('\n\n');

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        format: 'json',
        options: {
          temperature: request.temperature ?? 0.2,
          num_predict: request.maxOutputTokens ?? 2048,
        },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: composeUserMessage(request) },
        ],
      }),
      signal: AbortSignal.timeout(config.timeoutMs ?? 60_000),
    });
  } catch (err) {
    const isNetworkOrCors =
      err instanceof TypeError ||
      (err instanceof Error && /fetch|network|cors/i.test(err.message));
    throw new OllamaClientError(
      'CORS_OR_UNREACHABLE',
      isNetworkOrCors
        ? `Browser request to ${baseUrl}/api/chat failed. Check that Ollama is running and OLLAMA_ORIGINS permits this origin.`
        : err instanceof Error
          ? err.message
          : 'Ollama request failed.',
      isNetworkOrCors
    );
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new OllamaClientError(
      'HTTP_ERROR',
      errText || `Ollama returned HTTP ${response.status}.`
    );
  }

  const payload = (await response.json()) as {
    message?: { content?: string };
    prompt_eval_count?: number;
    eval_count?: number;
  };
  const rawText = payload.message?.content ?? '';
  const parsed = parseAIStructuredJson(rawText, schema);
  if (!parsed.ok) {
    throw new OllamaClientError('MALFORMED_AI_RESPONSE', parsed.error);
  }

  const usage =
    typeof payload.prompt_eval_count === 'number' ||
    typeof payload.eval_count === 'number'
      ? {
          inputTokens: payload.prompt_eval_count ?? 0,
          outputTokens: payload.eval_count ?? 0,
        }
      : null;

  return {
    data: parsed.data,
    rawText,
    usage,
    model,
    provider: 'ollama',
  };
}
