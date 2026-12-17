import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

// Exercise the shipped DSH client factory, including its postMessage and paging boundaries.
const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
function setup(events) {
  const origin = 'https://preview.invalid'
  const pending = Promise.withResolvers()
  const sent = []
  const parent = {
    postMessage(msg, target) {
      assert.equal(target, origin)
      sent.push(structuredClone(msg))
      if (msg.type === 'yg-history') pending.resolve(structuredClone(msg))
    },
  }
  let receive, plugin
  const window = {
    __ModuleLoader__: {
      load: ({ factory }) => {
        plugin = factory(() => ({}))
      },
    },
    removeEventListener(type, handler) {
      if (type === 'message' && handler === receive) receive = undefined
    },
    addEventListener(type, handler) {
      if (type === 'message') receive = handler
    },
  }
  runInNewContext(client, {
    window,
    parent,
    location: { origin },
    AbortSignal,
    TextEncoder,
    crypto,
    setTimeout,
    clearTimeout,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    document: {
      createElement: () => ({ remove() {} }),
      documentElement: { setAttribute() {}, toggleAttribute() {}, removeAttribute() {} },
      head: { append() {} },
      querySelectorAll: () => [],
    },
  })
  // Only the narrow interfaces borrowed from the pinned DSH host are mocked.
  const items = []
  const removed = new Set()
  const cleanups = []
  const state = { phase: 'loading', ids: ['private'], byId: { private: {} } }
  const session = {
    installWindow(records) {
      this.records = structuredClone(records)
    },
  }
  const selection = { sessionId: 'private' }
  const slots = []
  let hydrate
  const ctx = {
    remote: { session: { events } },
    layout: {
      panelInfo: {
        subscribe() {
          return () => {}
        },
        getSnapshot: () => ({ activePanelId: null }),
      },
    },
    slots: {
      inject: (_, run) => run(),
      register: (meta) => slots.push(meta),
    },
    sessions: {
      list: {
        getSnapshot: () => state,
        subscribe() {
          return () => {}
        },
      },
      handleSessionAdded(data) {
        state.byId[data.sessionId] = data
        state.ids = Object.keys(state.byId)
      },
      handleSessionRemoved(id) {
        delete state.byId[id]
        state.ids = Object.keys(state.byId)
      },
      retain(id, options) {
        assert.equal(options.connection, false)
        assert.equal(options.source, 'ygShared')
        return {
          binding: { session, ctx: {} },
          release() {
            session.released = true
          },
        }
      },
    },
    workspaces: {
      list: {
        subscribe(fn) {
          hydrate = fn
          return () => {}
        },
        getSnapshot: () => ({ phase: state.phase, items, archivedSessionIds: [] }),
        upsertView(w) {
          // The real DSH workspace list rejects older updates and removed IDs.
          if (removed.has(w.workspaceId)) return
          if (items.length && Date.parse(items[0].updatedAt) > Date.parse(w.updatedAt)) return
          items.splice(0, items.length, structuredClone(w))
        },
        removeView(id) {
          removed.add(id)
          items.length = 0
        },
      },
    },
    uiWorkspace: {
      selection: {
        getSnapshot: () => selection,
        subscribe() {
          return () => {}
        },
      },
      openSession(id) {
        selection.sessionId = id
      },
      view: { setGroupExpanded() {} },
    },
    remoteAccess: { source: () => true },
    contextMenus: { register() {} },
    conversation: {
      input: {
        for: () => ({
          setDraft(value) {
            session.draft = value
          },
        }),
      },
    },
    effect: (run) => {
      const cleanup = run()
      if (cleanup) cleanups.push(cleanup)
    },
  }
  plugin.apply(ctx)
  const ready = () => {
    state.phase = 'ready'
    hydrate()
  }
  const send = (data, overrides = {}) => receive({ origin, source: parent, data, ...overrides })
  const request = { type: 'yg-read-history', sessionId: 'session-a', requestId: 'r1' }
  return {
    send,
    request,
    reply: pending.promise,
    ready,
    items,
    state,
    session,
    selection,
    slots,
    sent,
    ctx,
    unload: () =>
      cleanups
        .splice(0)
        .reverse()
        .forEach((fn) => fn()),
    reload: () => plugin.apply(ctx),
  }
}
const user = (seq, text, kind = 'user') => ({
  type: 'event',
  event: {
    seq,
    type: 'user/message',
    surfaceOp: 'append',
    data: {
      source: { kind },
      content: [
        { type: 'text', text },
        { type: 'file', text: 'private file' },
      ],
    },
  },
})
const page = (records, hasMore = false, cursor = 99) => ({
  ok: true,
  value: { records, hasMore, cursor },
})

