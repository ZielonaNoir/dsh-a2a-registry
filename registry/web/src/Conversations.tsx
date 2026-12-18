import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  ArrowLeft,
  ChevronRight,
  Download,
  GitBranch,
  Hand,
  Lock,
  MessageCircle,
  MessagesSquare,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Settings2,
  Shield,
} from 'lucide-react'
import { command, localCommand, type Attachment, type Stream, type Branch, type Reply } from './api'
import { useSession } from './session'
import { day, explain, jobs, labels, phases, when } from './labels'
import { ActionButton, Badge, Button, Empty, Item, Meta, Status, Tabs, Turn } from './ui'

const narrow = window.matchMedia('(max-width:710px)')
function subscribe(callback: () => void) {
  narrow.addEventListener('change', callback)
  return () => narrow.removeEventListener('change', callback)
}
type Row = {
  title: string
  sub: string
  id: string
  phase: keyof typeof jobs | keyof typeof phases
} & ({ stream: Stream } | { branch: Branch; cursor?: number })

export function Conversations() {
  const { state, orgId, streams, route, me, user, open, go } = useSession()
  const [selected, setSelected] = useState(route.id)
  const [opened, setOpened] = useState(!!route.id)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const mobile = useSyncExternalStore(subscribe, () => narrow.matches)
  const branch = route.page === 'branches'
  const outgoing = route.tab === 'out'
  const byId = new Map(streams.map((s) => [s.id, s]))
  const rows: Row[] = branch
    ? state.branches
        .filter((b) => b.org === orgId && (byId.has(b.stream) || b.frozen))
        .map((b) => {
          const source = byId.get(b.stream)
          const phase = b.frozen ? 'frozen' : b.state
          return {
            id: b.id,
            title: source?.title || '原披露不可用',
            phase,
            branch: b,
            cursor: source?.cursor,
            sub: [b.mode === 'own' ? '我的 DSH' : '来源 DSH', labels[phase], day(b.updated)].join(
              ' · ',
            ),
          }
        })
    : streams
        .filter((s) => (me.id === s.owner) === outgoing)
        .map((s) => ({
          id: s.id,
          stream: s,
          title: s.title,
          phase: s.phase,
          sub: (s.phase === 'active' ? user(s.owner) : phases[s.phase]) + ' · ' + day(s.updated),
        }))
  const shown = rows.filter(
    (x) =>
      (!filter || x.phase === filter) && x.title.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const current = shown.find((r) => r.id === selected) ?? shown[0]
  // Keep the current selection stable when other conversations receive events.
  useEffect(() => {
    setSelected(current?.id)
    if (!current?.id) setOpened(false)
  }, [current?.id])
  const filtered = !!(filter || query)
  return (
    <>
      {!branch && <Tabs first="与我共享" second="我的披露" />}
      <div id="split" className={opened && current ? 'opened' : ''}>
        <div className="picker">
          <div className="filters">
            <label className="search">
              <Search />
              <input
                type="search"
                id="search"
                aria-label="搜索对话标题"
                placeholder="搜索对话标题"
                value={query}
                onChange={(e) => setQuery(e.currentTarget.value)}
              />
            </label>
            <select
              id="filter"
              aria-label="按状态筛选"
              value={filter}
              onChange={(e) => setFilter(e.currentTarget.value)}
            >
              <option value="">全部状态</option>
              {Object.entries(branch ? jobs : phases).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div id="rows">
            {shown.map((row) => (
              <Button
                key={row.id}
                className={row.id === current?.id ? 'selected' : ''}
                aria-pressed={row.id === current?.id}
                onClick={() => {
                  setSelected(row.id)
                  setOpened(true)
                }}
              >
                <div>
                  <strong>{row.title}</strong>
                  <small>{row.sub}</small>
                </div>
                <ChevronRight aria-hidden />
              </Button>
            ))}
            {!current && (
              <Empty
                icon={filtered ? Search : MessagesSquare}
                title={
                  filtered
                    ? '没有匹配的记录'
                    : branch
                      ? '还没有分支'
                      : outgoing
                        ? '还没有披露对话'
                        : '还没有收到披露'
                }
                description={
                  filtered
                    ? ''
                    : branch
                      ? '从已授权的披露对话创建独立分支。'
                      : outgoing
                        ? '在 DSH 原生会话右侧选择「披露对话」。'
                        : '你可以向组织内的 DSH 申请访问。'
                }
              >
                {filtered ? (
                  <Button
                    onClick={() => {
                      setQuery('')
                      setFilter('')
                    }}
                  >
                    清空筛选
                  </Button>
                ) : branch ? (
                  <Button onClick={() => go({ page: 'streams' })}>浏览披露对话</Button>
                ) : (
                  !outgoing && (
                    <Button icon={Plus} onClick={() => open({ type: 'request' })}>
                      发起申请
                    </Button>
                  )
                )}
              </Empty>
            )}
          </div>
        </div>
        <article key={current?.id}>
          {current && (!mobile || opened) && (
            <>
              <Button icon={ArrowLeft} className="back subtle" onClick={() => setOpened(false)}>
                返回列表
              </Button>
              {'stream' in current ? (
                <StreamView stream={current.stream} />
              ) : (
                <BranchView branch={current.branch} title={current.title} cursor={current.cursor} />
              )}
            </>
          )}
        </article>
      </div>
    </>
  )
}

// Key the reader by permission scope and revision. Removing access unmounts
// the entire reader and aborts in-flight requests, including attachment reads.
function useDetail<K extends 'view' | 'openBranch'>(op: K, id: string) {
  const [data, setData] = useState<Reply<K>>()
  const [error, setError] = useState('')
  const [revision, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setError('')
    command({ op, id }, signal)
      .then((result) => {
        if (!signal.aborted) setData(result)
      })
      .catch((err) => {
        if (!signal.aborted) setError(explain(err))
      })
    return () => controller.abort()
  }, [op, id, revision])
  const pending = error ? (
    <Empty icon={Lock} title="无法打开对话" description={error}>
      <Button onClick={() => retry((n) => n + 1)}>重试</Button>
    </Empty>
  ) : (
    <Meta>{op === 'view' ? '正在加载对话…' : '正在加载分支…'}</Meta>
  )
  return { data, pending }
}

function Document({ file, id }: { file: Attachment; id: string }) {
  const loading = useRef<AbortController | null>(null)
  useEffect(() => () => loading.current?.abort(), [])
  async function download() {
    const request = new AbortController()
    loading.current = request
    const { content } = await command({ op: 'attachment', id, seq: file.seq }, request.signal)
    const data = new TextEncoder().encode(content)
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (x) =>
      x.toString(16).padStart(2, '0'),
    ).join('')
    if (request.signal.aborted) return
    if (hash !== file.sha) throw Error('conflict')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }))
    link.download = file.name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return (
    <Item title={file.name} sub="文本附件">
      {file.allowed ? (
        <ActionButton run={download} icon={Download} className="mini">
          下载
        </ActionButton>
      ) : (
        <Badge>未授权</Badge>
      )}
    </Item>
  )
}
function Transcript({ id, author, bot }: { id: string; author: string; bot?: string }) {
  const { data, pending } = useDetail('view', id)
  if (!data) return pending
  return (
    <>
      {data.files.map((f) => (
        <Document key={f.seq} file={f} id={id} />
      ))}
      {data.messages.map((m) => (
        <Turn
          key={m.seq}
          text={m.text}
          at={m.at}
          self={m.role === 'user'}
          author={author}
          bot={bot}
        />
      ))}
      {!data.messages.length && <Empty icon={MessagesSquare} title="当前授权范围内没有消息" />}
    </>
  )
}
function StreamView({ stream: s }: { stream: Stream }) {
  const { devices, me, user, local, open, refresh, notify } = useSession()
  const { id, phase } = s
  const own = me.id === s.owner
  const dev = devices.find((d) => d.id === s.instance)
  const sync = local.streams?.find((x) => x.id === id)
  const active = phase === 'active'
  const ended = phase === 'revoked' || phase === 'expired'
  const problem =
    sync && !['active', 'syncing', 'paused', 'stopped', 'expired'].includes(sync.status)
  const name = user(s.owner)
  const source = dev?.card.name.startsWith(name)
    ? dev.card.name
    : name + ' · ' + (dev?.card.name || 'DSH')
  const manage = own && !ended
  const allowAction = active && !own && s.actions
  const branch = active && s.branching
  async function retry() {
    await localCommand({ op: 'retry', id })
    notify('已请求重新同步')
    await refresh()
  }
  return (
    <>
      <div className="summary">
        <div className="row wrap">
          <h2>{s.title}</h2>
          {active && (!dev?.online || problem) ? (
            <Badge color="warn">{problem ? '同步异常' : '来源离线'}</Badge>
          ) : (
            <Status value={phase} />
          )}
        </div>
        <Meta>
          来源 {source} ｜ 有效期至 {when(s.expires)}
        </Meta>
        {(branch || allowAction || manage) && (
          <div className="actions">
            {branch && (
              <Button
                icon={GitBranch}
                className="accent"
                onClick={() => open({ type: 'branch', id, mode: 'own' })}
              >
                交给我的 DSH
              </Button>
            )}
            {branch && s.answer && (
              <Button
                icon={MessageCircle}
                className="accent"
                onClick={() => open({ type: 'branch', id, mode: 'source' })}
              >
                询问来源 DSH
              </Button>
            )}
            {allowAction && (
              <Button icon={Hand} onClick={() => open({ type: 'action', id })}>
                申请动作
              </Button>
            )}
            {manage && (
              <Button icon={Settings2} onClick={() => open({ type: 'manage', id })}>
                管理披露
              </Button>
            )}
          </div>
        )}
      </div>
      {own && sync && (
        <Meta>
          已确认 {sync.cursor} 个事件
          {sync.blocked ? ' · 已拦截 ' + sync.blocked + ' 条高风险内容' : ''}
          {sync.lastSync ? ' · ' + when(sync.lastSync) : ''}
        </Meta>
      )}
      {problem && (
        <div className="notice">
          {explain(sync.status)}{' '}
          <ActionButton run={retry} icon={RotateCw} className="mini">
            重试同步
          </ActionButton>
        </div>
      )}
      {active ? (
        <Transcript
          key={[id, s.cursor, s.updated, s.first_seq, s.download_from].join(':')}
          id={id}
          author={own ? '我' : name}
          bot={dev?.card.name}
        />
      ) : (
        <Empty
          icon={Shield}
          title={phases[phase]}
          description={
            s.purged
              ? '正文与附件已删除。'
              : s.purge_at
                ? '正文和附件将在 ' + when(s.purge_at) + ' 后清理。'
                : phase === 'paused'
                  ? '接收者暂时无法读取或发起分支。'
                  : '完成历史校验后，授权成员才能看到对话。'
          }
        />
      )}
    </>
  )
}
function BranchView({
  branch: b,
  title,
  cursor,
}: {
  branch: Branch
  title: string
  cursor?: number
}) {
  const { devices } = useSession()
  const bot = devices.find((d) => d.id === b.target)?.card.name
  return (
    <>
      <div className="summary">
        <div className="row wrap">
          <h2>{title}</h2>
          <Status value={b.frozen ? 'frozen' : b.state} />
        </div>
        <Meta>
          {b.mode === 'own' ? '我的 DSH' : '来源 DSH'} · {bot || '工作站'} · 快照 #{b.through}
        </Meta>
      </div>
      {b.frozen ? (
        <Empty
          icon={Lock}
          title="分支已冻结"
          description="披露或成员授权发生变化，当前无法继续。"
        />
      ) : (
        <BranchTurns
          key={[b.id, b.state, b.updated, b.through, cursor].join(':')}
          branch={b}
          bot={bot}
        />
      )}
    </>
  )
}
function BranchTurns({ branch: b, bot }: { branch: Branch; bot?: string }) {
  const { open } = useSession()
  const { data, pending } = useDetail('openBranch', b.id)
  if (!data) return pending
  const waiting = ['queued', 'running'].includes(b.state)
  const last = data.turns.at(-1)
  return (
    <>
      <details>
        <summary>查看快照 · {data.source.length} 条消息</summary>
        {data.source.map((m) => (
          <Turn key={m.seq} self={m.role === 'user'} author="原对话用户" text={m.text} at={m.at} />
        ))}
      </details>
      {data.newer && (
        <Button
          disabled={waiting}
          icon={RefreshCw}
          className="accent"
          onClick={() => open({ type: 'advance', id: b.id })}
        >
          更新到最新授权上下文
        </Button>
      )}
      {data.turns.map((t) => {
        if (t.kind === 'snapshot') return <Meta key={t.seq}>引用快照 #{t.through}</Meta>
        if (t.kind === 'failed')
          return (
            <div key={t.seq} className="error">
              {explain(t.error)}
            </div>
          )
        return (
          <Turn
            key={t.seq}
            self={t.kind === 'user'}
            author="我"
            text={t.text}
            at={t.at}
            bot={bot}
          />
        )
      })}
      {b.error && (last?.kind !== 'failed' || b.error !== last.error) && (
        <Meta>{explain(b.error)}</Meta>
      )}
      {waiting ? (
        <Meta>正在等待 DSH 回复。离线时请求将排队。</Meta>
      ) : (
        <Button icon={Send} className="primary" onClick={() => open({ type: 'ask', id: b.id })}>
          继续提问
        </Button>
      )}
    </>
  )
}
