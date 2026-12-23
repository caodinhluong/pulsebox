import pg from 'pg';
import { loadConfig, type ApiConfig } from '../../apps/api/src/config.js';
import { runMigrations } from '../../apps/api/src/db/migrate.js';
import { createQueueClient } from '../../apps/api/src/lib/queue.js';
import { createApp } from '../../apps/api/src/app.js';
import { loadWorkerConfig, type WorkerConfig } from '../../apps/worker/src/config.js';

export interface TestUserSession {
  user: { id: string; email: string; name: string };
  accessToken: string;
  refreshToken: string;
  headers: Record<string, string>;
}

export async function createTestRuntime(overrides?: Partial<ApiConfig>) {
  const apiConfig: ApiConfig = {
    ...loadConfig(),
    ingestRateLimitMax: 200,
    ...overrides,
  };
  const workerConfig: WorkerConfig = {
    ...loadWorkerConfig(),
    databaseUrl: apiConfig.databaseUrl,
    redisUrl: apiConfig.redisUrl,
    clusterSimilarityThreshold: 0.55,
    spikeMinEvents: 3,
    spikeZThreshold: 2.0,
  };

  const pool = new pg.Pool({ connectionString: apiConfig.databaseUrl });
  await runMigrations(pool);
  const queues = createQueueClient(apiConfig.redisUrl);
  const app = createApp({
    pool,
    redis: queues.redis,
    feedbackQueue: queues.feedbackQueue,
    webhookQueue: queues.webhookQueue,
    reclusterQueue: queues.reclusterQueue,
    config: apiConfig,
  });

  const createdProjectIds: string[] = [];
  const createdUserIds: string[] = [];

  async function registerUser(tag: string, name = `Test ${tag}`): Promise<TestUserSession> {
    const email = `${tag}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}@pulsebox.test`;
    const res = await app.request('/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'TestPassword123!', name }),
    });
    if (res.status !== 201) {
      throw new Error(`Register failed (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      user: { id: string; email: string; name: string };
      accessToken: string;
      refreshToken: string;
    };
    createdUserIds.push(data.user.id);
    return {
      ...data,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${data.accessToken}`,
      },
    };
  }

  async function createProject(
    owner: TestUserSession,
    opts?: { name?: string; allowedOrigins?: string[]; webhookUrl?: string },
  ) {
    const res = await app.request('/v1/projects', {
      method: 'POST',
      headers: owner.headers,
      body: JSON.stringify({
        name: opts?.name || `Int Project ${Date.now()}`,
        allowedOrigins: opts?.allowedOrigins || ['*'],
        webhookUrl: opts?.webhookUrl,
      }),
    });
    if (res.status !== 201) {
      throw new Error(`Create project failed (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      project: {
        id: string;
        name: string;
        slug: string;
        publicKey: string;
        webhookSecret: string;
      };
    };
    createdProjectIds.push(data.project.id);
    return data.project;
  }

  async function cleanup() {
    for (const pid of createdProjectIds) {
      await pool.query('DELETE FROM projects WHERE id = $1', [pid]).catch(() => {});
    }
    for (const uid of createdUserIds) {
      await pool.query('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    }
    await queues.feedbackQueue.close();
    await queues.webhookQueue.close();
    await queues.reclusterQueue.close();
    await queues.redis.quit();
    await pool.end();
  }

  return {
    apiConfig,
    workerConfig,
    pool,
    queues,
    app,
    registerUser,
    createProject,
    cleanup,
  };
}