test('history requires an authorized parent, pins pages, preserves order and only shares visible Q&A', async () => {
  const reads = []
  const { send, request, reply } = setup(async (args) => {
    reads.push(args)
    if (reads.length === 1)
      return page(
        [
          user(80, '回合问题'),
          {
            type: 'event',
            event: {
              seq: 81,
              type: 'assistant/message',
              surfaceOp: 'append',
              data: {
                message: {
                  content: [
                    { type: 'reasoning', text: 'hidden' },
                    { type: 'text', text: '答' },
                    { type: 'toolCall', text: 'tool' },
                    { type: 'text', text: '复' },
                  ],
                },
              },
            },
          },
          {
            type: 'event',
            event: {
              seq: 82,
              type: 'assistant/message',
              surfaceOp: 'replace',
              data: { message: { content: [{ type: 'text', text: 'summary' }] } },
            },
          },
          user(83, 'runtime', 'runtime-context'),
          user(84, 'skills', 'skill-catalog'),
          {
            type: 'event',
            event: {
              seq: 85,
              type: 'system/message',
              surfaceOp: 'append',
              data: { content: [{ type: 'text', text: 'system' }] },
            },
          },
        ],
        true,
      )
    return page(Array.from({ length: 80 }, (_, i) => user(i, '用户' + i)))
  })
  send(request)
  send({ type: 'yg-inbox', enabled: true, models: false, rooms: [], share: true })
  send(request, { origin: 'https://wrong.invalid' })
  send(request, { source: {} })
  assert.equal(reads.length, 0)
  send(request)
  const result = await reply
  assert.equal(reads.length, 2)
  assert.equal(reads[1].beforeSeq, 80)
  assert.equal(reads[1].throughSeq, 99)
  assert.equal(result.requestId, 'r1')
  assert.equal(result.sessionId, request.sessionId)
  assert.equal(result.transcript.length, 82)
  assert.deepEqual(
    result.transcript.slice(0, 80),
    Array.from({ length: 80 }, (_, i) => ({ role: 'user', text: '用户' + i })),
  )
  assert.deepEqual(result.transcript.slice(-2), [
    { role: 'user', text: '回合问题' },
    { role: 'assistant', text: '答复' },
  ])
})

test('overlap, failed pages and over-limit history cannot leak partial results', async () => {
  for (const [next, error] of [
    [page([user(90, 'overlap')]), 'read'],
    [page([], true), 'read'],
    [page([user(2, 'bad')], false, 100), 'read'],
    [{ ok: false }, 'read'],
    [page([user(1, '文'.repeat(700000))]), 'limit'],
  ]) {
    const { send, request, reply } = setup(async ({ beforeSeq }) =>
      beforeSeq ? next : page([user(90, 'last')], true),
    )
    send({ type: 'yg-inbox', enabled: true, models: false, rooms: [], share: true })
    send(request)
    const result = await reply
    assert.equal(result.error, error)
    assert(!result.transcript)
  }
})

