/** Independent, outbound-only DSH v4 companion. No inbound server or remote path selection. */
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  unlinkSync,
  lstatSync,
  readdirSync,
  openSync,
  closeSync,
  fstatSync,
  constants,
} from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'

import { companion, diskStore } from './agent.mjs'
import { check, Fault, parse, native, sha } from './lib/protocol.mjs'
import { journal } from './device/journal.mjs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline/promises'

process.umask(0o077)
const [op, arg] = process.argv.slice(2)
const home = resolve(process.env.DSH_HOME || join(homedir(), '.dsh'))
const dir = resolve(
  process.env.DSH_SYNC_DIR || join(homedir(), '.local', 'share', 'dsh-disclosure'),
)
const ws = process.env.REGISTRY_WS
const secretFile = join(dir, 'identity.key')
const workspace = sha(JSON.stringify([home, ws]))
const who = { workspace, id: null, share: true }
function guarded(path, directory = false) {
  const info = lstatSync(path)
  check(
    !info.isSymbolicLink() && (directory ? info.isDirectory() : info.isFile() && info.nlink === 1),
    'unsafe_path',
  )
  return info
}
async function read(_, id, known) {
  parse(native, id)
  const root = join(home, 'sessions')
  guarded(root, true)
  let answer
  for (const name of readdirSync(root)) {
    const path = join(root, name)
    try {
      guarded(path, true)
      guarded(join(path, id), true)
      const file = join(path, id, 'session.v4.jsonl.zstd')
      const stat = guarded(file)
      check(!answer && stat.size <= 64 * 1024 * 1024, 'unsafe_path')
      const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
      try {
        const identity = fstatSync(fd, { bigint: true })
        check(
          identity.isFile() &&
            identity.nlink === 1n &&
            identity.size <= 67108864n &&
            Number(identity.dev) === stat.dev &&
            Number(identity.ino) === stat.ino,
          'unsafe_path',
        )
        const mark = (s) => sha([s.dev, s.ino, s.size, s.ctimeNs, s.mtimeNs].join(':'))
        const fingerprint = mark(identity)
        if (fingerprint === known) answer = 'unchanged'
        else {
          const data = readFileSync(fd)
          check(mark(fstatSync(fd, { bigint: true })) === fingerprint, 'partial')
          answer = { ...journal(data, id), fingerprint }
        }
      } finally {
        closeSync(fd)
      }
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
  }
  return answer === 'unchanged' ? null : check(answer, 'no_session')
}
// The path is set by the local operator. It must be an isolated, tool-free DSH
// worker which accepts the same JSON contract as the managed headless runner.
function isolatedWorker(input) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.env.DSH_SAFE_RUNNER, [], {
      shell: false,
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: 125000,
      windowsHide: true,
    })
    let result = ''
    proc.once('error', reject)
    proc.stdin.on('error', reject)
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (b) => {
      result += b
      if (result.length > 240000) proc.kill()
    })
    proc.once('close', (code) => {
      try {
        check(!code)
        resolve(JSON.parse(result))
      } catch (e) {
        reject(e)
      }
    })
    proc.stdin.end(JSON.stringify(input) + '\n')
  })
}
async function main() {
  check(ws, 'set_REGISTRY_WS')
  check(
    new URL(ws).protocol === 'wss:' && !new URL(ws).username && !new URL(ws).password,
    'endpoint',
  )
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') check(!(guarded(dir, true).mode & 0o077), 'private_directory')
  if (op === 'register') {
    try {
      writeFileSync(secretFile, randomBytes(32), { mode: 0o600, flag: 'wx' })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
  }
  const stat = guarded(secretFile)
  if (process.platform !== 'win32') check(!(stat.mode & 0o077), 'private_key')
  const store = diskStore(dir, readFileSync(secretFile))
  const devices = store.read()
  check(
    devices.every((d) => d.workspace === workspace),
    'separate_sync_directory',
  )
  const device = devices.find((d) => d.workspace === workspace)
  if (device) who.id = device.owner
  check(!device || device.card.answer === !!process.env.DSH_SAFE_RUNNER, 'runner_config')
  const print = (x) => console.log(JSON.stringify(x, null, 2))
  if (op === 'preview') {
    const v = await read(workspace, arg)
    print(v)
    return
  }
  if (op === 'status') {
    print({
      bound: !!device && !device.revoked && !device.pair,
      instance: device?.instance,
      streams: device?.streams.map(({ id, status, cursor, blocked }) => ({
        id,
        status,
        cursor,
        blocked,
      })),
    })
    return
  }
  if (op === 'register' && device && !device.revoked && !device.pair) throw Error('already bound')
  check(['register', 'run', 'publish'].includes(op), 'usage')
  // One writer at a time. Publish with the service stopped, then start run again.
  const lock = join(dir, 'active.lock')
  const fd = openSync(lock, 'wx', 0o600)
  const cleanup = () => {
    closeSync(fd)
    unlinkSync(lock)
  }
  process.once('exit', cleanup)
  process.once('SIGINT', () => process.exit(0))
  process.once('SIGTERM', () => process.exit(0))
  let publish
  if (op === 'publish') {
    check(device && !device.revoked && !device.pair, 'unbound')
    const data = JSON.parse(readFileSync(arg, 'utf8'))
    const preview = await read(workspace, data.session)
    check(preview.revision === data.revision, 'changed')
    print({
      to: ws,
      selected: data.policy,
      visible: preview.items.filter((x) => !data.excluded.includes(x.key)),
      blocked: preview.blocked,
      files: data.files.map((f) => f.name),
    })
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
      check(
        (await rl.question('持续同步至披露到期。输入 PUBLISH 确认 ')) === 'PUBLISH',
        'cancelled',
      )
    } finally {
      rl.close()
    }
    publish = { ...data, op: 'publish' }
  }
  const app = companion({
    store,
    url: ws,
    read,
    runner: process.env.DSH_SAFE_RUNNER ? isolatedWorker : async () => ({ error: 'blocked' }),
  })
  if (op === 'register') {
    const r = await app.perform(who, {
      op: 'register',
      name: arg || 'DSH',
      answer: !!process.env.DSH_SAFE_RUNNER,
    })
    console.log('在注册站登录并确认一次性绑定码，有效期五分钟。')
    print(r)
  } else if (op === 'publish') print(await app.perform(who, publish))
  if (!device && op === 'run') throw Error('unbound')
  console.log('DSH 出站同步已启动。使用 Ctrl+C 停止，之后使用 run 恢复。')
  setInterval(() => {}, 60000)
}
main().catch((e) => {
  console.error(
    'DSH 同步未启动',
    e instanceof Fault ? e.message : e.code || '请检查绑定、路径和配置',
  )
  process.exitCode = 1
})
