import { Hono } from 'hono';
import type { AIConfigSummary } from '@quizpilot/shared';
import type { AppEnv } from '../env.js';
import { requireRole } from '../middleware/auth.js';

export const aiRoutes = new Hono<AppEnv>();

aiRoutes.use('*', requireRole('creator', 'admin'));

aiRoutes.get('/config', (c) => {
  const config: AIConfigSummary = {
    enabled: false,
    provider: null,
    mode: null,
    maskedHint: null,
    baseUrl: null,
    model: null,
    updatedAt: null,
  };
  return c.json({ config });
});

aiRoutes.all('*', (c) =>
  c.json(
    {
      error: {
        code: 'NOT_IMPLEMENTED',
        message: 'Optional AI Studio endpoints will be implemented in Milestone 4.',
      },
    },
    501
  )
);