test('shared tree hydrates a native session, routes text once and drops the room on revocation', async () => {
  const { send, ready, items, state, session, selection, slots, sent, ctx } = setup(assert.fail)
  const room = { id: 'room1', title: '评审', updatedAt: '2026-01-01T00:00:00Z', revision: 1 }
  const inbox = {
    type: 'yg-inbox',
    enabled: true,
    share: true,
    models: false,
    rooms: [room],
    active: room.id,
  }
  const thread = {
    names: { owner: '甲', peer: '乙' },
    creator: 'owner',
    targets: ['peer'],
    transcript: [
      { role: 'user', text: '问' },
      { role: 'assistant', text: '答' },
    ],
    messages: [
      {
        id: 'q1',
        createdAt: room.updatedAt,
        body: '追问',
        sender: 'peer',
        replies: ['owner', 'peer'].map((agent) => ({
          state: 'done',
          agent,
          answer: '回复' + agent,
          updatedAt: room.updatedAt,
        })),
      },
    ],
  }
  const update = { type: 'yg-thread', id: room.id, revision: 1, thread }
  send(inbox)
  send(update)
  assert.equal(items.length, 0)
  ready()
  assert.equal(items[0].title, '共享会话')
  const sid = 'yg-room-room1'
  assert.deepEqual(items[0].sessionIds, [sid])
  assert.equal(selection.sessionId, sid)
  assert.equal(state.byId[sid].projections.values.title, '评审')
  assert.equal(
    slots.some(
      (s) =>
        s.name === 'sidebar.footer.action' ||
        (s.name === 'main' && !['yg-models', 'yg-disclosures'].includes(s.key)),
    ),
    false,
  )
  assert.ok(slots.some((s) => s.name === 'main' && s.key === 'yg-disclosures'))
  assert.ok(slots.some((s) => s.name === 'sidebar.panellist' && s.label?.() === 'DSH 注册站'))
  assert.ok(slots.some((s) => s.name === 'conversation.input.right'))
  assert.equal(ctx.remoteAccess.source('session', sid, 'session/delete').getSnapshot(), false)
  assert.equal(ctx.remoteAccess.source('session', 'private', 'session/delete'), true)
  await session.doOpen()
  const messages = session.records.map((r) => r.event).filter((e) => e.surfaceOp === 'append')
  assert.deepEqual(
    messages.map((e) => (e.data.message ?? e.data).content[0].text),
    ['问', '答', '追问', '回复owner', '回复peer'],
  )
  const prompt = session.remote.session.prompt
  assert.equal((await prompt({ requestId: 'file', content: [{ type: 'file' }] })).ok, false)
  const request = { requestId: 'r', content: [{ type: 'text', text: '继续' }] }
  const receipt = prompt(request)
  const posted = sent.at(-1)
  assert.equal(posted.type, 'yg-prompt')
  assert.deepEqual(posted.targets, ['peer'])
  assert.equal(posted.text, '继续')
  send({ type: 'yg-receipt', id: room.id, requestId: 'r', message: 'q2' })
  assert.equal((await receipt).ok, true)
  send({ ...inbox, rooms: [{ ...room, revision: 2 }] })
  send(update)
  assert.equal(session.records.length, 0, 'old ACL responses must be ignored')
  send({ ...update, revision: 2 })
  const pending = prompt({ ...request, requestId: 'pending' })
  send({ ...inbox, active: undefined, rooms: [] })
  assert.equal((await pending).ok, false)
  assert.equal(selection.sessionId, 'private')
  assert.equal(session.released, true)
  assert.equal(session.draft, '')
  assert.deepEqual(session.records, [])
  assert.deepEqual(state.ids, ['private'])
  assert.deepEqual(items[0].sessionIds, [])
  assert.equal((await prompt(request)).ok, false)
  send({ ...inbox, active: undefined, enabled: false, rooms: [] })
  assert.equal(items.length, 0)
})

