export interface ApiConfig {
  port: number;
  databaseUrl: string;
  redisUrl: string;
  publicApiUrl: string;
  ingestRateLimitMax: number;
  ingestRateLimitWindowSec: number;
  autoSeed: boolean;
}

export function loadConfig(): ApiConfig {
  return {
    port: Number(process.env.API_PORT || 4000),
    databaseUrl:
      process.env.DATABASE_URL ||
      'postgresql://pulsebox:pulsebox_dev@localhost:5433/pulsebox',
    redisUrl: process.env.REDIS_URL || 'redis://localhost:6380',
    publicApiUrl: process.env.PUBLIC_API_URL || 'http://localhost:4000',
    ingestRateLimitMax: Number(process.env.INGEST_RATE_LIMIT_MAX || 30),
    ingestRateLimitWindowSec: Number(process.env.INGEST_RATE_LIMIT_WINDOW_SEC || 60),
    autoSeed: process.env.AUTO_SEED === 'true',
  };
}
