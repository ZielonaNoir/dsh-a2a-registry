import { useState, useEffect } from 'react'
import { Pause, Play, RefreshCw, UserPlus } from 'lucide-react'
import { command, localCommand, type Preview, type Stream, type Target, type Right } from '../api'
import { capabilities, ensure, explain, when } from '../labels'
import { useSession } from '../session'
import { ActionButton, Button, Item, Meta, Status } from '../ui'
import {
  Capabilities,
  CheckBox,
  Choice,
  Confirm,
  Expires,
  Form,
  Note,
  StartAt,
  TextField,
  caps,
  until,
  value,
} from './Form'

function useRecipients() {
  const { members, teams, me, org } = useSession()
  return [
    ...members
      .filter((m) => m.uid !== me.id)
      .map((m) => ({ id: 'member:' + m.uid, label: '成员 · ' + m.name })),
    ...teams.map((t) => ({ id: 'team:' + t.id, label: '团队 · ' + t.name })),
    ...(org ? [{ id: 'organization:' + org.id, label: '整个组织 · ' + org.name }] : []),
  ]
}
function target(id: string): Target {
  const [kind, subject] = id.split(':')
  ensure(subject && ['member', 'organization', 'team'].includes(kind), '请确认授权对象。')
  return { kind: kind as Target['kind'], subject }
}
async function attachments(f: FormData) {
  const files = f
    .getAll('files')
    .filter((file): file is File => file instanceof File && !!file.name)
  ensure(
    files.length <= 4 && files.every((file) => file.size <= 96 * 1024),
    '附件超过数量或大小限制。',
  )
  return Promise.all(
    files.map(async (file) => {
      ensure(/\.(txt|md|json|csv)$/i.test(file.name), '请选择 TXT、MD、JSON 或 CSV 文本附件。')
      const buffer = await file.arrayBuffer()
      try {
        return {
          name: file.name,
          content: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer),
        }
      } catch {
        throw new Error('format')
      }
    }),
  )
}
export function Publish({ session }: { session: string }) {
  const [preview, setPreview] = useState<Preview>()
  const [error, setError] = useState('')
  const [revision, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    localCommand({ op: 'preview', session }, signal)
      .then((p) => {
        if (!signal.aborted) setPreview(p)
      })
      .catch((err) => {
        if (!signal.aborted) setError(explain(err))
      })
    return () => controller.abort()
  }, [session, revision])
  function reload() {
    setError('')
    setPreview(undefined)
    retry((n) => n + 1)
  }
  if (error)
    return (
      <Form title="无法预览">
        <Note>{error}</Note>
        <Button icon={RefreshCw} className="choice" onClick={reload}>
          重新预览
        </Button>
      </Form>
    )
  if (!preview)
    return (
      <Form title="披露对话">
        <Meta>正在本地检查可见问答…</Meta>
      </Form>
    )
  return <PublishForm session={session} preview={preview} reload={reload} />
}
function PublishForm({
  session,
  preview,
  reload,
}: {
  session: string
  preview: Preview
  reload: () => void
}) {
  const { org, orgId, devices, local, finishDisclosure } = useSession()
  const recipients = useRecipients()
  const card = devices.find((d) => d.id === local.instance)?.card
  const [title, setTitle] = useState(preview.title)
  const [excluded, setExcluded] = useState(0)
  const [follow, setFollow] = useState(false)
  const [changed, setChanged] = useState(false)
  async function submit(f: FormData) {
    const targets = f.getAll('targets').map((v) => target(String(v)))
    ensure(targets.length, '请明确选择至少一个成员、团队或组织。')
    ensure(targets.length <= 50, '一次最多选择 50 个授权对象。')
    const omitted = f.getAll('exclude').map(Number)
    ensure(omitted.length < preview.items.length, '至少保留一条问答。')
    ensure(
      !omitted.length || !preview.title || title.trim() !== preview.title,
      '原会话标题可能包含排除项。请先改写披露标题。',
    )
    const files = await attachments(f)
    const permissions = caps(f)
    ensure(
      !permissions.includes('attachment.download') || files.length,
      '请先添加附件，或取消附件下载权限。',
    )
    try {
      const result = await localCommand({
        op: 'publish',
        session,
        title,
        revision: preview.revision,
        excluded: omitted,
        files,
        followTitle: f.has('follow'),
        policy: {
          org: orgId,
          targets,
          caps: permissions,
          expires: until(f),
          attachments: !!files.length,
          answer: f.has('answer'),
        },
      })
      finishDisclosure(result.id)
    } catch (err) {
      if (err instanceof Error && err.message === 'changed') setChanged(true)
      throw err
    }
  }
  return (
    <Form
      wide
      title={'披露对话 · ' + org?.name}
      label={changed ? undefined : '确认并开始同步'}
      submit={changed ? undefined : submit}
      extra={
        changed ? (
          <Button icon={RefreshCw} onClick={reload}>
            重新预览
          </Button>
        ) : undefined
      }
    >
      <Note>
        首次上传下方未排除的历史，随后自动同步新问答。系统指令、工具记录、思考过程与本地文件默认不上传。
      </Note>
      <TextField
        caption="披露标题"
        name="title"
        placeholder="输入一个可公开给所选成员的标题"
        value={title}
        onChange={(e) => {
          setTitle(e.currentTarget.value)
          setFollow(false)
        }}
      />
      {preview.title && (
        <CheckBox
          name="follow"
          checked={follow}
          disabled={!!excluded || title !== preview.title}
          onChange={(e) => setFollow(e.currentTarget.checked)}
        >
          跟随原会话标题变化
        </CheckBox>
      )}
      <div>
        <strong>可见问答 · {preview.items.length} 条</strong>
        <Meta>
          勾选要排除的消息。已排除 {excluded} 条，安全检查另已拦截 {preview.blocked}{' '}
          条。排除后需另填披露标题。
        </Meta>
        <div className="scrollbox">
          {preview.items.map((item) => (
            <CheckBox
              key={item.key}
              name="exclude"
              value={item.key}
              onChange={(e) => {
                const delta = e.currentTarget.checked ? 1 : -1
                setExcluded((n) => n + delta)
                setFollow(false)
              }}
            >
              {item.role === 'user' ? '我' : 'DSH'} · {item.text}
            </CheckBox>
          ))}
          {!preview.items.length && '没有可披露的问答'}
        </div>
      </div>
      <div>
        <strong>披露给</strong>
        <div className="scrollbox">
          {recipients.map((r) => (
            <CheckBox key={r.id} name="targets" value={r.id}>
              {r.label}
            </CheckBox>
          ))}
        </div>
        <Meta>选择团队或整个组织时，后续加入的成员也能访问授权范围内的内容。</Meta>
      </div>
      <Expires />
      <Capabilities />
      {card?.answer && <CheckBox name="answer">允许成员向来源 DSH 提问，使用本机模型</CheckBox>}
      <label className="field">
        手动添加文本附件（可选）
        <input type="file" name="files" multiple accept=".txt,.md,.json,.csv" />
      </label>
      <Meta>最多 4 个 UTF-8 文本文件，每个 96 KiB。只有单独授予下载权限的成员可以下载。</Meta>
      <CheckBox name="confirm" required>
        确认已检查内容，向所选对象持续披露。撤回无法收回已被阅读、复制或下载的内容。
      </CheckBox>
    </Form>
  )
}

