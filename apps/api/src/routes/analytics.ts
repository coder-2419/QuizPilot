import { Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { requireAuth } from '../middleware/auth.js';

export const analyticsRoutes = new Hono<AppEnv>();

analyticsRoutes.use('*', requireAuth);

analyticsRoutes.all('*', (c) =>
  c.json(
    {
      error: {
        code: 'NOT_IMPLEMENTED',
        message: 'Analytics and export endpoints will be implemented in Milestone 6.',
      },
    },
    501
  )
);
