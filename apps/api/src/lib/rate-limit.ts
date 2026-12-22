import type { Redis } from 'ioredis';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetMs: number;
}

/**
 * Atomic Redis sliding-window log rate limiter via Lua script.
 * Guarantees exact rolling-window enforcement under concurrent traffic without race conditions.
 */
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local max_requests = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window_ms)
local count = redis.call('ZCARD', key)

if count >= max_requests then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local reset_ms = window_ms
  if oldest[2] then
    reset_ms = math.max(0, tonumber(oldest[2]) + window_ms - now)
  end
  return {0, 0, reset_ms}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window_ms)
return {1, max_requests - count - 1, window_ms}
`;

export class SlidingWindowRateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly maxRequests: number,
    private readonly windowSec: number,
  ) {}

  async check(bucketKey: string): Promise<RateLimitResult> {
    const now = Date.now();
    const windowMs = this.windowSec * 1000;
    const member = `${now}-${Math.random().toString(36).slice(2, 10)}`;

    const result = (await this.redis.eval(
      SLIDING_WINDOW_LUA,
      1,
      `pb:rl:${bucketKey}`,
      String(now),
      String(windowMs),
      String(this.maxRequests),
      member,
    )) as [number, number, number];

    return {
      allowed: result[0] === 1,
      limit: this.maxRequests,
      remaining: Math.max(0, Number(result[1] ?? 0)),
      resetMs: Math.max(0, Number(result[2] ?? windowMs)),
    };
  }
}
