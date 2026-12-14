import Redis from "ioredis";

/**
 * Create an IORedis connection configured for BullMQ.
 * BullMQ requires maxRetriesPerRequest: null.
 */
export function createRedisConnection(url?: string): Redis {
  const redisUrl = url ?? process.env.REDIS_URL ?? "redis://localhost:6379";
  return new Redis(redisUrl, {
    maxRetriesPerRequest: null,
  });
}

let _sharedConn: Redis | null = null;

/**
 * Lazily-created shared Redis connection (singleton).
 * Uses REDIS_URL env or defaults to redis://localhost:6379.
 */
export function getRedis(): Redis {
  if (!_sharedConn) {
    _sharedConn = createRedisConnection();
  }
  return _sharedConn;
}

/** Parse a Redis connection URL into BullMQ connection options. */
export function parseRedisOptions(raw = process.env.REDIS_URL ?? "redis://localhost:6379") {
  const url = new URL(raw);
  if (!["redis:", "rediss:"].includes(url.protocol)) throw new Error("Invalid Redis protocol");
  const db = Number(url.pathname.slice(1) || 0);
  if (!Number.isInteger(db) || db < 0) throw new Error("Invalid Redis database");
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    db,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    ...(url.protocol === "rediss:" ? { tls: {} } : {}),
  };
}
