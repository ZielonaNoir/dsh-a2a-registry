import { createPublicKey } from 'node:crypto'
import http from 'node:http'
import { readFileSync, readdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
  base,
  authorizer,
  readBody,
  roleList,
  input,
  json,
  failure,
  limiter,
} from './lib/bridge.mjs'
import { check, parse, sha } from './lib/protocol.mjs'
import { database } from './lib/store.mjs'
import { devices } from './lib/device.mjs'
import { command, identity, list } from './lib/commands.mjs'

// Only the deployed build is addressable. Never resolve a request path on disk.
function webAssets() {
  const root = new URL('./web/dist/', import.meta.url)
  const assets = new Map()
  const add = (path, name, type) =>
    assets.set(path, { type: type + '; charset=utf-8', data: readFileSync(new URL(name, root)) })
  add('', 'index.html', 'text/html')
  for (const file of readdirSync(new URL('assets/', root), { withFileTypes: true })) {
    if (!file.isFile() || !/^[\w-]+\.(js|css)$/.test(file.name)) continue
    const path = 'assets/' + file.name
    add(path, path, path.endsWith('.css') ? 'text/css' : 'text/javascript')
  }
  return assets
}
export function registry({ db, publicKey, watchMs = 4500 }) {
  const assets = webAssets()
  const verify = authorizer(publicKey),
    rate = limiter(),
    watchers = new Set()
  let accounts = new Map(),
    until = 0
  const access = (id) => {
    check(until > Date.now() && accounts.has(id), 'inactive')
    return accounts.get(id)
  }
  async function refresh(body) {
    const rows = parse(roleList, input(body))
    const next = new Map(rows.map((a) => [a.id, a.share]))
    await db.tx(null, async (t) => {
      await t.q(
        'UPDATE people SET blocked=(id<>ALL($1::uuid[])),can_share=(id=ANY($2::uuid[])) WHERE blocked IS DISTINCT FROM (id<>ALL($1::uuid[])) OR can_share IS DISTINCT FROM (id=ANY($2::uuid[]))',
        [...next.keys()],
        rows.filter((r) => r.share).map((a) => a.id),
      )
    })
    accounts = next
    until = Date.now() + 32000
  }
  async function watch(who, res) {
    check(watchers.size < 300, 'limited', 429)
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'private,no-store',
      'x-accel-buffering': 'no',
    })
    res.write('retry: 4000\n\n')
    watchers.add(res)
    let old = '',
      active = false
    const tick = async () => {
      if (active || res.destroyed) return
      active = true
      try {
        check(access(who.id) === who.share)
        const state = await db.tx(who.id, (t) => list(t, who))
        // An actor-specific invalidation is all that crosses the subscription.
        // The browser has to reauthenticate to fetch the content.
        const key = sha(
          JSON.stringify({
            ...state,
            devices: state.devices.map(({ last_seen, ...d }) => d),
            audit: state.audit.filter((r) => !r.action.endsWith('.read')),
          }),
        )
        res.write(key === old ? ': keepalive\n\n' : 'data: change\n\n')
        old = key
      } catch {
        res.end('event: revoked\ndata: reset\n\n')
      } finally {
        active = false
      }
    }
    const timer = setInterval(tick, watchMs)
    res.once('close', () => {
      watchers.delete(res)
      clearInterval(timer)
    })
    await tick()
  }
  const server = http.createServer(async (req, res) => {
    try {
      const body = await readBody(req)
      const who = verify(req, body)
      if (req.method === 'POST' && req.url === '/internal/access') {
        await refresh(body)
        return json(res, { ok: true })
      }
      const url = req.url.slice(base.length)
      check(req.url.startsWith(base) && !who.workspace)
      if (req.method === 'GET' && assets.has(url)) {
        const { data, type } = assets.get(url)
        res
          .writeHead(200, {
            'content-type': type,
            'cache-control': 'no-store',
          })
          .end(data)
        return
      }
      check(access(who.id) === who.share, 'inactive')
      rate('api/' + who.id, 200)
      if (req.method === 'GET' && url === 'api/watch') return await watch(who, res)
      const payload = req.method === 'POST' ? input(body) : null
      if (['bind', 'join'].includes(payload?.op)) rate('join/' + who.id, 12)
      const data = await db.tx(who.id, async (t) => {
        await identity(t, who)
        if (req.method === 'GET' && url === 'api/state') return list(t, who)
        check(req.method === 'POST' && url === 'api/command', 'missing', 404)
        return command(t, who, payload)
      })
      json(res, data)
    } catch (e) {
      failure(res, e)
    }
  })
  const stop = devices(server, db, access)
  const clean = () =>
    db
      .tx(null, (t) => t.q('SELECT housekeeping()'))
      .catch(() => console.error('maintenance failed'))
  const timer = setInterval(clean, 20000).unref()
  server.on('listening', clean)
  async function close() {
    clearInterval(timer)
    for (const res of watchers) res.end()
    stop()
    await new Promise((resolve) => server.close(resolve))
    await db.close()
  }
  return { server, access, close }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = database(
    { host: '/var/run/postgresql', user: 'dshreg', database: 'dsh_registry' },
    readFileSync(process.env.REGISTRY_KEY),
  )
  const app = registry({ db, publicKey: createPublicKey(readFileSync(process.env.GATEWAY_PUBLIC)) })
  app.server.listen(18792, '127.0.0.1')
  process.once('SIGTERM', () => app.close().finally(() => process.exit(0)))
}
