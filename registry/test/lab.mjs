import { once } from 'node:events'
import { randomUUID, generateKeyPairSync, randomBytes } from 'node:crypto'
import http from 'node:http'
import { zstdCompressSync } from 'node:zlib'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { gateway } from '../gateway.mjs'
import { agent } from '../agent.mjs'
import { registry } from '../server.mjs'
import { database } from '../lib/store.mjs'
import { base } from '../lib/bridge.mjs'
import { journal } from '../device/journal.mjs'
import { sha } from '../lib/protocol.mjs'

export async function eventually(f, ms = 11000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const result = await f()
    if (result) return result
    await delay(90)
  }
  throw Error('Failed waiting for test condition: ' + String(f).slice(0, 190))
}
export function sample(id, messages, title = '配送路线复盘') {
  const frame = (a) =>
    zstdCompressSync(Buffer.from(a.map((x) => JSON.stringify(x)).join('\n') + '\n'))
  const header = { type: 'session', version: 4, id }
  const rows = messages.map((t, seq) => ({
    type: seq % 2 ? 'assistant/message' : 'user/message',
    surfaceOp: 'append',
    seq,
    time: 1760000000000 + seq * 60000,
    data:
      seq % 2
        ? {
            message: {
              role: 'assistant',
              source: { kind: 'model' },
              content: [
                { type: 'thinking', text: 'NEVER_INCLUDE' },
                { type: 'text', text: t },
              ],
            },
          }
        : {
            source: { kind: 'user' },
            content: [
              { type: 'text', text: t },
              { type: 'file', path: '/private/file' },
            ],
          },
  }))
  return Buffer.concat([
    frame([header]),
    frame(rows),
    frame([{ type: 'session/title', time: 1760000000000, seq: rows.length, data: { title } }]),
  ])
}
const listen = async (s, port = 0) => {
  s.listen(port, '127.0.0.1')
  await once(s, 'listening')
  return s.address().port
}
export async function lab(port = 0) {
  assert.equal(process.env.PGDATABASE, 'registry_test')
  assert.equal(process.env.PGHOST, '127.0.0.1')
  assert.equal(process.env.PGUSER, 'dshreg')
  const users = ['alice', 'bob', 'carol', 'david'].map((user, i) => ({
    id: randomUUID(),
    user,
    name: ['林知远', '周亦安', '陈兰', '张明'][i],
    permissions: ['workspace', 'chat', 'share'],
    key: sha(randomUUID()),
  }))
  const files = {},
    disks = new Map(),
    calls = []
  const get = (u, id) => u.key + id
  const auth = http.createServer((req, res) => {
    const u = users.find((x) => req.headers.cookie === 'test=' + x.user && !x.blocked)
    if (!u) return res.writeHead(401).end()
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify(req.url === '/check/workspace' ? { key: u.key } : u))
  })
  const catalog = 'http://127.0.0.1:' + (await listen(auth))
  const keys = generateKeyPairSync('ed25519')
  const secret = randomBytes(32)
  const db = database({}, secret)
  const reg = registry({ db, publicKey: keys.publicKey, watchMs: 350 })
  const central = await listen(reg.server)
  const url = 'ws://127.0.0.1:' + central + base + 'v1/connect'
  const localApp = agent({
    url,
    publicKey: keys.publicKey,
    interval: 70,
    syncMs: 280,
    store: { read: () => [], write: (d) => disks.set(d.workspace, structuredClone(d)) },
    read: async (workspace, id) => journal(files[workspace + id](), id),
    runner: async (d) => {
      calls.push(d)
      return { answer: '分支已收到历史。建议在 10 时复核。' }
    },
  })
  const local = await listen(localApp.server)
  const access = async () =>
    users
      .filter((u) => !u.blocked)
      .map((u) => ({ id: u.id, share: u.permissions.includes('share') }))
  const opts = { key: keys.privateKey, origin: () => origin, central, local, catalog, access }
  const gw = gateway(opts)
  const origin = 'http://127.0.0.1:' + (await listen(gw.web, port))
  await gw.publish()
  const endpoint = origin + base
  async function api(u, data, status = 200, local = false) {
    const headers = {
      cookie: 'test=' + u.user,
      'x-dsh-registry': '1',
      'content-type': 'application/json',
      origin,
    }
    const r = await fetch(
      endpoint + (local ? 'local/command' : data ? 'api/command' : 'api/state'),
      { method: data ? 'POST' : 'GET', headers, body: data ? JSON.stringify(data) : undefined },
    )
    const body = await r.json()
    assert.equal(
      r.status,
      status,
      JSON.stringify({ op: data?.op, actual: r.status, expected: status, error: body?.error }),
    )
    return body
  }
  const device = (u, data, status) => api(u, data, status, true)
  async function bind(u, answer = true) {
    const d = await device(u, { op: 'register', name: u.name + ' · 工作站', answer })
    await api(u, { op: 'bind', code: d.code })
    await eventually(async () => (await device(u, { op: 'status' })).bound)
    return d
  }
  async function group(list = users.slice(0, 2)) {
    const a = list[0]
    const { id } = await api(a, { op: 'createOrg', name: '研发中心' })
    for (const b of list.slice(1)) {
      const i = await api(a, { op: 'invite', org: id, role: 'member' })
      await api(b, { op: 'join', code: i.code })
    }
    return id
  }
  async function publish(a, org, targets, messages, extra = {}, title) {
    const session = 'session-' + randomUUID()
    files[get(a, session)] = () => sample(session, messages, title)
    const preview = await device(a, { op: 'preview', session })
    const policy = {
      org,
      targets,
      expires: Date.now() + 86400000 * 30,
      caps: ['conversation.read', 'branch.create'],
      answer: true,
      attachments: false,
      ...extra.policy,
    }
    const proposed = {
      op: 'publish',
      session,
      title: preview.title || '安全记录',
      revision: preview.revision,
      excluded: [],
      files: [],
      followTitle: !!preview.title,
      ...extra,
      policy,
    }
    const { id } = await device(a, proposed)
    const stream = await eventually(async () => {
      const local = (await device(a, { op: 'status' })).streams.find((x) => x.id === id)
      if (local && !['syncing', 'active'].includes(local.status))
        throw Error('Publication failed ' + local.status)
      return (await api(a)).streams.find((s) => s.id === id && s.phase === 'active')
    })
    return { ...stream, session }
  }
  async function close() {
    await localApp.close()
    await new Promise((resolve) => gw.web.close(resolve))
    await reg.close()
    await new Promise((resolve) => auth.close(resolve))
  }
  return {
    api,
    bind,
    group,
    publish,
    device,
    users,
    calls,
    db,
    files,
    disks,
    endpoint,
    origin,
    url,
    gw,
    close,
    keys,
    reg,
  }
}
