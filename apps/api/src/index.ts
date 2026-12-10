import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { AppEnv } from './env.js';
import { randomId } from './lib/crypto.js';
import { attachSession } from './middleware/auth.js';
import { apiRateLimit } from './middleware/rateLimit.js';
import { adminRoutes } from './routes/admin.js';
import { aiRoutes } from './routes/ai.js';
import { analyticsRoutes } from './routes/analytics.js';
import { attemptRoutes } from './routes/attempts.js';
import { authRoutes } from './routes/auth.js';
import { bankRoutes } from './routes/banks.js';
import { importRoutes } from './routes/imports.js';
import { liveRoutes } from './routes/live.js';
import { quizRoutes } from './routes/quizzes.js';

export { LiveQuizRoom } from './durable-objects/liveQuizRoom.js';

export function createApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    const requestId = c.req.header('x-request-id') ?? randomId('req');
    c.set('requestId', requestId);
    c.header('X-Request-Id', requestId);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    await next();
  });

  app.use('/api/*', async (c, next) => {
    const allowedOrigins = (c.env.APP_ORIGIN ?? 'http://localhost:5173')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean);
    const defaultOrigin = allowedOrigins[0] ?? 'http://localhost:5173';
    const corsMiddleware = cors({
      origin: (origin) => {
        if (!origin) return defaultOrigin;
        if (
          c.env.ENVIRONMENT === 'local' &&
          (origin.startsWith('http://localhost:') ||
            origin.startsWith('http://127.0.0.1:'))
        ) {
          return origin;
        }
        return allowedOrigins.includes(origin) ? origin : defaultOrigin;
      },
      credentials: true,
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    });
    return corsMiddleware(c, next);
  });

  app.use('/api/*', apiRateLimit);
  app.use('/api/*', attachSession);
  app.use('/ws/*', attachSession);

  app.get('/api/health', async (c) => {
    let dbOk = false;
    try {
      await c.env.DB.prepare('SELECT 1 AS ok').first();
      dbOk = true;
    } catch {
      dbOk = false;
    }

    return c.json(
      {
        ok: dbOk,
        service: 'quizpilot-api',
        environment: c.env.ENVIRONMENT ?? 'unknown',
        storageBackend: c.env.ASSETS_BUCKET ? 'r2' : 'd1',
        timestamp: new Date().toISOString(),
      },
      dbOk ? 200 : 503
    );
  });

  app.route('/api/auth', authRoutes);
  app.route('/api/banks', bankRoutes);
  app.route('/api/imports', importRoutes);
  app.route('/api/ai', aiRoutes);
  app.route('/api/quizzes', quizRoutes);
  app.route('/api/attempts', attemptRoutes);
  app.route('/api/live', liveRoutes);
  app.route('/api/analytics', analyticsRoutes);
  app.route('/api/admin', adminRoutes);

  app.all('/api/*', (c) =>
    c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: `API route not found: ${c.req.method} ${c.req.path}`,
        },
      },
      404
    )
  );

  app.get('/ws/live/:code', async (c) => {
    if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') {
      return c.json(
        {
          error: {
            code: 'UPGRADE_REQUIRED',
            message: 'WebSocket upgrade header is required for live quiz connections.',
          },
        },
        426
      );
    }

    const code = c.req.param('code').toUpperCase();
    const id = c.env.LIVE_QUIZ_ROOM.idFromName(code);
    const stub = c.env.LIVE_QUIZ_ROOM.get(id);
    return stub.fetch(c.req.raw);
  });

  app.all('*', async (c) => {
    if (c.env.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: 'Route not found.',
        },
      },
      404
    );
  });

  app.onError((err, c) => {
    const isLocal = c.env.ENVIRONMENT === 'local' || c.env.ENVIRONMENT === 'test';
    console.error('[api:error]', c.get('requestId'), err);
    return c.json(
      {
        error: {
          code: 'INTERNAL_ERROR',
          message: isLocal ? err.message : 'An unexpected server error occurred.',
          requestId: c.get('requestId'),
        },
      },
      500
    );
  });

  return app;
}

const app = createApp();
export default app;
