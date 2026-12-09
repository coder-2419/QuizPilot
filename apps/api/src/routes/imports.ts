import { Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { requireRole } from '../middleware/auth.js';

export const importRoutes = new Hono<AppEnv>();

importRoutes.use('*', requireRole('creator', 'admin'));

importRoutes.all('*', (c) =>
  c.json(
    {
      error: {
        code: 'NOT_IMPLEMENTED',
        message: 'Universal import endpoints will be implemented in Milestone 3.',
      },
    },
    501
  )
);
