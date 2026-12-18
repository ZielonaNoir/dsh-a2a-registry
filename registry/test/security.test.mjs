import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { randomUUID, createPrivateKey, sign } from 'node:crypto'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { eventually, lab } from './lab.mjs'
import { stamp } from '../lib/bridge.mjs'
import { command } from '../lib/commands.mjs'
import { proofBytes, sha, read, branch, download, action, digest, link } from '../lib/protocol.mjs'
import { enrollment, dial } from '../device/link.mjs'
const run = (name, fn) =>
  test(name, { skip: !process.env.DSH_TEST_DB }, async (t) => {
    const h = await lab()
    t.after(() => h.close())
    await fn(h)
  })
const user = (x) => ({ kind: 'member', subject: x.id })
const until = () => Date.now() + 86400000
run(
  'only signed-in clients can load the compiled console under the registry base path',
  async (h) => {
    const headers = { cookie: 'test=alice' }
    const get = (file, authenticated = true) =>
      fetch(h.endpoint + file, { headers: authenticated ? headers : {} })
    assert.equal((await get('', false)).status, 401)
    const index = await get('')
    assert.equal(index.status, 200)
    assert.match(index.headers.get('content-type'), /^text\/html/)
    assert.match(index.headers.get('cache-control'), /no-store/)
    const html = await index.text()
    assert.doesNotMatch(html, /src\/|@vite|localhost/)
    for (const [ext, mime] of [
      ['js', 'javascript'],
      ['css', 'css'],
    ]) {
      const path = [
        ...html.matchAll(/(?:src|href)="\/dsh-registry\/(assets\/[\w-]+\.(js|css))"/g),
      ].find((m) => m[2] === ext)?.[1]
      assert(path, 'missing compiled ' + ext)
      assert.equal((await get(path, false)).status, 401)
      const r = await get(path)
      assert.equal(r.status, 200)
      assert(r.headers.get('content-type').startsWith('text/' + mime))
      assert((await r.text()).length > 1000)
    }
    for (const path of [
      'app.js',
      'src/main.tsx',
      'assets/missing.js',
      'vite.config.ts',
      'bun.lock',
      'server.mjs',
    ])
      assert.equal((await get(path)).status, 404, path)
  },
)
run(
  'browser origin, disjoint accounts and groups, explicit scope, attachment policy and RLS',
  async (h) => {
    const {
      users: [a, b, c, out],
      api,
      db,
    } = h
    const org = await h.group([a, b, c])
    const other = (await api(out, { op: 'createOrg', name: 'other' })).id
    const resp = await fetch(h.endpoint + 'api/state', {
      headers: { cookie: 'test=alice', origin: 'http://malformed.example' },
    })
    assert.equal(resp.status, 403)
    const r = await fetch(h.endpoint + 'api/command', {
      method: 'POST',
      headers: { cookie: 'test=alice' },
    })
    assert.equal(r.status, 403)
    await h.bind(a)
    await api(a, { op: 'role', org, uid: c.id, role: 'admin' })
    await api(c, { op: 'role', org, uid: a.id, role: 'guest' }, 403)
    await api(out, { op: 'team', org, name: 'should fail' }, 403)
    const team = (await api(a, { op: 'team', org, name: 'reviewers' })).id
    await api(a, { op: 'seat', org, team, uid: b.id, active: true })
    const s = await h.publish(a, org, [{ kind: 'team', subject: team }], ['first', 'second'], {
      files: [{ name: 'example.txt', content: '\uFEFF  Synthetic attachment text  \r\n' }],
      policy: { attachments: true, caps: [read] },
    })
    const view = await api(b, { op: 'view', id: s.id })
    assert.equal(view.files[0].allowed, false)
    const file = { op: 'attachment', id: s.id, seq: view.files[0].seq }
    await api(b, file, 403)
    await api(b, { op: 'branch', mode: 'source', id: s.id, question: 'no' }, 403)
    await api(c, { op: 'view', id: s.id }, 403)
    assert.equal((await api(out)).streams.length, 0)
    await api(out, { op: 'view', id: s.id }, 403)
    for (const target of [user(out), { kind: 'organization', subject: other }])
      await api(a, { op: 'grant', id: s.id, target, caps: [read], expires: until(), first: 1 }, 403)
    const grant = await api(a, {
      op: 'grant',
      id: s.id,
      target: user(b),
      caps: [read, download],
      expires: until(),
      first: 3,
    })
    assert.equal((await api(b, file)).content, '\uFEFF  Synthetic attachment text  \r\n')
    await api(a, { op: 'seat', org, team, uid: b.id, active: false })
    const limited = await api(b, { op: 'view', id: s.id })
    assert.deepEqual(
      limited.messages.map((x) => x.text),
      ['second'],
    )
    assert.equal((await api(b)).streams[0].title, '部分披露')
    await db.tx(c.id, async (t) => {
      for (const table of ['streams', 'rights', 'events', 'documents', 'turns', 'branches'])
        assert.equal((await t.q('SELECT * FROM ' + table)).length, 0)
    })
    await db.tx(b.id, async (t) => {
      assert.deepEqual(
        (await t.q('SELECT seq FROM events WHERE stream=$1 ORDER BY seq', s.id)).map((x) => x.seq),
        [3, 4],
      )
      assert(
        !(
          await t.one('SELECT payload FROM events WHERE stream=$1 AND seq=3', s.id)
        ).payload.includes(Buffer.from('second')),
      )
    })
    await assert.rejects(
      db.tx(a.id, (t) => t.q('DELETE FROM events WHERE stream=$1', s.id)),
      (e) => e.code === '42501',
    )
    await api(a, { op: 'removeGrant', id: s.id, grant: grant.id })
    await api(b, file, 403)
    assert.equal((await api(a)).rights.filter((r) => !r.revoked).length, 1)
    await api(a, { op: 'deleteTeam', org, team })
    assert.equal((await api(a)).streams[0].phase, 'expired')
  },
)
run(
  'request approval explicitly scoped by the owner, expiry, action-only confirmation and rate limit',
  async (h) => {
    const {
      users: [a, b, c],
      api,
    } = h
    const org = await h.group([a, b, c])
    const d = await h.bind(a),
      bD = await h.bind(b)
    const s = await h.publish(a, org, [user(c)], ['original', 'response'])
    const request = {
      op: 'request',
      dsh: bD.instance,
      target: d.instance,
      org,
      stream: s.id,
      purpose: 'review only',
      caps: [read, branch, action],
      expires: until(),
    }
    await api(a, { op: 'requests', id: d.instance, enabled: false })
    await api(b, request, 403)
    await api(a, { op: 'requests', id: d.instance, enabled: true })
    const r = await api(b, request)
    await api(b, { op: 'view', id: s.id }, 403)
    await api(c, { op: 'deny', id: r.id }, 403)
    const decision = {
      op: 'approve',
      id: r.id,
      stream: s.id,
      first: 2,
      caps: [read, action],
      expires: request.expires - 60000,
    }
    await api(a, { ...decision, caps: [read, download] }, 403)
    await api(a, { ...decision, expires: request.expires + 1 }, 403)
    await api(a, decision)
    await api(b, { op: 'view', id: s.id })
    await api(b, { op: 'branch', id: s.id, mode: 'source', question: 'No' }, 403)
    const act = await api(b, { ...request, action: true, caps: [read, action] })
    await api(a, { ...decision, id: act.id })
    assert.equal(h.calls.length, 0)
    assert.equal((await api(b)).applications[0].status, 'acknowledged')
    const rejected = await api(b, { ...request, stream: randomUUID() })
    await api(a, { op: 'deny', id: rejected.id })
    await api(b, request, 429)
    assert(!JSON.stringify((await api(a)).audit).includes(request.purpose))
  },
)
run(
  'device proof bound to challenge, signed frontend replay, version and token checks',
  async (h) => {
    const [a, b] = h.users
    await h.group([a, b])
    const first = enrollment(a.id, a.key, 'personal', true)
    assert.equal(await dial(h.url, first), null)
    await h.api(b, { op: 'bind', code: first.pair }, 400)
    await h.api(a, { op: 'bind', code: first.pair })
    const ws = new WebSocket(h.url)
    const challenge = JSON.parse((await once(ws, 'message'))[0]).challenge
    const proof = {
      type: 'prove',
      v: 1,
      pub: first.pub,
      device: first.device,
      instance: first.instance,
      card: first.card,
      pair: null,
      expected: a.id,
    }
    proof.signature = sign(
      null,
      proofBytes('not-' + challenge, proof),
      createPrivateKey(first.secret),
    ).toString('base64url')
    ws.send(JSON.stringify(proof))
    assert.equal(JSON.parse((await once(ws, 'message'))[0]).type, 'error')
    const next = new WebSocket(h.url)
    const fresh = JSON.parse((await once(next, 'message'))[0]).challenge
    proof.signature = sign(null, proofBytes(fresh, proof), createPrivateKey(first.secret)).toString(
      'base64url',
    )
    next.send(JSON.stringify(proof))
    const ready = JSON.parse((await once(next, 'message'))[0])
    assert.equal(ready.type, 'ready')
    const heartbeat = { type: 'heartbeat' }
    next.send(JSON.stringify({ v: 1, seq: 1, token: ready.token, body: heartbeat }))
    assert.equal(JSON.parse((await once(next, 'message'))[0]).type, 'ack')
    next.send(JSON.stringify({ v: 1, seq: 1, token: ready.token, body: heartbeat }))
    assert.equal(JSON.parse((await once(next, 'message'))[0]).type, 'error')
    const path = '/dsh-registry/api/state'
    const headers = stamp(h.keys.privateKey, 'GET', path, Buffer.alloc(0), {
      id: a.id,
      name: a.name,
      share: true,
      workhash: sha(a.key),
    })
    const url = 'http://127.0.0.1:' + h.reg.server.address().port + path
    assert.equal((await fetch(url, { headers })).status, 200)
    assert.equal((await fetch(url, { headers })).status, 401)
    await h.api(a, { op: 'revokeDevice', id: first.device })
    await assert.rejects(dial(h.url, first), /revoked/)
  },
)
run('a reconnect racing the bind commit cannot recreate a consumed pairing code', async (h) => {
  const [a] = h.users
  await h.api(a)
  const device = enrollment(a.id, a.key, 'workstation', false)
  assert.equal(await dial(h.url, device), null)
  const bind = { op: 'bind', code: device.pair }
  let connecting
  await h.db.tx(a.id, async (t) => {
    await command(t, a, bind)
    // The reconnect sees the old state and waits on the pending row held by bind.
    connecting = dial(h.url, device)
    await eventually(() =>
      t.one(
        'SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))',
      ),
    )
  })
  const link = await connecting
  link?.close()
  assert.deepEqual(await h.api(a, bind, 400), { error: 'invalid_code' })
  assert.equal(link?.owner, a.id)
  assert.equal((await h.api(a)).devices.length, 1)
})
run(
  'partial batches invisible, duplicate acknowledgement and hash conflict, no offline uploads, cancel outstanding jobs',
  async (h) => {
    const {
      users: [a, b],
      api,
      db,
    } = h
    const org = await h.group()
    const device = enrollment(a.id, a.key, 'manual', true)
    await dial(h.url, device)
    await api(a, { op: 'bind', code: device.pair })
    const channel = await dial(h.url, device)
    const id = randomUUID(),
      reference = randomUUID()
    const begin = {
      type: 'begin',
      id,
      reference,
      policy: {
        targets: [user(b)],
        org,
        expires: until(),
        answer: true,
        attachments: false,
        caps: [read, branch],
      },
    }
    const start = await channel(begin)
    const data = [
      { kind: 'title', title: 'Visible only after commit', at: Date.now() },
      {
        kind: 'message',
        ref: randomUUID(),
        role: 'user',
        text: 'offline question',
        at: Date.now(),
      },
    ]
    const events = data.map((x, i) => {
      const k = randomUUID()
      return { id: k, seq: i + 1, data: x, digest: digest(k, i + 1, x) }
    })
    const partial = { type: 'batch', id, ticket: start.ticket, events: [events[0]] }
    const first = await channel(partial)
    assert.deepEqual(await channel(partial), first)
    const e = { ...events[0], id: randomUUID() }
    e.digest = digest(e.id, e.seq, e.data)
    await assert.rejects(channel({ ...partial, events: [e] }), /conflict/)
    await assert.rejects(
      channel({ ...partial, events: [{ ...e, digest: sha('mismatch') }] }),
      /bad_hash/,
    )
    assert.equal((await api(b)).streams.length, 0)
    await api(b, { op: 'view', id }, 403)
    await channel({ ...partial, events: [events[1]] })
    await assert.rejects(
      channel({ type: 'commit', id, ticket: start.ticket, cursor: 1, head: first.chain }),
      /incomplete/,
    )
    await channel({
      type: 'commit',
      id,
      ticket: start.ticket,
      cursor: 2,
      head: link(first.chain, events[1].digest),
    })
    channel.close()
    await eventually(async () => !(await api(a)).devices[0].online)
    assert.equal((await api(b, { op: 'view', id })).messages[0].text, 'offline question')
    const q = await api(b, { op: 'branch', id, mode: 'source', question: 'queued' })
    const sent = await api(b, { op: 'branch', id, mode: 'source', question: 'running' })
    const active = await dial(h.url, device)
    const job = (await active({ type: 'receive' })).job
    await api(a, { op: 'withdraw', id })
    assert.equal((await active({ type: 'receive' })).job, null)
    await assert.rejects(active({ type: 'result', id: job.id, answer: 'late answer' }), /stopped/)
    await assert.rejects(active({ type: 'resume', id }), /stopped/)
    await db.tx(b.id, async (t) => {
      assert.equal(
        (
          await t.q("SELECT * FROM jobs WHERE id=ANY($1::uuid[]) AND state='cancelled'", [
            q.job,
            sent.job,
          ])
        ).length,
        2,
      )
      assert.equal((await t.q('SELECT * FROM turns')).length, 0)
    })
    active.close()
  },
)

