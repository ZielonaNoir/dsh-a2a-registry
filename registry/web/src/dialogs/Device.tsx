import { KeyRound, Monitor } from 'lucide-react'
import { command, localCommand, type Device } from '../api'
import { useSession } from '../session'
import { Button, Meta } from '../ui'
import { Form, TextField, Note, Code, CheckBox, Confirm, code, value } from './Form'

export function Bind() {
  const { local, open } = useSession()
  if (local.code && local.instance)
    return <ConfirmBinding here={{ code: local.code, id: local.instance }} />
  return (
    <Form title="绑定 DSH">
      {local.bound ? (
        <Note>本机已绑定。可使用其他 DSH 生成的一次性绑定码添加另一台设备。</Note>
      ) : (
        <Button icon={Monitor} className="choice" onClick={() => open({ type: 'register' })}>
          绑定本机 DSH
        </Button>
      )}
      <Button icon={KeyRound} className="choice" onClick={() => open({ type: 'external' })}>
        使用其他设备的绑定码
      </Button>
      <Meta>每个实例独立授权。绑定不会上传任何会话。</Meta>
    </Form>
  )
}
export function Register() {
  const { me, open } = useSession()
  async function submit(f: FormData) {
    const r = await localCommand({
      op: 'register',
      name: value(f, 'name'),
      answer: f.has('answer'),
    })
    open({ type: 'bindCode', id: r.instance, code: r.code })
  }
  return (
    <Form title="注册本机 DSH" label="生成绑定码" submit={submit}>
      <TextField
        caption="实例名称"
        name="name"
        placeholder="工作站"
        defaultValue={me.name + ' · 工作站'}
      />
      <CheckBox name="answer">允许这台 DSH 回答独立分支的问题</CheckBox>
      <Note>回答会使用此实例配置的模型，可能产生费用。向来源 DSH 提问还需要逐条披露开启。</Note>
    </Form>
  )
}
export function ConfirmBinding({ here }: { here?: { id: string; code: string } }) {
  const { afterBind } = useSession()
  async function submit(f: FormData) {
    await command({ op: 'bind', code: here?.code ?? code(f) })
    afterBind(here?.id)
  }
  return (
    <Form title="确认绑定" label="确认绑定" submit={submit}>
      {here ? (
        <>
          <Code value={here.code} />
          <Meta>本机实例编号 {here.id}</Meta>
        </>
      ) : (
        <TextField caption="一次性绑定码" name="code" />
      )}
    </Form>
  )
}
export function DeviceCard({ device: d }: { device: Device }) {
  const { me, done, open } = useSession()
  const canEdit = d.owner === me.id && !d.revoked && !d.device_revoked
  return (
    <Form
      title={d.card.name}
      label={canEdit ? '保存' : undefined}
      submit={
        canEdit
          ? async (f) => {
              await command({ op: 'requests', id: d.id, enabled: f.has('enabled') })
              await done('申请设置已更新')
            }
          : undefined
      }
    >
      <Meta>所属用户 {d.name}</Meta>
      <Meta>实例编号 {d.id}</Meta>
      <Meta>设备编号 {d.device}</Meta>
      <Note>
        {d.card.harness} {d.card.version} · 协议 v{d.card.protocol} ·{' '}
        {d.card.answer ? '同步、独立问答' : '仅同步'}
      </Note>
      {canEdit && (
        <>
          <CheckBox name="enabled" defaultChecked={d.allow_requests}>
            允许同组织成员向此实例申请访问
          </CheckBox>
          <div className="actions">
            <Button className="danger" onClick={() => open({ type: 'revokeInstance', id: d.id })}>
              撤销实例
            </Button>
            <Button className="danger" onClick={() => open({ type: 'revokeDevice', id: d.id })}>
              撤销设备
            </Button>
          </div>
        </>
      )}
    </Form>
  )
}
export function RevokeDevice({
  op,
  device,
}: {
  op: 'revokeDevice' | 'revokeInstance'
  device: Device
}) {
  const { done } = useSession()
  return (
    <Confirm
      run={async () => {
        await command({ op, id: op === 'revokeDevice' ? device.device : device.id })
        await done('已撤销')
      }}
    >
      {op === 'revokeDevice'
        ? '设备上的所有实例和关联披露将停用。再次接入需要重新绑定。'
        : '该实例将断开连接，其关联的披露将终止。'}
    </Confirm>
  )
}
