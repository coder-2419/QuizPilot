import { Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { requireActor } from '../middleware/auth.js';

export const attemptRoutes = new Hono<AppEnv>();

attemptRoutes.use('*', requireActor);

attemptRoutes.all('*', (c) =>
  c.json(
    {
      error: {
        code: 'NOT_IMPLEMENTED',
        message: 'Quiz attempt and grading endpoints will be implemented in Milestone 2.',
      },
    },
    501
  )
);