test(
  'signed managed DSH → checkpoint → offline-readable history → two isolated branches → revoke',
  { skip: !process.env.DSH_TEST_DB },
  async (t) => {
    const h = await lab()
    t.after(() => h.close())
    const {
      users: [a, b, c],
      api,
      bind,
      device,
    } = h
    const org = await h.group([a, b, c])
    const d = await bind(a)
    await api(a, { op: 'bind', code: d.code }, 400)
    const bDevice = await bind(b)
    const messages = ['路线 A 延迟多少？', '12 分钟']
    const s = await h.publish(a, org, [{ kind: 'member', subject: b.id }], messages)
    const id = s.id
    const content = (u) => api(u, { op: 'view', id })
    assert.deepEqual(
      (await content(b)).messages.map((m) => m.text),
      messages,
    )
    assert.equal((await api(c)).streams.length, 0)
    await api(c, { op: 'view', id }, 403)
    messages.push('新的任务', '明天复查')
    await eventually(async () => (await api(b)).streams[0].cursor === 5)
    for (const mode of ['source', 'own']) {
      const br = await api(b, {
        op: 'branch',
        id,
        mode,
        target: bDevice.instance,
        question: '如何处理？',
      })
      await eventually(
        async () => (await api(b)).branches.find((x) => x.id === br.id)?.state === 'complete',
      )
      const snap = await api(b, { op: 'openBranch', id: br.id })
      assert.equal(snap.source.length, 4)
      assert.equal(snap.turns.at(-1).kind, 'assistant')
      assert.equal(h.calls.at(-1).workspace, mode === 'own' ? b.key : a.key)
      assert.ok(h.calls.at(-1).messages[0].text.includes(messages[0]))
      assert.equal((await content(a)).messages.length, 4)
      await api(a, { op: 'openBranch', id: br.id }, 403)
    }
    await api(a, { op: 'withdraw', id })
    await api(b, { op: 'view', id }, 403)
    assert.equal((await api(b)).streams.length, 0)
    const frozen = (await api(b)).branches
    assert.ok(frozen.length === 2 && frozen.every((x) => x.frozen))
    await api(b, { op: 'ask', id: frozen[0].id, question: '继续' }, 409)
    await eventually(
      async () => (await device(a, { op: 'status' })).streams[0].status === 'stopped',
    )
  },
)
run(
  'suspend/resume, recheck permissions on membership change and instance revocation',
  async (h) => {
    const {
      users: [a, b, c],
      api,
      device,
    } = h
    const org = await h.group([a, b, c])
    const da = await h.bind(a)
    const messages = ['first', 'second']
    const s = await h.publish(a, org, [{ kind: 'organization', subject: org }], messages)
    await api(b, { op: 'pause', id: s.id }, 403)
    await api(a, { op: 'pause', id: s.id })
    await api(b, { op: 'view', id: s.id }, 403)
    messages.push('next', 'later')
    await eventually(async () => (await device(a, { op: 'status' })).streams[0].status === 'paused')
    assert.equal((await api(a)).streams[0].cursor, 3)
    await api(a, { op: 'resume', id: s.id })
    await eventually(async () => (await api(b)).streams[0]?.cursor === 5)
    await api(a, { op: 'remove', org, uid: b.id })
    await api(b, { op: 'view', id: s.id }, 403)
    c.blocked = true
    await h.gw.publish()
    await api(c, { op: 'view', id: s.id }, 401)
    c.blocked = false
    await h.gw.publish()
    await api(c, { op: 'view', id: s.id })
    await api(a, { op: 'revokeInstance', id: da.instance })
    await api(c, { op: 'view', id: s.id }, 403)
    await eventually(async () => !(await device(a, { op: 'status' })).bound)
  },
)
run('snapshot upgrades are explicit, no automatic inheritance of future messages', async (h) => {
  const {
    users: [a, b],
    api,
  } = h
  const org = await h.group()
  await h.bind(a)
  const messages = ['one', 'two']
  const s = await h.publish(a, org, [user(b)], messages)
  const request = await api(b, { op: 'branch', id: s.id, mode: 'source', question: 'snapshot?' })
  await eventually(async () => (await api(b)).branches[0]?.state === 'complete')
  messages.push('three', 'four')
  await eventually(async () => (await api(b)).streams[0]?.cursor === 5)
  const open = () => api(b, { op: 'openBranch', id: request.id })
  const before = await open()
  assert.equal(before.source.length, 2)
  assert(before.newer)
  await api(b, { op: 'advance', id: request.id })
  assert.equal((await open()).source.length, 4)
  await api(b, { op: 'ask', id: request.id, question: 'after upgrade?' })
  await eventually(async () => h.calls.length === 2)
  assert.ok(h.calls[1].messages[0].text.includes('three'))
})

