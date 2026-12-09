import { Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { requireRole } from '../middleware/auth.js';

export const bankRoutes = new Hono<AppEnv>();

bankRoutes.use('*', requireRole('creator', 'admin'));

bankRoutes.all('*', (c) =>
  c.json(
    {
      error: {
        code: 'NOT_IMPLEMENTED',
        message: 'Question bank endpoints will be implemented in Milestone 2.',
      },
    },
    501
  )
);
