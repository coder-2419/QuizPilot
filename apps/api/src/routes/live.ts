import { Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { requireActor } from '../middleware/auth.js';

export const liveRoutes = new Hono<AppEnv>();

liveRoutes.use('*', requireActor);

liveRoutes.all('*', (c) =>
  c.json(
    {
      error: {
        code: 'NOT_IMPLEMENTED',
        message: 'Live quiz room endpoints will be implemented in Milestone 5.',
      },
    },
    501
  )
);
