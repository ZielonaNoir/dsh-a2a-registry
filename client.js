// DSH Web lazy factory. React and the settings page come from the running host.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-yaoguang-team',
  factory(require) {
    const { createElement: h, Fragment, useSyncExternalStore } = require('react')
    const models = 'yg-models'
    const send = (type, detail = {}) => {
      if (parent !== window) parent.postMessage({ type, ...detail }, location.origin)
    }
    const listeners = new Set()
    let snapshot = { rooms: [], enabled: false, share: false }
    const subscribe = (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    }
    const useInbox = () => useSyncExternalStore(subscribe, () => snapshot)
    // The prefix never aliases a DSH host session. No shared content or path is
    // materialized in a member's personal DSH home.
    const folder = 'yg-shared'
    const prefix = 'yg-room-'
    const virtual = (id) => typeof id === 'string' && id.startsWith(prefix)
    const publish = (value) => {
      snapshot = value
      listeners.forEach((fn) => fn())
    }
    const nameOf = (t, id) => t.names[id] || '已删除成员'
    const reasons = {
      expired: '模型服务套餐已到期，续费后可重试。',
      credential: '请联系 Agent 所有者检查 API 密钥。',
      unavailable: '暂时无法连接 Agent。',
      busy: 'Agent 正忙，请稍后重试。',
      model_config: '请联系 Agent 所有者配置默认模型。',
      revoked: '成员或 Agent 授权已变更。',
      interrupted: '请求中断，未收到完整回复。',
    }
    // Keep user text verbatim. Attribution and delivery status are native Chat
    // action contributions, never prepended to the text sent to an Agent.
    function journal(t, receipts) {
      const records = []
      const authors = new Map()
      const replies = new Map()
      let turn = 0
      const step = 1
      let time = 0
      function add(type, data, message = false) {
        const event = { type, data, seq: records.length, time }
        if (message) event.surfaceOp = 'append'
        records.push({ type: 'event', event })
      }
      function close() {
        if (!turn) return
        add('step/end', { turn, step })
        add('turn/end', { turn, reason: { kind: 'completed' } })
      }
      function start(when) {
        close()
        time = when
        turn++
        add('turn/start', { turn })
        add('step/start', { turn, step })
      }
      function question(id, who, text, when, rpcId) {
        start(when)
        authors.set(id, who)
        add(
          'user/message',
          {
            role: 'user',
            id,
            source: { kind: 'user', ...(rpcId ? { rpcId } : {}) },
            content: [{ type: 'text', text }],
          },
          true,
        )
      }
      function answer(id, who, text, when) {
        if (!turn || records.at(-1)?.event.type === 'assistant/message') start(when)
        time = when
        authors.set(id, who)
        add(
          'assistant/message',
          {
            turn,
            step,
            stream: [],
            message: {
              role: 'assistant',
              id,
              source: { kind: 'model', provider: '摇光', model: who },
              content: [{ type: 'text', text }],
            },
          },
          true,
        )
      }
      for (const [i, item] of t.transcript.entries()) {
        const who = nameOf(t, t.creator)
        const id = 'history-' + i
        if (item.role === 'user') question(id, who, item.text, 0)
        else answer(id, who + ' 的 Agent', item.text, 0)
      }
      // Never attribute a shared response to the last imported question.
      for (const m of t.messages) {
        const id = 'question-' + m.id
        question(id, nameOf(t, m.sender), m.body, Date.parse(m.createdAt), receipts.get(m.id))
        replies.set(id, m)
        for (const a of m.replies)
          if (a.state === 'done') {
            answer(
              'reply-' + m.id + '-' + a.agent,
              nameOf(t, a.agent) + ' 的 Agent',
              a.answer,
              Date.parse(a.updatedAt),
            )
          }
      }
      close()
      return { records, authors, replies }
    }
    const icon =
      (path) =>
      ({ size = 16 }) =>
        h(
          'svg',
          {
            width: size,
            height: size,
            viewBox: '0 0 24 24',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.75,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': true,
          },
          h('path', { d: path }),
        )
    return {
      inject: [
        'slots',
        'layout',
        'remote',
        'remote.session',
        'sessions',
        'workspaces',
        'uiWorkspace',
        'remoteAccess',
        'conversation',
        'contextMenus',
      ],
      apply(ctx) {
        const current = () => ctx.layout.panelInfo.getSnapshot().activePanelId
        const open = (id) => {
          if (current() !== id) ctx.layout.selectPanel(id)
        }
        function Models({ renderFactorySlot }) {
          const { enabled } = useInbox()
          return h(
            'div',
            {
              style: {
                overflow: 'auto',
                width: '100%',
                height: '100%',
                minWidth: 0,
              },
            },
            h(
              'div',
              {
                style: {
                  maxWidth: 900,
                  margin: '0 auto',
                  padding: 'clamp(16px,4vw,48px)',
                },
              },
              h(
                'div',
                {
                  style: {
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    marginBottom: 10,
                  },
                },
                h(
                  'h2',
                  { style: { fontSize: 22, fontWeight: 600, margin: 0, flex: 1 } },
                  '模型网关',
                ),
                enabled && control('我的 Agent', () => send('yg-profile'), '我的 Agent'),
                h(
                  'button',
                  {
                    type: 'button',
                    onClick: () => open(null),
                    style: {
                      border: '1px solid color-mix(in srgb, currentColor 16%, transparent)',
                      borderRadius: 8,
                      padding: '7px 11px',
                      fontSize: 13,
                      cursor: 'pointer',
                      background: 'transparent',
                      color: 'inherit',
                    },
                  },
                  '返回会话',
                ),
              ),
              h(
                'p',
                {
                  style: {
                    fontSize: 14,
                    lineHeight: 1.65,
                    opacity: 0.72,
                    margin: '0 0 28px',
                  },
                },
                '添加自定义模型 API，选择 OpenAI Chat Completions 或 Responses，填写公网 HTTPS 地址、API 密钥和模型 ID。保存后，返回会话，在输入框下方选定默认模型。你的协作 Agent 也会使用它。',
              ),
              renderFactorySlot('settings.section.view', {
                id: 'models',
                close: () => open(null),
              }),
            ),
          )
        }
        // Only explicit row actions carry a local reference. URL fragments never
        // enter HTTP requests, reverse proxy logs or registry indexes.
        const registry = 'yg-disclosures'
        const disclosurePath = 'M12 16V3m-5 5 5-5 5 5M4 13v7h16v-7'
        const Disclose = icon(disclosurePath)
        const isNative = (id) => /^session-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
        let disclosure = null
        function showDisclosure(id) {
          if (!snapshot.share || !isNative(id)) return
          disclosure = id
          if (current() !== registry) open(registry)
          publish({ ...snapshot })
        }
        function Registry() {
          const { share } = useInbox()
          const sid = share && disclosure
          return h('iframe', {
            title: 'DSH 注册站',
            src: '/dsh-registry/' + (sid ? '#disclose=' + sid : ''),
            referrerPolicy: 'no-referrer',
            allow: 'clipboard-write',
            key: sid || registry,
            style: { border: 0, display: 'block', width: '100%', height: '100%' },
          })
        }
        const Share = icon(
          'M15 8a3 3 0 1 0 0-4 3 3 0 0 0 0 4ZM7 14a3 3 0 1 0 0-4 3 3 0 0 0 0 4Zm8 6a3 3 0 1 0 0-4 3 3 0 0 0 0 4ZM8 10l7-3M8 14l7 3',
        )
        const workspace = ctx.uiWorkspace
        const sessions = ctx.sessions
        const list = ctx.workspaces.list
        const selected = () => workspace.selection.getSnapshot().sessionId
        const rooms = new Map()
        const pending = new Map()
        let lastPrivate
        let syncing = false
        let route
        let waiting
        // DSH keeps removed workspace IDs until this page is reloaded. Only
        // the counter survives a hot reload, never membership or message data.
        const generation = Symbol.for('dsh-plugin-yaoguang-team.folder')
        function nextFolder() {
          const number = window[generation] ?? 0
          window[generation] = number + 1
          return number ? folder + '-' + number : folder
        }
        let folderId = nextFolder()
        let previewGeneration = 0
        const denied = () =>
          Promise.resolve({
            ok: false,
            error: { code: 'gateway/forbidden', message: '共享会话仅支持问答文字。' },
          })
        const reject = (message) => ({
          ok: false,
          error: { code: 'gateway/invalid-request', message },
        })
        function prompt(row, { requestId, content }) {
          const t = snapshot.thread
          if (
            !t ||
            row.id !== snapshot.active ||
            row.sid !== selected() ||
            row !== rooms.get(row.id)
          )
            return reject('请重新打开共享会话。')
          if (!t.targets.length) return reject('请先选择可用的 Agent。')
          if (content.some((p) => p.type !== 'text'))
            return reject('共享会话仅支持文字。请移除附件后重试。')
          const text = content
            .map((p) => p.text)
            .join('')
            .trim()
          if (!text || text.length > 6000) return reject('请输入 1 至 6000 个字符。')
          // Reuse a nonce after an ambiguous timeout so a retry cannot bill twice.
          const fingerprint = JSON.stringify([text, t.targets])
          if (row.draft?.fingerprint !== fingerprint)
            row.draft = { fingerprint, nonce: crypto.randomUUID() }
          return new Promise((resolve) => {
            const finish = (receipt) => {
              clearTimeout(timer)
              pending.delete(requestId)
              if (!receipt.message || rooms.get(row.id) !== row)
                return resolve(reject(receipt.error || '发送未确认，请稍后重试。'))
              row.draft = undefined
              row.receipts.set(receipt.message, requestId)
              resolve({ ok: true, value: { accepted: true } })
              // An SSE update can arrive before its HTTP acknowledgement.
              if (row.thread?.messages.some((m) => m.id === receipt.message))
                renderThread(row, row.thread)
            }
            const timer = setTimeout(() => finish({}), 20000)
            pending.set(requestId, { id: row.id, finish })
            send('yg-prompt', {
              id: row.id,
              revision: row.revision,
              requestId,
              nonce: row.draft.nonce,
              text,
              targets: t.targets,
            })
          })
        }
        function renderThread(row, t, error = false) {
          row.thread = t
          const content = t ? journal(t, row.receipts) : undefined
          const records = content?.records || []
          if (selected() === row.sid) publish({ ...snapshot, thread: t, content, error })
          row.ref.binding.session.installWindow(records, false)
          for (const m of t?.messages ?? []) row.receipts.delete(m.id)
        }
        // Adapter for the pinned DSH 0.3.0-rc.2 ClientSession. A disconnected
        // reference owns the exact generation. Only that instance uses the
        // in-memory journal and team transport; the private host stays untouched.
        function retain(room, sid) {
          const ref = sessions.retain(sid, { source: 'ygShared', connection: false })
          const session = ref.binding.session
          const row = { id: room.id, sid, ref, receipts: new Map(), revision: room.revision }
          session.remote = {
            session: {
              prompt: (request) => prompt(row, request),
              attachment: denied,
              rename: denied,
              cancel: denied,
              updateQueue: denied,
            },
            commands: { execute: denied },
          }
          session.doOpen = async () => {
            session.openState = 'open'
            session.installWindow(
              row.thread ? journal(row.thread, row.receipts).records : [],
              false,
            )
          }
          return row
        }
        function forget(row) {
          for (const entry of pending.values())
            if (entry.id === row.id) entry.finish({ error: '共享权限已变更。' })
          ctx.conversation.input.for(row.ref.binding.ctx).setDraft('')
          row.receipts.clear()
          row.draft = undefined
          renderThread(row, undefined)
          rooms.delete(row.id)
          sessions.handleSessionRemoved(row.sid)
          row.ref.release()
        }
        function back() {
          const listState = sessions.list.getSnapshot()
          const first = listState.ids.find(
            (id) => !virtual(id) && !list.getSnapshot().archivedSessionIds.includes(id),
          )
          const id = lastPrivate && listState.byId[lastPrivate] ? lastPrivate : first
          if (id) workspace.openSession(id)
          else workspace.startSession(privateWorkspace())
        }
        function privateWorkspace() {
          const all = list.getSnapshot().items.filter((w) => w.workspaceId !== folderId)
          return (all.find((w) => w.sessionIds.includes(lastPrivate)) || all[0])?.workspaceId
        }
        const isSharedTarget = (kind, id) =>
          kind === 'workspace' ? id === folderId : kind === 'session' && virtual(id)
        // DSH's native workspace row invokes startSession and checks its own
        // resource permissions. Expose only actions implemented by the room API.
        function bindActions() {
          const access = ctx.remoteAccess
          const source = access.source
          const start = workspace.startSession
          const hide = { getSnapshot: () => false, subscribe: () => () => {} }
          access.source = function (kind, id, action) {
            if (
              isSharedTarget(kind, id) &&
              action !== 'session/create' &&
              action !== 'session/prompt' &&
              action !== 'session/follow' &&
              action !== 'session/events'
            )
              return hide
            return source.call(this, kind, id, action)
          }
          const connect = workspace.connectWorkspace
          workspace.connectWorkspace = function (id, options) {
            if (id === folderId) {
              const sid = selected()
              if (virtual(sid) && rooms.has(sid.slice(prefix.length))) return Promise.resolve(sid)
              send('yg-create')
              return Promise.reject(new Error('请先创建共享会话'))
            }
            return connect.call(this, id, options)
          }
          workspace.startSession = function (id, options) {
            if (id === folderId) {
              send('yg-create')
              return
            }
            return start.call(
              this,
              id ?? (virtual(selected()) ? privateWorkspace() : undefined),
              options,
            )
          }
          return () => {
            access.source = source
            workspace.startSession = start
            workspace.connectWorkspace = connect
          }
        }
        function syncTree() {
          if (
            syncing ||
            list.getSnapshot().phase !== 'ready' ||
            sessions.list.getSnapshot().phase !== 'ready'
          )
            return
          syncing = true
          try {
            const data = snapshot.enabled ? snapshot.rooms : []
            const ws = list.getSnapshot().items.find((w) => w.workspaceId === folderId)
            const valid = new Set(data.map((r) => r.id))
            const active = selected()
            if (active && !virtual(active)) lastPrivate = active
            if (virtual(active) && !valid.has(active.slice(prefix.length)) && rooms.size) back()
            for (const row of rooms.values()) if (!valid.has(row.id)) forget(row)
            if (!snapshot.enabled) {
              if (snapshot.models) open(models)
              else if (current() === models) open(null)
              route = undefined
              if (ws) {
                list.removeView(folderId)
                folderId = nextFolder()
              }
              return
            }
            const ids = []
            for (const r of data) {
              const sid = prefix + r.id
              ids.push(sid)
              const now = Date.parse(r.updatedAt)
              let row = rooms.get(r.id)
              if (
                !row ||
                !sessions.list.getSnapshot().byId[sid] ||
                row.revision !== r.revision ||
                row.title !== r.title ||
                row.updated !== now
              ) {
                sessions.handleSessionAdded({
                  sessionId: sid,
                  agentAvailable: false,
                  updatedAt: now,
                  blank: false,
                  running: false,
                  projections: {
                    kind: 'sequenced',
                    values: { title: r.title },
                    asOfSeq: r.revision,
                  },
                })
                if (!row) {
                  row = retain(r, sid)
                  rooms.set(r.id, row)
                }
                row.title = r.title
                row.updated = now
              }
              if (row.revision !== r.revision) {
                row.revision = r.revision
                renderThread(row, undefined)
              }
            }
            // DSH discards updates older than the installed folder. Revoking
            // the newest (or last) room must still remove its row immediately.
            const newest = data[0]?.updatedAt ?? new Date(0).toISOString()
            const when =
              ws && Date.parse(ws.updatedAt) >= Date.parse(newest) ? ws.updatedAt : newest
            if (!ws || ids.join() !== ws.sessionIds.join() || when !== ws.updatedAt) {
              list.upsertView({
                workspaceId: folderId,
                title: '共享会话',
                path: '/共享会话',
                sessionIds: ids,
                createdAt: ws?.createdAt || when,
                updatedAt: when,
              })
              if (ids.length && !ws?.sessionIds.length)
                workspace.view.setGroupExpanded(folderId, true)
            }
            const next = snapshot.models ? models : (snapshot.active ?? null)
            if (next !== route) {
              route = next
              if (snapshot.models) open(models)
              else if (snapshot.active && rooms.has(snapshot.active)) {
                // DSH can restore a saved selection id before the Session exists.
                // Supersede the pending private restoration even if its id looks current.
                if (workspace.mainReference?.sessionId !== prefix + snapshot.active)
                  workspace.openSession(prefix + snapshot.active)
                else open(null)
                workspace.view.setGroupExpanded(folderId, true)
                document.documentElement.setAttribute('data-yg-shared', '')
              } else {
                if (virtual(selected())) back()
                if (current() === models) open(null)
              }
            }
            if (waiting) {
              const row = rooms.get(waiting.id)
              if (row && row.id === snapshot.active && waiting.revision === row.revision) {
                renderThread(row, waiting.thread, waiting.error)
                waiting = undefined
              }
            }
          } finally {
            syncing = false
          }
        }
        function select() {
          const sid = selected()
          if (!sid) return
          if (!virtual(sid)) lastPrivate = sid
          document.documentElement.toggleAttribute('data-yg-shared', virtual(sid))
          if (syncing || route === undefined) return
          const id = virtual(sid) ? sid.slice(prefix.length) : undefined
          if (id && rooms.has(id)) send('yg-room', { id })
          else if (!id && (snapshot.active || snapshot.models)) send('yg-panel-native')
        }
        const Users = icon(
          'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
        )
        const Robot = icon('M12 4v3M4 7h16v13H4zM9 12v2m6-2v2')
        function useRoom(sid) {
          const state = useInbox()
          if (state.upgrade) return { upgrade: true }
          if (!virtual(sid) || sid !== prefix + state.active) return {}
          const room = state.rooms.find((r) => r.id === state.active)
          if (!room) return {}
          return {
            ...state,
            room,
            act: (type, args = {}) => send(type, { id: room.id, revision: room.revision, ...args }),
          }
        }
        function control(label, action, children) {
          return h(
            'button',
            {
              type: 'button',
              title: label,
              'aria-label': label,
              className: 'yg-control',
              onClick: action,
            },
            children,
          )
        }
        ctx.slots.inject('conversation.input.placeholder', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.placeholder',
              select: ({ sessionId }) => (virtual(sessionId) ? {} : null),
            },
            () => h('span', null, '向所选 Agent 发送消息'),
          ),
        )
        function RoomActions({ ygId }) {
          const { room, thread: t, act } = useRoom(ygId)
          if (!room) return null
          return h(
            'div',
            { className: 'yg-actions' },
            room.owned &&
              room.native &&
              control('同步历史', () => act('yg-manage'), h('span', null, '同步历史')),
            room.owned && control('管理共享', () => act('yg-manage'), h(Share, {})),
            t &&
              control(
                '对话详情',
                () => act('yg-info'),
                h('span', { className: 'yg-actions' }, h(Users, {}), String(t.members)),
              ),
          )
        }
        function Target({ ygId }) {
          const { room, thread: t, act } = useRoom(ygId)
          if (!room || !t) return null
          const text =
            t.targets.length === 1
              ? nameOf(t, t.targets[0]) + ' 的 Agent'
              : t.targets.length
                ? t.targets.length + ' 个 Agent'
                : '选择 Agent'
          return control(
            '选择接收消息的 Agent',
            () => act('yg-targets'),
            h(
              'span',
              { className: 'yg-actions' },
              h(Robot, {}),
              h('span', { className: 'yg-label' }, text),
              h('span', { 'aria-hidden': true }, '⌄'),
            ),
          )
        }
        function Notice({ ygId }) {
          const { room, thread: t, act, error, upgrade } = useRoom(ygId)
          if (upgrade)
            return h(
              'div',
              { className: 'yg-notice' },
              '共享会话已更新，请保存草稿后刷新摇光。',
              control('刷新页面', () => parent.location.reload(), '刷新页面'),
            )
          if (!room) return null
          const note = error
            ? '暂时无法读取共享会话'
            : !t
              ? '正在读取共享会话…'
              : !t.available.length
                ? '暂无可用的 Agent，请检查授权。'
                : !t.targets.length
                  ? '请先选择接收消息的 Agent。'
                  : t.transcript.length
                    ? '原会话历史 · ' + t.transcript.length + ' 条'
                    : t.linked
                      ? '尚未同步原会话历史'
                      : ''
          return h(
            'div',
            { className: 'yg-notice' },
            note && h('span', null, note),
            error && control('重新加载', () => act('yg-reload'), '重新加载'),
            t?.more &&
              control(
                '查看更早消息',
                () => act('yg-older'),
                t.loading ? '加载中…' : '查看更早消息',
              ),
            t && h('span', null, '仅共享文字 · 成员可见'),
          )
        }
        function Author({ ygId, messageId }) {
          const { thread: t, content, act } = useRoom(ygId)
          const author = content?.authors.get(messageId)
          if (!author || !t) return null
          const msg = content.replies.get(messageId)
          return h(
            'span',
            {
              'data-action-ongoing': '',
              className: 'yg-author',
              'data-yg-source': messageId.startsWith('history-') ? 'history' : 'shared',
            },
            h('span', { className: 'yg-label', title: author }, author),
            msg?.replies
              .filter((a) => a.state !== 'done')
              .map((a) =>
                h(
                  'span',
                  { key: a.agent, className: 'yg-delivery', role: 'status' },
                  nameOf(t, a.agent) +
                    ' · ' +
                    (a.state === 'failed'
                      ? reasons[a.error] || '未收到回复'
                      : a.state === 'running'
                        ? '正在回复…'
                        : '排队中…'),
                  a.state === 'failed' &&
                    t.self === msg.sender &&
                    t.available.includes(a.agent) &&
                    control(
                      '重试',
                      () =>
                        act('yg-retry', { message: msg.id, agent: a.agent, attempt: a.attempt }),
                      '重试',
                    ),
                ),
              ),
          )
        }
        for (const [name, Component] of [
          ['conversation.session.header.actions', RoomActions],
          ['conversation.input.right', Target],
          ['conversation.input.dock', Notice],
          ['conversation.chat.user-actions', Author],
          ['conversation.chat.assistant-actions', Author],
        ])
          ctx.slots.inject(name, () =>
            ctx.slots.register(
              { name, id: 'yg-room', order: -10, inject: (ygId) => ({ ygId }) },
              Component,
            ),
          )
        for (const [key, glyph] of [
          ['yg.create', icon('M12 5v14M5 12h14')],
          ['yg.profile', Robot],
          ['yg.manage', Share],
        ])
          ctx.slots.inject('contextMenu.icon', () =>
            ctx.slots.register({ name: 'contextMenu.icon', key }, glyph),
          )
        ctx.effect(() =>
          ctx.contextMenus.register({
            id: 'yg.folder',
            target: 'workspace',
            order: 5,
            resolve: ({ workspaceId }) =>
              workspaceId === folderId
                ? [
                    {
                      id: 'create',
                      icon: { key: 'yg.create' },
                      label: '新建共享会话',
                      run: () => send('yg-create'),
                    },
                    {
                      id: 'profile',
                      icon: { key: 'yg.profile' },
                      label: '我的 Agent',
                      run: () => send('yg-profile'),
                    },
                  ]
                : [],
          }),
        )
        ctx.effect(() =>
          ctx.contextMenus.register({
            id: 'yg.room',
            target: 'session',
            order: 5,
            resolve: ({ sessionId }) => {
              const r = snapshot.rooms.find((x) => prefix + x.id === sessionId)
              return r?.owned
                ? [
                    {
                      id: 'manage',
                      icon: { key: 'yg.manage' },
                      label: '管理共享',
                      run: () => send('yg-manage', { id: r.id }),
                    },
                  ]
                : []
            },
          }),
        )
        function RowShare({ sessionId, displayTitle }) {
          const { rooms, share } = useInbox()
          if (virtual(sessionId)) {
            const r = rooms.find((r) => prefix + r.id === sessionId)
            return r?.owned
              ? h(
                  'button',
                  {
                    type: 'button',
                    title: '管理共享 · ' + r.title,
                    className: 'yg-share',
                    'data-shared': true,
                    onClick: (e) => {
                      e.stopPropagation()
                      send('yg-manage', { id: r.id })
                    },
                  },
                  h(Share, { size: 15 }),
                )
              : null
          }
          if (!share) return null
          const shared = rooms.find((r) => r.native === sessionId)
          const shareButton = h(
            'button',
            {
              className: 'yg-share',
              type: 'button',
              title: shared ? '管理共享' : '共享会话',
              'data-shared': !!shared,
              onClick: (e) => {
                e.stopPropagation()
                send('yg-share', {
                  sessionId,
                  title: displayTitle || shared?.title || '新会话',
                })
              },
            },
            h(Share, { size: 15 }),
          )
          if (!isNative(sessionId)) return shareButton
          return h(
            Fragment,
            null,
            h(
              'button',
              {
                className: 'yg-share yg-disclose',
                type: 'button',
                title: '披露对话',
                'aria-label': '披露对话',
                onClick: (event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  showDisclosure(sessionId)
                },
              },
              h(Disclose, { size: 15 }),
            ),
            shareButton,
          )
        }
        for (const name of [
          'sidebar.workspaces.session.row.action',
          'sidebar.session.row.trailing',
        ])
          ctx.slots.inject(name, () =>
            ctx.slots.register({ name, id: 'yg-share', order: 10 }, RowShare),
          )
        const panels = [
          [registry, 'DSH 注册站', -18, Registry, 'M3 5h18v6H3zM3 14h18v6H3zM6 8h2M6 17h2'],
          [
            models,
            '模型网关',
            -19,
            Models,
            'M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
          ],
        ]
        for (const [id, label, order, component, path] of panels) {
          ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: id }, component))
          ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register(
              {
                name: 'sidebar.panellist',
                id,
                order,
                label: () => label,
              },
              icon(path),
            ),
          )
        }
        // Read only on explicit preview. Never forward tools, reasoning, file blocks or system instructions.
        async function readHistory(sessionId, requestId) {
          const generation = ++previewGeneration
          const reply = (data) => {
            if (generation === previewGeneration && snapshot.share)
              send('yg-history', { sessionId, requestId, ...data })
          }
          try {
            const signal = AbortSignal.timeout(20000)
            const encoder = new TextEncoder()
            const transcript = []
            let bytes = 2
            let cut
            // DSH returns each page oldest first, starting with the newest page.
            // Hold the first cursor so a new private turn cannot enter an in-flight preview.
            for (let page = 0; page < 128; page++) {
              const result = await ctx.remote.session.events(
                { address: { kind: 'session', sessionId }, maxMessages: 80, ...cut },
                signal,
              )
              if (generation !== previewGeneration) return
              if (!result.ok) throw Error('history')
              const { records, cursor, hasMore } = result.value
              if (!Number.isSafeInteger(cursor) || (cut && cursor !== cut.throughSeq))
                throw Error('cursor')
              let beforeSeq = cut?.beforeSeq ?? cursor + 1
              for (let i = records.length - 1; i >= 0; i--) {
                const { event } = records[i]
                if (!Number.isSafeInteger(event.seq) || event.seq < 0 || event.seq >= beforeSeq)
                  throw Error('order')
                beforeSeq = event.seq
                if (event.surfaceOp !== 'append') continue
                const user = event.type === 'user/message' && event.data.source?.kind === 'user'
                if (!user && event.type !== 'assistant/message') continue
                const blocks = user ? event.data.content : event.data.message?.content
                const text = blocks
                  ?.filter((x) => x.type === 'text' && typeof x.text === 'string')
                  .map((x) => x.text)
                  .join('')
                if (!text?.trim()) continue
                if (text.includes('\0') || !text.isWellFormed()) throw Error('text')
                const turn = { role: user ? 'user' : 'assistant', text }
                bytes += encoder.encode(JSON.stringify(turn)).length + (transcript.length ? 1 : 0)
                if (transcript.length === 4096 || bytes > 2 * 1024 * 1024)
                  return reply({ error: 'limit' })
                transcript.push(turn)
              }
              if (!hasMore) return reply({ transcript: transcript.reverse() })
              if (!records.length || !beforeSeq) throw Error('page')
              cut = { throughSeq: cursor, beforeSeq }
            }
            reply({ error: 'limit' })
          } catch {
            reply({ error: 'read' })
          }
        }
        ctx.effect(() => {
          const style = document.createElement('style')
          style.textContent = `
            .yg-share,.yg-blank,.yg-control{border:0;background:transparent;color:inherit;display:inline-flex;align-items:center;justify-content:center;padding:4px;cursor:pointer;border-radius:6px;flex-shrink:0}
            .yg-share:hover,.yg-blank:hover,.yg-control:hover{background:color-mix(in srgb,currentColor 8%,transparent)}
            .yg-control{gap:5px;font-size:13px;line-height:20px;padding:3px 6px;white-space:nowrap;max-width:100%}
            .yg-actions,.yg-author,.yg-notice,.yg-delivery{display:flex;gap:6px;align-items:center;min-width:0}
            .yg-notice,.yg-author{font-size:12px;color:color-mix(in srgb,currentColor 73%,transparent);flex-wrap:wrap;line-height:1.45}
            .yg-notice{padding:2px 10px 7px;justify-content:center;gap:4px 12px}
            .yg-notice button,.yg-delivery button{color:#4386ec}
            .yg-delivery{flex-wrap:wrap}
            .yg-label{max-width:min(30vw,230px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
            .yg-share[data-shared=true]{color:#4386ec}
            /* Only the virtual folder lacks a location on the private filesystem. */
            [role=menu]:has([data-slot="contextMenu.icon"][data-plugin="dsh-plugin-yaoguang-team"]) [role=menuitem]:has([data-plugin="@deepseek-ai/dsh-client-ui-open-in-app"]){display:none}
            /* Native composer and message rows stay mounted. Host-local controls do not apply to team prompts. */
            html[data-yg-shared] [data-slot="main.conversation"] :is(
              [data-slot="conversation.input.model"],[data-slot="conversation.input.permission"],
              [data-slot="conversation.input.plan"],[data-slot="conversation.chat.aside"],
              [data-slot="conversation.session.header.utilities"],
              [data-slot="conversation.session.header"] [data-plugin="@deepseek-ai/dsh-client-ui-context-menu"],
              [data-slot="conversation.session.header.corner"],
              [data-plugin="@deepseek-ai/dsh-client-ui-message-feedback"],
              [data-slot="conversation.composer.bar"] [class$="_tools"]>button,
              [aria-label="在新对话中分支"],[aria-label="Fork in new chat"]
            ){display:none!important}
            html[data-yg-shared] [class*="_actions"]:has(.yg-author){opacity:1;visibility:visible;flex-wrap:wrap}
            html[data-yg-shared] [data-slot="conversation.chat.node"]:has([data-yg-source=history]) :is([class$="_timeStart"],[class$="_timeEnd"]),
            html[data-yg-shared] [data-slot="conversation.chat.node"]:has(>[data-turn-process]),
            html[data-yg-shared] [data-slot="conversation.composer.dock"]>[data-plugin="@deepseek-ai/dsh-client-ui-chat"]{display:none!important}
            @media(max-width:600px){.yg-control{font-size:12px;padding:3px 4px}.yg-actions{gap:3px}.yg-label{max-width:36vw}}
          `
          document.head.append(style)
          // DSH omits both trailing slots on a new row before the first prompt.
          function updateBlankRows() {
            document
              .querySelectorAll('[data-row-key^="session:"][role=treeitem]')
              .forEach((row) => {
                const button = row.querySelector('.yg-blank')
                if (
                  virtual(row.dataset.rowKey.slice(8)) ||
                  !snapshot.share ||
                  row.querySelector('.yg-share')
                ) {
                  button?.remove()
                  return
                }
                if (button) return
                const b = document.createElement('button')
                b.type = 'button'
                b.className = 'yg-blank'
                b.title = '共享会话'
                b.innerHTML =
                  '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="6" cy="12" r="3"/><circle cx="18" cy="5" r="3"/><circle cx="18" cy="19" r="3"/><path d="m9 11 6-5M9 13l6 5"/></svg>'
                b.onclick = (e) => {
                  e.stopPropagation()
                  send('yg-share', {
                    sessionId: row.dataset.rowKey.slice(8),
                    title: '新会话',
                  })
                }
                row.append(b)
              })
          }
          const observer = new MutationObserver((entries) => {
            if (
              entries.some(
                (e) =>
                  e.target.closest?.('[data-row-key]') ||
                  Array.from(e.addedNodes).some(
                    (n) => n.matches?.('[data-row-key]') || n.querySelector?.('[data-row-key]'),
                  ),
              )
            )
              updateBlankRows()
          })
          observer.observe(document.body, { childList: true, subtree: true })
          function receive(event) {
            if (event.origin !== location.origin) return
            if (parent === window || event.source !== parent) return
            const msg = event.data
            if (msg?.type === 'yg-inbox') {
              if (msg.enabled !== true || msg.share !== true) previewGeneration++
              if (msg.enabled !== true) {
                waiting = undefined
                publish({ enabled: false, share: false, rooms: [], models: msg.models === true })
                syncTree()
                updateBlankRows()
                return
              }
              // DSH can hot-load this plugin into a still-open, older parent.
              // That protocol has neither timestamps nor projection sequence numbers.
              // Never feed NaN into the list subscriptions or undefined to SessionSeq.
              if (
                typeof msg.models !== 'boolean' ||
                typeof msg.share !== 'boolean' ||
                !Array.isArray(msg.rooms) ||
                msg.rooms.some(
                  (r) =>
                    !r ||
                    typeof r.id !== 'string' ||
                    !r.id ||
                    typeof r.title !== 'string' ||
                    typeof r.updatedAt !== 'string' ||
                    !Number.isSafeInteger(r.revision) ||
                    r.revision < 0 ||
                    !Number.isFinite(Date.parse(r.updatedAt)),
                ) ||
                new Set(msg.rooms.map((r) => r.id)).size !== msg.rooms.length
              ) {
                waiting = undefined
                previewGeneration++
                publish({ enabled: false, share: false, rooms: [], upgrade: true })
                syncTree()
                if (current() === 'yg-team') open(null)
                updateBlankRows()
                return
              }
              const same =
                msg.active &&
                msg.active === snapshot.active &&
                msg.rooms.find((r) => r.id === msg.active)?.revision ===
                  rooms.get(msg.active)?.revision
              if (!same) waiting = undefined
              if (!same && snapshot.active) {
                const prev = rooms.get(snapshot.active)
                if (prev) renderThread(prev, undefined)
              }
              publish(same ? { ...snapshot, ...msg } : msg)
              syncTree()
              updateBlankRows()
            }
            if (msg?.type === 'yg-thread') {
              if (
                snapshot.active === msg.id &&
                snapshot.rooms.some((r) => r.id === msg.id && r.revision === msg.revision)
              ) {
                waiting = msg
                syncTree()
              }
            }
            if (msg?.type === 'yg-receipt') {
              const entry = pending.get(msg.requestId)
              if (entry && entry.id === msg.id) entry.finish(msg)
            }
            if (msg?.type === 'yg-read-history' && snapshot.share) {
              if (
                typeof msg.sessionId === 'string' &&
                !virtual(msg.sessionId) &&
                typeof msg.requestId === 'string'
              )
                void readHistory(msg.sessionId, msg.requestId)
            }
          }
          function shortcut(event) {
            if (
              parent !== window &&
              (event.ctrlKey || event.metaKey) &&
              event.key.toLowerCase() === 'k' &&
              !event.shiftKey &&
              !event.altKey &&
              !event.isComposing &&
              !event.defaultPrevented
            ) {
              event.preventDefault()
              if (!event.repeat) send('yg-search')
            }
          }
          window.addEventListener('keydown', shortcut)
          window.addEventListener('message', receive)
          const cleanup = bindActions()
          const stopList = list.subscribe(syncTree)
          const stopSessions = sessions.list.subscribe(syncTree)
          const stopSelect = workspace.selection.subscribe(select)
          const unsubscribe = ctx.layout.panelInfo.subscribe(() => {
            if (current() !== registry) disclosure = null
            if (syncing || (!snapshot.enabled && !snapshot.models && current() !== models)) return
            if (current() === models) send('yg-panel-models')
            else if (current() !== null || !virtual(selected())) send('yg-panel-native')
            else select()
          })
          send('yg-plugin-ready')
          return () => {
            previewGeneration++
            waiting = undefined
            observer.disconnect()
            style.remove()
            document.querySelectorAll('.yg-blank').forEach((b) => b.remove())
            unsubscribe()
            stopSelect()
            stopSessions()
            stopList()
            cleanup()
            if (virtual(selected()) && rooms.size) back()
            for (const row of rooms.values()) forget(row)
            if (list.getSnapshot().items.some((w) => w.workspaceId === folderId))
              list.removeView(folderId)
            publish({ enabled: false, share: false, rooms: [] })
            document.documentElement.removeAttribute('data-yg-shared')
            window.removeEventListener('keydown', shortcut)
            window.removeEventListener('message', receive)
          }
        })
      },
    }
  },
})
