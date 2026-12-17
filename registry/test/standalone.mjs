/** Two-process device test with an ephemeral TLS proxy. The PG container supplies openssl. */
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:tls'
import { connect } from 'node:net'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lab, sample, eventually } from './lab.mjs'

const container = process.argv[2]
assert.match(container, /^[a-f0-9]{64}$/)
const pair = execFileSync(
  'docker',
  [
    'exec',
    container,
    'openssl',
    'req',
    '-x509',
    '-newkey',
    'ec',
    '-pkeyopt',
    'ec_paramgen_curve:prime256v1',
    '-noenc',
    '-days',
    '1',
    '-subj',
    '/CN=127.0.0.1',
    '-addext',
    'subjectAltName=IP:127.0.0.1',
    '-keyout',
    '/dev/stdout',
    '-out',
    '/dev/stdout',
  ],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
)
const cert = pair.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/)[0]
const key = pair.match(/-----BEGIN PRIVATE KEY-----[^-]+-----END PRIVATE KEY-----/)[0]
const dir = mkdtempSync(join(tmpdir(), 'dsh-qa-'))
const home = join(dir, 'local')
const state = join(dir, 'state')
const ca = join(dir, 'test-ca.pem')
const id = 'session-' + randomUUID()
const archive = join(home, 'sessions', 'local-workspace', id)
const file = join(archive, 'session.v4.jsonl.zstd')
const draft = join(dir, 'draft.json')
const messages = ['independent device', 'first reply']
const h = await lab()
const [a, b] = h.users
const peers = new Set()
const proxy = createServer({ key, cert }, (s) => {
  const p = connect(new URL(h.origin).port, '127.0.0.1')
  for (const [left, right] of [
    [s, p],
    [p, s],
  ]) {
    peers.add(left)
    left.on('error', () => left.destroy())
    left.on('close', () => {
      right.destroy()
      peers.delete(left)
    })
    left.pipe(right)
  }
})
let child
async function shutdown() {
  if (!child) return
  if (child.exitCode === null && child.signalCode === null) {
    const ended = once(child, 'exit')
    child.kill()
    await ended
  }
  child = null
  // Windows terminates without the process exit hook. This directory belongs only to this test.
  rmSync(join(state, 'active.lock'), { force: true })
}
try {
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  mkdirSync(archive, { recursive: true, mode: 0o700 })
  writeFileSync(ca, cert)
  writeFileSync(file, sample(id, messages))
  const env = {
    ...process.env,
    DSH_HOME: home,
    DSH_SYNC_DIR: state,
    DSH_SAFE_RUNNER: '',
    REGISTRY_WS: 'wss://127.0.0.1:' + proxy.address().port + '/dsh-registry/v1/connect',
    NODE_EXTRA_CA_CERTS: ca,
  }
  delete env.NODE_TLS_REJECT_UNAUTHORIZED
  const simple = (...args) =>
    JSON.parse(
      execFileSync(process.execPath, ['standalone.mjs', ...args], {
        env,
        encoding: 'utf8',
        timeout: 8000,
        windowsHide: true,
      }),
    )
  function start(...args) {
    child = spawn(process.execPath, ['standalone.mjs', ...args], { env, windowsHide: true })
    let output = '',
      err = ''
    child.stdout.setEncoding('utf8').on('data', (t) => (output += t))
    child.stderr.setEncoding('utf8').on('data', (t) => (err += t))
    return async (pattern) =>
      eventually(() => {
        assert.equal(child.exitCode, null, err.slice(-300))
        return output.match(pattern)
      })
  }
  const org = await h.group([a, b])
  const first = start('register', 'external-test')
  const code = (await first(/"code":\s*"([A-F0-9]{16})"/))[1]
  await h.api(a, { op: 'bind', code })
  await eventually(async () => (await h.api(a)).devices[0]?.online)
  await eventually(async () => simple('status').bound)
  await shutdown()
  const view = simple('preview', id)
  assert.equal(view.items.length, 2)
  assert.deepEqual((await h.api(b)).streams, [])
  writeFileSync(
    draft,
    JSON.stringify({
      session: id,
      revision: view.revision,
      title: 'Demo',
      followTitle: false,
      excluded: [],
      files: [],
      policy: {
        org,
        targets: [{ kind: 'member', subject: b.id }],
        caps: ['conversation.read'],
        expires: Date.now() + 600000,
        answer: false,
        attachments: false,
      },
    }),
  )
  const pub = start('publish', draft)
  await pub(/PUBLISH/)
  child.stdin.write('PUBLISH\n')
  const record = await eventually(async () => (await h.api(b)).streams[0])
  assert.equal((await h.api(b, { op: 'view', id: record.id })).messages.length, 2)
  await shutdown()
  messages.push('after reconnect')
  writeFileSync(file, sample(id, messages))
  assert.equal((await h.api(b, { op: 'view', id: record.id })).messages.length, 2)
  start('run')
  await eventually(async () => (await h.api(b)).streams[0].cursor === 4)
  assert.equal(
    (await h.api(b, { op: 'view', id: record.id })).messages.at(-1).text,
    messages.at(-1),
  )
  await h.api(a, { op: 'withdraw', id: record.id })
  await h.api(b, { op: 'view', id: record.id }, 403)
  assert.equal(h.calls.length, 0)
  console.log(
    'PASS standalone WSS: bind, local preview, publish, offline, restart, incremental sync and revoke',
  )
} finally {
  await shutdown()
  for (const p of peers) p.destroy()
  proxy.close()
  await h.close()
  rmSync(dir, { recursive: true, force: true })
}
