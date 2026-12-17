import http from 'node:http'
import { readFileSync } from 'node:fs'
import { createPrivateKey } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import { base, socketPath, readBody, stamp, failure, limiter, roleList } from './lib/bridge.mjs'
import { check, parse, sha, uuid, Fault } from './lib/protocol.mjs'
import { WebSocket, WebSocketServer } from 'ws'
const exec = promisify(execFile)
export async function catalogAccess() {
  // This dedicated peer role has SELECT on one view without credentials or names.
  const { stdout } = await exec(
    '/usr/bin/psql',
    [
      '-XqtA',
      '-d',
      'yaoguang',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      "SELECT coalesce(json_agg(a),'[]') FROM dsh_gateway.access a",
    ],
    { timeout: 4500 },
  )
  return parse(roleList, JSON.parse(stdout))
}
export function gateway({
  key,
  origin,
  catalog = 'http://127.0.0.1:18584',
  central = 18793,
  local = 18795,
  access = catalogAccess,
}) {
  const limit = limiter()
  async function getUser(cookie) {
    check(cookie, 'auth', 401)
    const call = async (path) => {
      const r = await fetch(catalog + path, {
        headers: { cookie },
        redirect: 'error',
        signal: AbortSignal.timeout(3500),
      })
      check(r.ok, 'auth', r.status === 403 ? 403 : 401)
      return r.json()
    }
    const [u, w] = await Promise.all([call('/auth/session'), call('/check/workspace')])
    check(
      u.permissions.includes('chat') &&
        u.permissions.includes('workspace') &&
        /^[a-f0-9]{64}$/.test(w.key),
    )
    return {
      id: parse(uuid, u.id),
      name: u.name,
      workhash: sha(w.key),
      workspace: w.key,
      share: u.permissions.includes('share'),
    }
  }
  async function publish() {
    const body = Buffer.from(JSON.stringify(await access()))
    const path = '/internal/access'
    const r = await fetch('http://127.0.0.1:' + central + path, {
      method: 'POST',
      body,
      headers: stamp(key, 'POST', path, body, 'access'),
      signal: AbortSignal.timeout(5000),
    })
    if (!r.ok) throw Error('access')
    await r.body?.cancel()
  }
  const refresh = () => publish().catch(() => console.error('access refresh failed'))
  const ticker = setInterval(refresh, 10000).unref()
  const web = http.createServer(async (req, res) => {
    try {
      const { url, method, headers: h } = req
      check(
        url.startsWith(base) &&
          /^\/[a-zA-Z0-9._/-]+$/.test(url) &&
          !url.includes('..') &&
          !url.includes('//') &&
          ['GET', 'POST'].includes(method),
      )
      const expected = typeof origin === 'function' ? origin() : origin
      check(expected && (!h.origin || h.origin === expected))
      check(!h['sec-fetch-site'] || ['same-origin', 'none'].includes(h['sec-fetch-site']))
      if (method === 'POST')
        check(
          h.origin === expected &&
            h['content-type']?.split(';')[0] === 'application/json' &&
            h['x-dsh-registry'] === '1',
        )
      const cookie = h.cookie
      const who = await getUser(cookie)
      const isLocal = url.startsWith(base + 'local/')
      if (!isLocal) delete who.workspace
      limit('user/' + who.id, 240)
      const body = await readBody(req)
      check(method === 'POST' || !body.length)
      const upstream = http.request(
        {
          host: '127.0.0.1',
          port: isLocal ? local : central,
          method,
          path: url,
          headers: { ...stamp(key, method, url, body, who), 'content-length': body.length },
        },
        (r) => {
          const headers = {
            'content-type': r.headers['content-type'] || 'application/json',
            'cache-control': 'private,no-store',
            'x-accel-buffering': 'no',
          }
          res.writeHead(r.statusCode, headers)
          r.on('error', () => res.destroy())
          r.pipe(res)
        },
      )
      upstream.setTimeout(30000, () => upstream.destroy())
      upstream.on('error', () => failure(res, new Fault('unavailable', 503)))
      let timer
      if (url === base + 'api/watch') {
        timer = setInterval(async () => {
          try {
            const u = await getUser(cookie)
            check(u.id === who.id && u.share === who.share)
          } catch {
            res.destroy()
            upstream.destroy()
          }
        }, 10000)
      }
      res.on('close', () => {
        clearInterval(timer)
        upstream.destroy()
      })
      upstream.end(body)
    } catch (e) {
      failure(res, e)
    }
  })
  const ws = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: 1024 * 1024,
  })
  web.on('upgrade', (req, socket, head) => {
    try {
      check(
        req.url === socketPath &&
          !req.headers.origin &&
          !req.headers.cookie &&
          !req.headers.authorization,
      )
      limit('ws/' + (req.headers['x-real-ip'] || 'local'), 90)
      ws.handleUpgrade(req, socket, head, (client) => {
        const peer = new WebSocket('ws://127.0.0.1:' + central + socketPath, {
          perMessageDeflate: false,
          handshakeTimeout: 4500,
          maxPayload: 1024 * 1024,
        })
        const close = () => {
          peer.terminate()
          client.terminate()
        }
        for (const [a, b] of [
          [client, peer],
          [peer, client],
        ]) {
          a.on('error', close)
          a.on('close', close)
          a.on('message', (data, binary) => {
            if (binary || b.readyState !== WebSocket.OPEN || b.bufferedAmount > 1024 * 1024)
              return close()
            b.send(data, { binary: false })
          })
        }
      })
    } catch (e) {
      const line = e.status === 429 ? '429 Too Many Requests' : '403 Forbidden'
      socket.end('HTTP/1.1 ' + line + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    }
  })
  web.once('listening', refresh)
  web.once('close', () => {
    clearInterval(ticker)
    for (const c of ws.clients) c.terminate()
    ws.close()
  })
  return { web, publish }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const key = createPrivateKey(readFileSync(process.env.GATEWAY_KEY))
  gateway({ key, origin: process.env.PUBLIC_ORIGIN }).web.listen(18794, '127.0.0.1')
}
