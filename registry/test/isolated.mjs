/** Run against a disposable, loopback-only PostgreSQL instance, never a supplied database. */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const password = randomBytes(32).toString('hex')
const env = { ...process.env, POSTGRES_PASSWORD: password }
const docker = (args, options = {}) =>
  execFileSync('docker', args, {
    env,
    stdio: ['pipe', 'pipe', 'inherit'],
    encoding: 'utf8',
    timeout: 90000,
    windowsHide: true,
    ...options,
  }).trim()
const name = 'dsh-registry-test-' + randomBytes(8).toString('hex')
const pg = 'registry_test'
const id = docker(
  [
    'run',
    '--rm',
    '--name',
    name,
    '--detach',
    '-e',
    'POSTGRES_PASSWORD',
    '-e',
    'POSTGRES_DB=' + pg,
    '-p',
    '127.0.0.1::5432',
    '--tmpfs',
    '/var/lib/postgresql/data:rw,noexec,nosuid,size=384m',
    'postgres:17',
  ],
  { timeout: 300000 },
)
assert.match(id, /^[a-f0-9]{64}$/)
let open = true
function stop() {
  if (open) {
    open = false
    docker(['stop', '--timeout', '4', id])
  }
}
process.once('SIGINT', () => {
  stop()
  process.exit(130)
})
process.once('SIGTERM', () => {
  stop()
  process.exit(143)
})
try {
  const port = docker(['port', id, '5432/tcp']).match(/^127\.0\.0\.1:(\d+)$/)?.[1]
  assert(port, 'loopback publication required')
  let ready = false
  for (let i = 0; i < 80; i++) {
    try {
      docker(
        ['exec', id, 'pg_isready', '-h', '127.0.0.1', '-p', '5432', '-U', 'postgres', '-d', pg],
        { stdio: 'pipe' },
      )
      ready = true
      break
    } catch {
      await delay(300)
    }
  }
  assert(ready, 'PostgreSQL did not become ready')
  const sql = (input) =>
    docker(['exec', '-i', id, 'psql', '-Xq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', pg], {
      input: 'SET client_min_messages=warning;\n' + input,
    })
  const migration = readFileSync('db/001.sql', 'utf8')
  sql("CREATE ROLE dshreg LOGIN NOBYPASSRLS NOSUPERUSER PASSWORD '" + password + "';\n" + migration)
  sql(migration)
  const db = {
    PGUSER: 'dshreg',
    PGPASSWORD: password,
    PGHOST: '127.0.0.1',
    PGPORT: port,
    PGDATABASE: pg,
    DSH_TEST_DB: pg,
  }
  const run = (...args) =>
    execFileSync(process.execPath, args, {
      stdio: 'inherit',
      windowsHide: true,
      timeout: 150000,
      env: { ...process.env, ...db },
    })
  const dev = process.argv.includes('--dev')
  const browser = process.argv.includes('--browser')
  if (!dev) {
    run('--test', 'test/protocol.test.mjs', 'test/security.test.mjs')
    sql('SET client_min_messages=notice;\n' + readFileSync('test/retention.sql', 'utf8'))
    run('test/standalone.mjs', id)
    if (browser) run('test/browser.mjs')
    if (process.argv.includes('--native')) run('test/native.mjs')
  }
  if (dev || browser) {
    Object.assign(process.env, db)
    const { development } = await import('./development.mjs')
    await development(!dev)
  }
} finally {
  stop()
}