export function Manage({ stream: s }: { stream: Stream }) {
  const { state, teams, org, user, open, done, me } = useSession()
  const id = s.id
  const list = state.rights.filter((r) => r.stream === id && !r.revoked)
  const recent = state.audit
    .filter((x) => x.object === id && x.action === 'disclosure.read')
    .slice(0, 5)
  function recipient(r: Right) {
    if (r.kind === 'member') return user(r.subject)
    if (r.kind === 'team') return teams.find((t) => t.id === r.subject)?.name || '已删除团队'
    return org?.name || '组织'
  }
  return (
    <Form wide title="管理披露">
      <div className="between">
        <h3>{s.title}</h3>
        <Status value={s.phase} />
      </div>
      <Meta>披露编号 {id}</Meta>
      <div className="actions">
        {me.share && org?.role !== 'guest' && (
          <Button icon={UserPlus} className="accent" onClick={() => open({ type: 'grant', id })}>
            新增授权
          </Button>
        )}
        {s.phase === 'paused' ? (
          <ActionButton
            icon={Play}
            disabled={!me.share || org?.role === 'guest'}
            run={async () => {
              await command({ op: 'resume', id })
              await done('已恢复披露')
            }}
          >
            恢复披露
          </ActionButton>
        ) : (
          <Button icon={Pause} onClick={() => open({ type: 'pause', id })}>
            暂停披露
          </Button>
        )}
        <Button className="danger" onClick={() => open({ type: 'withdraw', id })}>
          撤回披露
        </Button>
      </div>
      <div>
        <strong>现有授权</strong>
        {list.map((r) => (
          <Item
            key={r.id}
            title={recipient(r)}
            sub={
              r.caps.map((k) => capabilities[k]).join('、') +
              ' · 从 #' +
              r.first_seq +
              ' 起 · 至 ' +
              when(r.expires)
            }
          >
            <Button
              className="mini danger"
              onClick={() => open({ type: 'removeGrant', id, grant: r.id })}
            >
              撤销
            </Button>
          </Item>
        ))}
      </div>
      <div>
        <strong>最近访问</strong>
        {recent.map((e) => (
          <Meta key={e.n}>
            {e.actor ? user(e.actor) : '系统'} · {when(e.at)}
          </Meta>
        ))}
        {!recent.length && <Meta>还没有访问记录。</Meta>}
      </div>
      <Note>
        暂停会停止同步和访问。撤回后停止新增事件，取消待处理的问答，冻结分支，正文及附件在 24
        小时后清理。已阅读、复制或下载的内容无法收回。
      </Note>
    </Form>
  )
}
export function Grant({ stream: s }: { stream: Stream }) {
  const recipients = useRecipients()
  const { done } = useSession()
  async function submit(f: FormData) {
    await command({
      op: 'grant',
      id: s.id,
      target: target(value(f, 'target')),
      first: Number(f.get('first')),
      caps: caps(f),
      expires: until(f),
    })
    await done('授权已保存')
  }
  return (
    <Form title="新增授权" label="保存授权" submit={submit}>
      <Choice caption="授权对象" name="target">
        <option value="">选择对象</option>
        {recipients.map((r) => (
          <option key={r.id} value={r.id}>
            {r.label}
          </option>
        ))}
      </Choice>
      <StartAt cursor={s.cursor} />
      <Capabilities attachments={s.attachments} />
      <Expires max={s.expires} />
    </Form>
  )
}
export function Stop({ id, grant, pause }: { id: string; grant?: string; pause?: boolean }) {
  const { done } = useSession()
  if (pause)
    return (
      <Confirm
        title="暂停披露"
        label="确认暂停"
        run={async () => {
          await command({ op: 'pause', id })
          await done('已暂停')
        }}
      >
        暂停期间停止同步和成员访问，已有独立分支将冻结。恢复时会补传期间新增的问答。
      </Confirm>
    )
  return (
    <Confirm
      title={grant ? '撤销这项授权' : '撤回披露'}
      run={async () => {
        await command(grant ? { op: 'removeGrant', id, grant } : { op: 'withdraw', id })
        await done('已撤销')
      }}
    >
      {grant
        ? '撤销后，成员通过其他有效授权仍可能拥有访问权。最后一项授权撤销后开始清理。'
        : '所有授权将立即失效，分支会冻结，正文和附件将在 24 小时后清理。'}
      已读取或下载的内容无法收回。
    </Confirm>
  )
}
