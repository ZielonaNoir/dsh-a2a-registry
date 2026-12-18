import { useState } from 'react'
import { Monitor } from 'lucide-react'
import { command, type Application, type Mode, type Stream } from '../api'
import { useSession } from '../session'
import { capabilities, ensure, when } from '../labels'
import { ActionButton, Button, Meta, Status } from '../ui'
import {
  Capabilities,
  Choice,
  Expires,
  Form,
  Note,
  StartAt,
  TextField,
  caps,
  until,
  value,
} from './Form'

function BindFirst({ title, children }: { title: string; children: string }) {
  const { open } = useSession()
  return (
    <Form title={title}>
      <Note>{children}</Note>
      <Button icon={Monitor} className="choice" onClick={() => open({ type: 'bind' })}>
        绑定 DSH
      </Button>
    </Form>
  )
}
export function Ask({ id, mode }: { id: string; mode?: Mode }) {
  const { owned, done } = useSession()
  const available = owned.filter((d) => d.card.answer)
  const own = mode === 'own'
  if (own && !available.length)
    return <BindFirst title="交给我的 DSH">你还没有开启独立问答的 DSH 实例。</BindFirst>
  async function submit(f: FormData) {
    const question = value(f, 'question')
    const result = await command(
      mode
        ? { op: 'branch', id, mode, question, ...(own ? { target: value(f, 'target') } : {}) }
        : { op: 'ask', id, question },
    )
    await done('已加入分支。', { page: 'branches', id: result.id })
  }
  return (
    <Form
      title={!mode ? '继续提问' : own ? '交给我的 DSH' : '询问来源 DSH'}
      label="发送"
      submit={submit}
    >
      <Note>
        只会把授权范围内的上下文交给所选 DSH 的模型。分支独立保存，不改变原会话。离线时会排队。
      </Note>
      {own && (
        <Choice caption="接收上下文的 DSH" name="target">
          {available.map((d) => (
            <option key={d.id} value={d.id}>
              {d.card.name}
              {!d.online && ' · 离线'}
            </option>
          ))}
        </Choice>
      )}
      <label className="field">
        问题
        <textarea name="question" required maxLength={8000} placeholder="输入要继续讨论的问题" />
      </label>
    </Form>
  )
}
export function Advance({ id }: { id: string }) {
  const { done } = useSession()
  return (
    <Form
      title="更新分支快照"
      label="更新"
      submit={async () => {
        await command({ op: 'advance', id })
        await done('上下文已更新')
      }}
    >
      <Note>今后的提问将使用最新授权范围内的问答，保留已有的分支记录。</Note>
    </Form>
  )
}
export function Request({ action, target }: { action?: Stream; target?: string }) {
  const { owned, me, devices, orgId, done } = useSession()
  if (!owned.length)
    return <BindFirst title="发起申请">需要先绑定自己的 DSH，供对方核实申请来源。</BindFirst>
  const targets = devices.filter(
    (d) => d.owner !== me.id && d.allow_requests && !d.revoked && !d.device_revoked,
  )
  if (
    !targets.length ||
    ((action || target) && !targets.some((d) => d.id === (action?.instance ?? target)))
  )
    return (
      <Form title="发起申请">
        <Note>该组织或所选实例当前不接受访问申请。</Note>
      </Form>
    )
  async function submit(f: FormData) {
    const hint = action?.id ?? value(f, 'hint').trim()
    await command({
      op: 'request',
      org: orgId,
      dsh: value(f, 'dsh'),
      target: action?.instance ?? value(f, 'target'),
      ...(hint ? { stream: hint } : {}),
      action: !!action,
      caps: action ? ['conversation.read', 'action.request'] : caps(f),
      purpose: value(f, 'purpose'),
      expires: until(f),
    })
    await done('已提交申请', { page: 'applications', tab: 'out' })
  }
  return (
    <Form title={action ? '申请动作' : '发起访问申请'} label="发送申请" submit={submit}>
      <Choice caption="申请方 DSH" name="dsh">
        {owned.map((d) => (
          <option key={d.id} value={d.id}>
            {d.card.name}
          </option>
        ))}
      </Choice>
      {action ? (
        <Note>此请求仅供所有者人工审核，不会触发任何执行。</Note>
      ) : (
        <>
          <Choice caption="来源 DSH" name="target" defaultValue={target}>
            {targets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {d.card.name}
              </option>
            ))}
          </Choice>
          <TextField
            caption="披露编号（可选）"
            name="hint"
            required={false}
            placeholder="如不知道编号，请在用途里说明范围"
          />
          <Capabilities />
        </>
      )}
      <label className="field">
        {action ? '动作说明' : '申请用途和希望查看的范围'}
        <textarea required name="purpose" maxLength={800} placeholder="请勿填写敏感信息" />
      </label>
      <Expires max={action?.expires} />
    </Form>
  )
}
export function ApplicationDetails({ application: a }: { application: Application }) {
  const { user, devices, me, org, streams, done } = useSession()
  const [selected, setSelected] = useState('')
  const info = (
    <>
      <div className="row wrap">
        <h3>{user(a.issuer)}</h3>
        <Status value={a.status} />
      </div>
      <Meta>
        {devices.find((d) => d.id === a.dsh)?.card.name || '申请方'} →{' '}
        {devices.find((d) => d.id === a.target)?.card.name || '来源 DSH'}
      </Meta>
      {a.hint && <Meta>披露编号 {a.hint}</Meta>}
      <p className="verbatim">{a.purpose || '用途已清理'}</p>
      <Meta>
        {a.caps.map((c) => capabilities[c]).join('、')} · 至 {when(a.expires)}
      </Meta>
    </>
  )
  const id = a.id
  if (a.status !== 'pending') return <Form title="申请详情">{info}</Form>
  if (a.owner !== me.id)
    return (
      <Form title="申请详情">
        {info}
        <ActionButton
          className="danger"
          run={async () => {
            await command({ op: 'cancel', id })
            await done('申请已取消')
          }}
        >
          取消申请
        </ActionButton>
      </Form>
    )
  const choices = streams.filter(
    (s) =>
      s.owner === me.id &&
      s.phase === 'active' &&
      s.instance === a.target &&
      (!a.hint || s.id === a.hint),
  )
  const deny = (
    <ActionButton
      className="danger"
      run={async () => {
        await command({ op: 'deny', id })
        await done('申请已拒绝')
      }}
    >
      拒绝申请
    </ActionButton>
  )
  if (!choices.length || !me.share || org?.role === 'guest')
    return (
      <Form title="审批申请">
        {info}
        <Note>暂无可以授权的有效披露，不能批准。</Note>
        {deny}
      </Form>
    )
  const source = choices.find((s) => s.id === selected)
  const max =
    source && Date.parse(source.expires) < Date.parse(a.expires) ? source.expires : a.expires
  async function submit(f: FormData) {
    const stream = a.action_only ? a.hint : source?.id
    ensure(stream, '请先选择要授权的披露。')
    await command({
      op: 'approve',
      id,
      stream,
      caps: a.action_only ? a.caps : caps(f),
      expires: a.action_only ? Date.parse(a.expires) : until(f),
      first: a.action_only ? 1 : Number(f.get('first')),
    })
    await done('审批已保存')
  }
  return (
    <Form
      title="审批申请"
      label={a.action_only ? '确认收到' : '批准并授权'}
      submit={submit}
      extra={
        <>
          {deny}
          <span className="spacer" />
        </>
      }
    >
      {info}
      {a.action_only ? (
        <Note>仅确认收到动作申请，不授予执行权限。</Note>
      ) : (
        <>
          <Choice
            caption="授权的披露"
            name="stream"
            value={source?.id ?? ''}
            onChange={(e) => setSelected(e.currentTarget.value)}
          >
            <option value="">选择要授权的对话</option>
            {choices.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </Choice>
          <Capabilities requested={a.caps} attachments={source?.attachments} />
          <StartAt cursor={source?.cursor} />
          <Expires key={max} max={max} />
        </>
      )}
    </Form>
  )
}
