import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../env.js';

interface RateLimitBucket {
  count: number;
  resetAtMs: number;
}

export interface RateLimitOptions {
  keyPrefix: string;
  windowMs: number;
  maxRequests: number;
  keyExtractor?: (c: Context<AppEnv>) => string;
}

const MAX_BUCKET_ENTRIES = 5000;
const buckets = new Map<string, RateLimitBucket>();

export function clearRateLimitBuckets(): void {
  buckets.clear();
}

export function extractClientIp(c: Context<AppEnv>): string {
  const cfIp = c.req.header('cf-connecting-ip')?.trim();
  if (cfIp) {
    return cfIp;
  }
  const forwardedFor = c.req.header('x-forwarded-for');
  if (forwardedFor) {
    const first = forwardedFor.split(',')[0]?.trim();
    if (first) {
      return first;
    }
  }
  return '127.0.0.1';
}

function pruneExpiredBuckets(nowMs: number): void {
  if (buckets.size < MAX_BUCKET_ENTRIES) {
    return;
  }
  for (const [key, entry] of buckets.entries()) {
    if (entry.resetAtMs <= nowMs) {
      buckets.delete(key);
    }
  }
  if (buckets.size >= MAX_BUCKET_ENTRIES) {
    const overflow = buckets.size - MAX_BUCKET_ENTRIES + 500;
    let removed = 0;
    for (const key of buckets.keys()) {
      buckets.delete(key);
      removed++;
      if (removed >= overflow) {
        break;
      }
    }
  }
}

export function createRateLimiter(options: RateLimitOptions): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const nowMs = Date.now();
    pruneExpiredBuckets(nowMs);

    const identifier = options.keyExtractor ? options.keyExtractor(c) : extractClientIp(c);
    const bucketKey = `${options.keyPrefix}:${identifier}`;
    const existing = buckets.get(bucketKey);

    let bucket: RateLimitBucket;
    if (!existing || existing.resetAtMs <= nowMs) {
      bucket = { count: 1, resetAtMs: nowMs + options.windowMs };
      buckets.set(bucketKey, bucket);
    } else {
      existing.count += 1;
      bucket = existing;
    }

    const remaining = Math.max(0, options.maxRequests - bucket.count);
    const resetEpochSec = Math.ceil(bucket.resetAtMs / 1000);

    c.header('X-RateLimit-Limit', String(options.maxRequests));
    c.header('X-RateLimit-Remaining', String(remaining));
    c.header('X-RateLimit-Reset', String(resetEpochSec));

    if (bucket.count > options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAtMs - nowMs) / 1000));
      c.header('Retry-After', String(retryAfterSec));
      return c.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: `Too many requests. Please retry in ${retryAfterSec}s.`,
          },
        },
        429
      );
    }

    await next();
  };
}

export const authRateLimit = createRateLimiter({
  keyPrefix: 'auth',
  windowMs: 60_000,
  maxRequests: 30,
});

export const joinRateLimit = createRateLimiter({
  keyPrefix: 'join',
  windowMs: 60_000,
  maxRequests: 25,
});

export const apiRateLimit = createRateLimiter({
  keyPrefix: 'api',
  windowMs: 60_000,
  maxRequests: 240,
});