run(
  'revoking capabilities blocks pending actions, preserves other grants and retires local state',
  async (h) => {
    const {
      users: [a, b, c],
      api,
      device,
    } = h
    const org = await h.group([a, b, c])
    const d = await h.bind(a),
      other = await h.bind(b)
    const s = await h.publish(a, org, [user(c)], ['review', 'accepted'])
    const req = {
      op: 'request',
      org,
      dsh: other.instance,
      target: d.instance,
      stream: s.id,
      purpose: 'review',
      caps: [read, action],
      expires: until(),
    }
    const { id } = await api(b, req)
    await api(a, {
      op: 'approve',
      id,
      stream: s.id,
      first: 1,
      caps: req.caps,
      expires: req.expires - 1000,
    })
    const pending = await api(b, { ...req, action: true })
    const grant = (await api(a)).rights.find((r) => r.subject === b.id)
    await api(a, { op: 'removeGrant', id: s.id, grant: grant.id })
    assert((await api(b)).applications.every((r) => r.status === 'revoked' && !r.purpose))
    await api(
      a,
      {
        op: 'approve',
        id: pending.id,
        stream: s.id,
        first: 1,
        caps: req.caps,
        expires: req.expires - 1000,
      },
      403,
    )
    await api(c, { op: 'view', id: s.id })
    await api(a, { op: 'withdraw', id: s.id })
    assert(!(await api(a)).streams.some((x) => x.title === s.title))
    await eventually(
      async () => (await device(a, { op: 'status' })).streams[0].status === 'stopped',
    )
    assert(!JSON.stringify(h.disks.get(a.key)).includes(s.session))
    assert.equal(h.calls.length, 0)
  },
)
run(
  'expiry blocks reading before background cleanup and new account permissions never disclose by default',
  async (h) => {
    const {
      users: [a, b, c],
      api,
      db,
    } = h
    const org = await h.group([a, b, c])
    await h.bind(a)
    const s = await h.publish(a, org, [user(b)], ['one', 'two'])
    await api(c, { op: 'view', id: s.id }, 403)
    await db.tx(a.id, (t) =>
      t.q("UPDATE rights SET expires=now()-interval '1 second' WHERE stream=$1", s.id),
    )
    await api(b, { op: 'view', id: s.id }, 403)
    await api(b, { op: 'branch', mode: 'source', id: s.id, question: 'do not deliver' }, 403)
    await db.tx(null, (t) => t.q('SELECT housekeeping()'))
    const record = (await api(a)).streams[0]
    assert.equal(record.phase, 'expired')
    assert(+new Date(record.purge_at) > Date.now() + 23 * 3600000)
    assert.equal(h.calls.length, 0)
  },
)
