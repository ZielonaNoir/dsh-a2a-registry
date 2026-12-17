import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { sample } from './lab.mjs'
import { initial, journal, stage, sync } from '../device/journal.mjs'
import { answer } from '../device/worker.mjs'
import { enrollment } from '../device/link.mjs'
import { diskStore } from '../agent.mjs'
import { project, crypt, link, sensitive, sha } from '../lib/protocol.mjs'

test('unsafe categories and malformed archives are not forwarded', () => {
  for (const value of [
    'Authorization: Bearer ABCDEFG',
    'sk-livefake0099434723068',
    'pk-testkkkkkkkkkkkkkk',
    'FOO_BAR=local',
    '变量为 /home/a/id',
    '~/private/.env',
    'C:\\Users\\me\\a.txt',
    '密钥：sample',
    '-----BEGIN OPENSSH PRIVATE KEY-----',
    'https://user:password@host',
    '<system-reminder>foo',
    'access_token = value',
    '密码是示例',
  ])
    assert(sensitive(value), value)
  const sid = 'session-' + randomUUID()
  const payload = sample(sid, ['能否查看路线？', 'sk-example0123456789key', '普通文字'])
  const v = journal(payload, sid)
  assert.equal(v.items.length, 2)
  assert.equal(v.blocked, 1)
  assert.equal(v.title, '')
  assert(!JSON.stringify(v).includes('NEVER_INCLUDE'))
  assert.throws(() => journal(payload.subarray(0, -2), sid), /partial/)
  assert.throws(() => journal(payload, 'session-' + randomUUID()), /format/)
  const hidden = [
    {
      type: 'user/message',
      data: { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'hidden' }] },
    },
    {
      type: 'assistant/message',
      data: {
        message: {
          role: 'assistant',
          source: { kind: 'tool' },
          content: [{ type: 'text', text: 'hidden' }],
        },
      },
    },
    { type: 'tool/output', data: { text: 'hidden' } },
  ].map((r, i) => ({ ...r, seq: i + 10, surfaceOp: 'append' }))
  assert.deepEqual(
    journal(
      Buffer.concat([
        payload,
        zstdCompressSync(Buffer.from(hidden.map((x) => JSON.stringify(x)).join('\n'))),
      ]),
      sid,
    ),
    v,
  )
})

test('preview pins history, excludes future repeats, handles edits/deletes/title and torn ACKs', async () => {
  const id = 'session-' + randomUUID(),
    messages = Array.from({ length: 88 }, (_, i) => 'message number ' + i)
  let view = journal(sample(id, messages), id)
  const p = {
    policy: { expires: Date.now() + 60000 },
    title: '可共享部分',
    excluded: [2],
    revision: view.revision,
    files: [],
    followTitle: false,
  }
  assert.throws(() => initial(id, view, { ...p, revision: 'changed' }), /changed/)
  assert.throws(
    () => initial(id, { ...view, title: '排除项原文' }, { ...p, title: '排除项原文' }),
    /change_title/,
  )
  const s = initial(id, view, p)
  assert(!JSON.stringify(s).includes('"text":"message number 2"'))
  const server = { pending: 0, cursor: 0, head: '', chain: '', ticket: 'ok' }
  let fail = 1
  const send = async (data) => {
    if (data.type === 'batch') {
      for (const x of data.events) {
        assert.equal(x.seq, ++server.pending)
        server.chain = link(server.chain, x.digest)
      }
      if (fail === 1) {
        fail++
        throw Error('crash')
      }
    }
    if (data.type === 'commit') {
      assert.equal(data.cursor, server.pending)
      assert.equal(data.head, server.chain)
      server.cursor = server.pending
      server.head = data.head
      if (fail === 2) {
        fail++
        throw Error('lost ack')
      }
    }
    return { ...server }
  }
  await assert.rejects(
    sync(s, send, () => {}),
    /crash/,
  )
  assert.equal(s.cursor, 0)
  await assert.rejects(
    sync(s, send, () => {}),
    /lost ack/,
  )
  await sync(s, send, () => {})
  assert.equal(s.cursor, 88)
  assert.equal(s.pending, undefined)
  s.fingerprint = 'local-only'
  let probes = 0
  await sync(
    s,
    async (f) => {
      assert.deepEqual(f, { type: 'probe', id: s.id })
      probes++
      return { ...server }
    },
    () => assert.fail('No rewrite for an unchanged journal'),
    async (mark) => {
      assert.equal(mark, s.fingerprint)
      return null
    },
  )
  assert.equal(probes, 1)
  messages[1] = 'edited'
  messages[3] = messages[2]
  messages.pop()
  view = journal(sample(id, messages, '新标题'), id)
  stage(s, view)
  assert.deepEqual(
    s.pending.events.map((e) => e.data.kind),
    ['edit', 'delete', 'delete'],
  )
  assert(!JSON.stringify(s.pending).includes('"text":"message number 2"'))
  const rows = [
    { seq: 1, data: { kind: 'message', role: 'user', ref: 'x', text: 'old' } },
    { seq: 2, data: { kind: 'edit', role: 'user', ref: 'x', text: 'new' } },
    { seq: 3, data: { kind: 'title', title: '标题' } },
  ]
  assert.equal(project(rows).messages[0].text, 'new')
  assert.equal(
    project([...rows, { seq: 4, data: { kind: 'delete', ref: 'x' } }]).messages.length,
    0,
  )
})
test('associated data and local encrypted outbox reject swaps and damage', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-test-'))
  try {
    const key = randomBytes(32),
      c = crypt(key)
    assert.throws(() => c.open('different', c.seal('title', 'test')))
    const store = diskStore(dir, key)
    const device = enrollment(randomUUID(), sha('device'), 'test', false)
    store.write(device)
    assert.deepEqual(store.read(), [device])
    const file = join(dir, readdirSync(dir)[0]),
      b = readFileSync(file)
    assert(!b.includes(Buffer.from('PRIVATE KEY')))
    b[b.length - 1] ^= 42
    writeFileSync(file, b)
    assert.throws(() => store.read())
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('structured branch responses never inherit remote tool or path arguments', async () => {
  const d = enrollment(randomUUID(), sha('workspace'), 'test', true)
  const j = {
    owner: d.owner,
    id: randomUUID(),
    branch: randomUUID(),
    stream: randomUUID(),
    through: 4,
    question: '你好？',
    mode: 'source',
    context: [],
  }
  let calls = 0
  const runner = async (request) => {
    calls++
    assert.equal(request.workspace, d.workspace)
    return { answer: 'password=test' }
  }
  await assert.rejects(answer(d, j, runner))
  d.streams.push({
    id: j.stream,
    cursor: 4,
    status: 'active',
    policy: { answer: true, expires: Date.now() + 5000 },
  })
  await assert.rejects(answer(d, { ...j, command: 'do not execute' }, runner), /invalid/)
  await assert.rejects(answer(d, { ...j, owner: randomUUID() }, runner))
  assert.equal(calls, 0)
  assert.equal((await answer(d, j, runner)).error, 'blocked')
  assert.equal(calls, 1)
})
