import { createPublicKey } from 'node:crypto'
import { readFileSync, readdirSync, mkdirSync, writeFileSync, renameSync, chmodSync } from 'node:fs'
import http from 'node:http'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import {
  check,
  safe,
  crypt,
  parse,
  native,
  policy,
  label,
  hash,
  uuid,
  expiry,
  document,
  Fault,
} from './lib/protocol.mjs'
import { base, authorizer, readBody, input, json, failure } from './lib/bridge.mjs'
import { enrollment, dial } from './device/link.mjs'
import { initial, sync, retire } from './device/journal.mjs'
import { answer, readNative, runDSH } from './device/worker.mjs'

const options = {
  session: native,
  revision: hash,
  excluded: z.array(z.int().nonnegative()).max(12000),
  title: label,
  followTitle: z.boolean(),
  policy,
  files: z.array(document).max(4),
}
export const schema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('register'), name: label, answer: z.boolean() }),
  z.strictObject({ op: z.literal('preview'), session: native }),
  z.strictObject({ op: z.literal('publish'), ...options }),
  z.strictObject({ op: z.literal('retry'), id: uuid }),
  z.strictObject({ op: z.literal('status') }),
])
export function diskStore(dir, key) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const vault = crypt(key)
  return {
    read() {
      return readdirSync(dir)
        .filter((f) => /^[a-f0-9]{64}\.device$/.test(f))
        .map((f) => vault.open(f, readFileSync(join(dir, f))))
    },
    write(d) {
      const name = parse(hash, d.workspace) + '.device'
      const path = join(dir, name)
      writeFileSync(path + '.tmp', vault.seal(name, d), { mode: 0o600, flush: true })
      renameSync(path + '.tmp', path)
    },
  }
}
export function companion({
  store,
  url,
  read = readNative,
  runner = runDSH,
  connect = dial,
  interval = 1800,
  syncMs = 8500,
}) {
  const workers = new Map()
  let closed = false
  function attach(device) {
    const worker = { device, nextSync: 0, nextDial: 0, delay: 1000 }
    workers.set(device.workspace, worker)
    return worker
  }
  for (const d of store.read()) attach(d)
  function save(w) {
    if (workers.get(w.device.workspace) === w) store.write(w.device)
  }
  async function open(w) {
    const d = w.device
    if (w.connection?.active() && w.connection.expires > Date.now() + 5000) return w.connection
    w.connection?.close()
    w.connection = await connect(url, d)
    if (closed || workers.get(d.workspace) !== w) {
      w.connection?.close()
      return
    }
    if (!w.connection) return
    if (d.pair) {
      d.owner = w.connection.owner
      delete d.pair
      delete d.deadline
      save(w)
    }
    return w.connection
  }
  async function tick(w) {
    const d = w.device
    if (
      closed ||
      w.running ||
      d.revoked ||
      Date.now() < w.nextDial ||
      (d.pair && d.deadline <= Date.now())
    )
      return
    w.running = true
    try {
      for (const s of d.streams)
        if (s.policy && s.policy.expires <= Date.now()) {
          retire(s, 'expired')
          save(w)
        }
      const channel = await open(w)
      w.nextDial = Date.now() + interval
      w.delay = 1000
      if (!channel) return
      if (!w.heartbeat || Date.now() - w.heartbeat > 12000) {
        w.share = (await channel({ type: 'heartbeat' })).share
        w.heartbeat = Date.now()
      }
      if (w.share && Date.now() >= w.nextSync) {
        w.nextSync = Date.now() + syncMs
        for (const s of d.streams) {
          if (['stopped', 'expired'].includes(s.status)) continue
          try {
            await sync(
              s,
              channel,
              () => save(w),
              (known) => read(d.workspace, s.native, known),
            )
          } catch (e) {
            if (!channel.active()) throw e
            const error = e instanceof Fault ? e.message : 'unavailable'
            if (error === 'stopped') {
              retire(s, 'stopped')
              save(w)
            } else if (s.status !== error) {
              s.status = error
              save(w)
            }
          }
        }
      }
      if (w.result) {
        try {
          await channel(w.result)
          w.result = null
        } catch (e) {
          if (['stopped', 'denied', 'frozen', 'offline_policy'].includes(e.message)) w.result = null
          else throw e
        }
      }
      if (!w.processing && !w.result && d.card.answer) {
        const { job } = await channel({ type: 'receive' })
        if (job) {
          w.processing = true
          answer(d, job, runner)
            .then((result) => {
              w.result = result
            })
            .catch(() => {
              w.result = { type: 'result', id: job.id, error: 'blocked' }
            })
            .finally(() => {
              w.processing = false
            })
        }
      }
    } catch (e) {
      w.connection?.close()
      w.connection = null
      w.nextDial = Date.now() + w.delay
      w.delay = Math.min(w.delay * 2, 30000)
      if (e.message === 'revoked') {
        d.revoked = true
        d.streams = []
        delete d.secret
        delete d.pair
        save(w)
      }
    } finally {
      w.running = false
    }
  }
  const loop = () => {
    for (const w of workers.values()) void tick(w)
  }
  const timer = setInterval(loop, Math.min(interval, 1000)).unref()
  loop()
  async function perform(who, data) {
    const v = parse(schema, data),
      workspace = check(who.workspace)
    let w = workers.get(workspace)
    if (w) check(!w.device.owner || w.device.owner === who.id)
    if (v.op === 'register') {
      check(
        !w || w.device.revoked || (w.device.pair && w.device.deadline <= Date.now()),
        'already',
        409,
      )
      const d = enrollment(who.id, workspace, safe(v.name), v.answer)
      w = attach(d)
      w.running = true
      try {
        await open(w)
        save(w)
        return { code: d.pair, deadline: d.deadline, device: d.device, instance: d.instance }
      } catch (e) {
        workers.delete(workspace)
        throw e
      } finally {
        w.running = false
      }
    }
    if (v.op === 'status') {
      if (!w || w.device.revoked || (w.device.pair && w.device.deadline <= Date.now()))
        return { bound: false }
      const d = w.device
      return {
        bound: !d.pair,
        code: d.pair,
        deadline: d.deadline,
        device: d.device,
        instance: d.instance,
        connected: !!w.connection?.active(),
        streams: d.streams.map((s) => ({
          id: s.id,
          status: s.status,
          blocked: s.blocked,
          cursor: s.cursor,
          lastSync: s.lastSync,
        })),
      }
    }
    check(who.share)
    if (v.op === 'preview') return read(workspace, v.session)
    check(w && !w.device.pair && !w.device.revoked, 'unbound', 409)
    const d = w.device
    if (v.op === 'retry') {
      const s = check(d.streams.find((s) => s.id === v.id))
      check(!['stopped', 'expired'].includes(s.status))
      w.nextSync = 0
      w.nextDial = 0
      void tick(w)
      return { id: s.id }
    }
    expiry(v.policy.expires)
    check(!v.policy.answer || d.card.answer, 'offline_policy', 409)
    const view = await read(workspace, v.session)
    const state = initial(v.session, view, v)
    check(workers.get(workspace) === w && !d.revoked)
    check(
      d.streams.filter(
        (s) =>
          s.native === v.session &&
          s.policy.expires > Date.now() &&
          !['expired', 'stopped'].includes(s.status),
      ).length < 5,
      'limited',
      429,
    )
    d.streams.push(state)
    try {
      save(w)
    } catch (e) {
      d.streams.pop()
      throw e
    }
    w.nextSync = 0
    w.nextDial = 0
    void tick(w)
    return { id: state.id }
  }
  function close() {
    closed = true
    clearInterval(timer)
    for (const w of workers.values()) w.connection?.close()
  }
  return { perform, close }
}
export function agent({ publicKey, ...config }) {
  const verify = authorizer(publicKey)
  const app = companion(config)
  const server = http.createServer(async (req, res) => {
    try {
      check(req.url === base + 'local/command' && req.method === 'POST')
      const body = await readBody(req)
      const who = verify(req, body)
      json(res, await app.perform(who, input(body)))
    } catch (e) {
      failure(res, e)
    }
  })
  return {
    server,
    close: async () => {
      app.close()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.REGISTRY_WS
  check(new URL(url).protocol === 'wss:')
  const app = agent({
    url,
    store: diskStore(process.env.SYNC_DIR, readFileSync(process.env.SYNC_KEY)),
    publicKey: createPublicKey(readFileSync(process.env.GATEWAY_PUBLIC)),
  })
  app.server.listen(18796, '127.0.0.1')
  process.once('SIGTERM', () => app.close().finally(() => process.exit(0)))
}
