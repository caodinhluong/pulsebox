export interface WorkerConfig {
  databaseUrl: string;
  redisUrl: string;
  aiProvider: string;
  geminiApiKey: string;
  geminiModel: string;
  openaiApiKey: string;
  openaiModel: string;
  clusterSimilarityThreshold: number;
  spikeWindowMinutes: number;
  spikeMinEvents: number;
  spikeZThreshold: number;
  concurrency: number;
}

export function loadWorkerConfig(): WorkerConfig {
  return {
    databaseUrl:
      process.env.DATABASE_URL ||
      'postgresql://pulsebox:pulsebox_dev@localhost:5433/pulsebox',
    redisUrl: process.env.REDIS_URL || 'redis://localhost:6380',
    aiProvider: (process.env.AI_PROVIDER || 'auto').toLowerCase(),
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    clusterSimilarityThreshold: Number(process.env.CLUSTER_SIMILARITY_THRESHOLD || 0.58),
    spikeWindowMinutes: Number(process.env.SPIKE_WINDOW_MINUTES || 60),
    spikeMinEvents: Number(process.env.SPIKE_MIN_EVENTS || 3),
    spikeZThreshold: Number(process.env.SPIKE_Z_THRESHOLD || 2.0),
    concurrency: Number(process.env.WORKER_CONCURRENCY || 4),
  };
}
