import { Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { requireRole } from '../middleware/auth.js';

export const adminRoutes = new Hono<AppEnv>();

adminRoutes.use('*', requireRole('admin'));

adminRoutes.all('*', (c) =>
  c.json(
    {
      error: {
        code: 'NOT_IMPLEMENTED',
        message: 'Admin moderation and quota endpoints will be implemented in Milestone 6.',
      },
    },
    501
  )
);