test('a hot-loaded plugin never submits legacy or invalid room metadata to DSH', () => {
  const { send, ready, items, state, selection } = setup(assert.fail)
  const old = { id: 'legacy', title: '旧会话', owned: true, native: 'private' }
  const inbox = { type: 'yg-inbox', enabled: true, share: true, active: old.id, rooms: [old] }
  ready()
  for (const fields of [
    {},
    { revision: 1, updatedAt: 'invalid' },
    { revision: -1, updatedAt: '2026-01-01T00:00:00Z' },
  ]) {
    send({
      ...inbox,
      ...(fields.revision !== undefined ? { models: false } : {}),
      rooms: [{ ...old, ...fields }],
    })
    assert.deepEqual(state.ids, ['private'])
    assert.equal(items.length, 0)
    assert.equal(selection.sessionId, 'private')
  }
  send({
    ...inbox,
    models: false,
    rooms: [{ ...old, revision: 1, updatedAt: '2026-01-01T00:00:00Z' }],
  })
  assert.equal(selection.sessionId, 'yg-room-legacy')
  assert.equal(items.length, 1)
})

test('removing the newest room replaces the folder contents even when the visible date moves back', () => {
  const { send, ready, items, state } = setup(assert.fail)
  const newer = { id: 'a', title: '新', revision: 1, updatedAt: '2026-01-02T00:00:00Z' }
  const older = { ...newer, id: 'b', title: '旧', updatedAt: '2026-01-01T00:00:00Z' }
  const inbox = { type: 'yg-inbox', enabled: true, share: true, models: false }
  ready()
  for (const rooms of [[newer, older], [older], [], [older]]) {
    send({ ...inbox, rooms })
    assert.equal(items.length, 1)
    assert.deepEqual(
      items[0].sessionIds,
      rooms.map((r) => 'yg-room-' + r.id),
    )
    assert.deepEqual(state.ids, ['private', ...items[0].sessionIds])
  }
})

test('unload releases shared rows, listeners and actions and can hot-load again', () => {
  const { send, ready, items, state, selection, unload, reload, ctx } = setup(assert.fail)
  const room = { id: 'hot', title: '交接', revision: 1, updatedAt: '2026-02-02T00:00:00Z' }
  const inbox = {
    type: 'yg-inbox',
    enabled: true,
    share: true,
    models: false,
    active: 'hot',
    rooms: [room],
  }
  ready()
  send(inbox)
  assert.equal(selection.sessionId, 'yg-room-hot')
  unload()
  assert.equal(items.length, 0)
  assert.equal(selection.sessionId, 'private')
  assert.deepEqual(state.ids, ['private'])
  assert.equal(ctx.remoteAccess.source('session', 'yg-room-hot', 'session/delete'), true)
  reload()
  send(inbox)
  assert.equal(items.length, 1)
  assert.equal(selection.sessionId, 'yg-room-hot')
  assert.deepEqual(items[0].sessionIds, ['yg-room-hot'])
  unload()
})

test('revocation during a history preview prevents further reads and late answers after regrant', async () => {
  const gate = Promise.withResolvers()
  let reads = 0
  const { send, request, sent } = setup(async () => {
    if (++reads === 1) return gate.promise
    return page([user(1, '不应读取')])
  })
  const inbox = { type: 'yg-inbox', enabled: true, share: true, models: false, rooms: [] }
  send(inbox)
  send(request)
  assert.equal(reads, 1)
  send({ ...inbox, share: false })
  send(inbox)
  gate.resolve(page([user(80, '不应返回')], true))
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(reads, 1)
  assert.equal(
    sent.some((m) => m.type === 'yg-history'),
    false,
  )
})

test('bad envelopes never enable a private history preview or duplicate a session', () => {
  let reads = 0
  const { send, ready, request, items, state } = setup(async () => {
    reads++
    return page([])
  })
  ready()
  const room = { id: 'room', title: '旧会话', revision: 1, updatedAt: '2026-01-01T00:00:00Z' }
  for (const extra of [
    { enabled: false },
    { enabled: true, models: false, rooms: [room, room] },
    { enabled: true, models: false, rooms: [{ ...room, title: undefined }] },
    { enabled: true, models: false, rooms: [{ ...room, revision: Number.MAX_SAFE_INTEGER + 1 }] },
  ]) {
    send({ type: 'yg-inbox', share: true, ...extra })
    send(request)
    assert.deepEqual(state.ids, ['private'])
    assert.equal(items.length, 0)
  }
  assert.equal(reads, 0)
})
