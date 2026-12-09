import { Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { requireRole } from '../middleware/auth.js';

export const quizRoutes = new Hono<AppEnv>();

quizRoutes.use('*', requireRole('creator', 'admin'));

quizRoutes.all('*', (c) =>
  c.json(
    {
      error: {
        code: 'NOT_IMPLEMENTED',
        message: 'Quiz builder and publishing endpoints will be implemented in Milestone 2.',
      },
    },
    501
  )
);
