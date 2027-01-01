import { check } from './domain.js'

// In-process limits for signed-in users. The service runs as one Node process;
// limits that must survive a restart (login, runner) live in MongoDB.
const buckets = new Map()
export function throttle(key, max, window = 60000, now = Date.now()) {
  if (buckets.size > 20000) for (const [k, b] of buckets) if (b.until <= now) buckets.delete(k)
  let bucket = buckets.get(key)
  if (!bucket || bucket.until <= now) buckets.set(key, bucket = { count:0, until:now + window })
  check(++bucket.count <= max, 'Too many requests. Please wait and retry.', 429)
}

// serve.mjs listens on loopback only, so nginx is the only source of this header.
export const clientIp = req => String(req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown').slice(0, 64)
