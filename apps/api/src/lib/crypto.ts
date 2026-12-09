import type { Bindings } from '../env.js';

const DEV_FALLBACK_SECRET = 'quizpilot-local-dev-session-secret-only';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function getSessionSecret(env: Pick<Bindings, 'SESSION_SECRET' | 'ENVIRONMENT'>): string {
  const configured = env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (env.ENVIRONMENT === 'local' || env.ENVIRONMENT === 'test') {
    return DEV_FALLBACK_SECRET;
  }
  throw new Error('SESSION_SECRET must be configured with at least 16 characters in non-local environments');
}

export function randomId(prefix?: string): string {
  const uuid = crypto.randomUUID();
  return prefix ? `${prefix}_${uuid.replace(/-/g, '')}` : uuid;
}

export function randomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function hmacSign(secret: string, payload: string): Promise<string> {
  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return toBase64Url(new Uint8Array(signature));
}

export async function hmacVerify(
  secret: string,
  payload: string,
  signatureB64Url: string
): Promise<boolean> {
  try {
    const key = await importHmacKey(secret);
    const sigBytes = fromBase64Url(signatureB64Url);
    return await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes as BufferSource,
      encoder.encode(payload)
    );
  } catch {
    return false;
  }
}

export async function createSignedToken<T extends Record<string, unknown>>(
  secret: string,
  claims: T
): Promise<string> {
  const payload = toBase64Url(encoder.encode(JSON.stringify(claims)));
  const signature = await hmacSign(secret, payload);
  return `${payload}.${signature}`;
}

export async function verifySignedToken<T extends { exp?: number }>(
  secret: string,
  token: string
): Promise<T | null> {
  const dotIndex = token.indexOf('.');
  if (dotIndex <= 0 || dotIndex === token.length - 1) {
    return null;
  }
  const payload = token.slice(0, dotIndex);
  const signature = token.slice(dotIndex + 1);
  if (signature.includes('.')) {
    return null;
  }

  const valid = await hmacVerify(secret, payload, signature);
  if (!valid) {
    return null;
  }

  try {
    const parsed = JSON.parse(decoder.decode(fromBase64Url(payload))) as T;
    if (typeof parsed.exp === 'number' && Date.now() >= parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
