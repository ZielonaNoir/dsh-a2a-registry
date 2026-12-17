import { sign, verify, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Fault, sha, uuid, label, hash, check, parse } from './protocol.mjs'
export const base = '/dsh-registry/'
export const socketPath = base + 'v1/connect'
export const roleList = z.array(z.strictObject({ id: uuid, share: z.boolean() })).max(8000)
const user = z.strictObject({
  id: uuid,
  name: label,
  workhash: hash,
  share: z.boolean(),
  workspace: hash.optional(),
})
export function stamp(key, method, path, body, who) {
  const auth = Buffer.from(
    JSON.stringify({ who, ts: Date.now(), jti: randomUUID(), method, path, digest: sha(body) }),
  ).toString('base64url')
  return {
    'x-registry-assertion': auth,
    'x-registry-signature': sign(null, Buffer.from(auth), key).toString('base64url'),
  }
}
export function authorizer(key) {
  const seen = new Map()
  return (req, body) => {
    const auth = req.headers['x-registry-assertion'],
      sig = req.headers['x-registry-signature']
    check(
      auth && sig && verify(null, Buffer.from(auth), key, Buffer.from(sig, 'base64url')),
      'auth',
      401,
    )
    const data = JSON.parse(Buffer.from(auth, 'base64url'))
    const now = Date.now()
    for (const [k, time] of seen) if (time < now - 30000) seen.delete(k)
    check(
      data.method === req.method &&
        data.path === req.url &&
        data.digest === sha(body) &&
        !seen.has(data.jti) &&
        Math.abs(now - data.ts) <= 12000,
      'auth',
      401,
    )
    seen.set(data.jti, now)
    if (req.url === '/internal/access') return check(data.who === 'access')
    return parse(user, data.who)
  }
}
export async function readBody(req, max = 1024 * 1024) {
  const parts = []
  let n = 0
  for await (const b of req) {
    n += b.length
    check(n <= max, 'large', 413)
    parts.push(b)
  }
  return Buffer.concat(parts)
}
export function json(res, value, status = 200) {
  if (res.destroyed || res.writableEnded) return
  res
    .writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private,no-store',
      'x-content-type-options': 'nosniff',
    })
    .end(JSON.stringify(value))
}
export function input(body) {
  try {
    return JSON.parse(body)
  } catch {
    throw new Fault('invalid', 400)
  }
}
export function failure(res, e) {
  if (res.headersSent || res.destroyed || e.code === 'ECONNRESET') {
    res.destroy()
    return
  }
  if (e instanceof Fault) return json(res, { error: e.message }, e.status)
  if (e.code === '23505') return json(res, { error: 'conflict' }, 409)
  if (e.code === '42501' || e.code === '23503') return json(res, { error: 'denied' }, 403)
  console.error('registry failure', String(e.code || e.name).slice(0, 30))
  json(res, { error: 'unavailable' }, 503)
}
export function limiter() {
  const buckets = new Map()
  return (k, max, span = 60000) => {
    const now = Date.now()
    if (buckets.size > 2000)
      for (const [key, val] of buckets) if (val.until <= now) buckets.delete(key)
    let b = buckets.get(k)
    if (!b || b.until <= now) {
      b = { until: now + span, n: 0 }
      buckets.set(k, b)
    }
    check(++b.n <= max, 'limited', 429)
  }
}
