import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { Redis } from 'ioredis';
import type pg from 'pg';
import { PUBSUB_CHANNEL_PREFIX } from '@pulsebox/shared';
import type { ApiConfig } from '../config.js';
import { assertProjectRole, requireAuth, type AuthEnv } from '../lib/auth.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createStreamRouter(pool: pg.Pool, config: ApiConfig) {
  const app = new Hono<AuthEnv>();

  app.get('/projects/:id/stream', requireAuth(config.jwtSecret), async (c) => {
    const projectId = c.req.param('id') ?? '';
    if (!UUID_RE.test(projectId)) return c.json({ error: 'Invalid project id' }, 400);

    const guard = await assertProjectRole(pool, c, projectId, 'viewer');
    if (!guard.ok) return guard.response;

    const channel = `${PUBSUB_CHANNEL_PREFIX}${projectId}`;

    return streamSSE(c, async (stream) => {
      const sub = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
      let closed = false;

      const onMessage = async (_ch: string, message: string) => {
        if (closed) return;
        try {
          const parsed = JSON.parse(message) as { type?: string };
          await stream.writeSSE({
            event: parsed.type || 'message',
            data: message,
          });
        } catch {
          // ignore malformed event
        }
      };

      await sub.subscribe(channel);
      sub.on('message', (ch, msg) => {
        void onMessage(ch, msg);
      });

      await stream.writeSSE({
        event: 'connected',
        data: JSON.stringify({ projectId, connectedAt: new Date().toISOString() }),
      });

      const heartbeat = setInterval(() => {
        if (!closed) {
          void stream.writeSSE({ event: 'ping', data: new Date().toISOString() });
        }
      }, 15_000);

      stream.onAbort(() => {
        closed = true;
        clearInterval(heartbeat);
        void sub.unsubscribe(channel).catch(() => {});
        void sub.quit().catch(() => {});
      });

      // Keep stream alive until client disconnects
      await new Promise<void>((resolve) => {
        stream.onAbort(() => resolve());
      });
    });
  });

  return app;
}
