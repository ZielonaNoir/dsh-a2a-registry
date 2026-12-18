import { ArrowRight, ClipboardList, Inbox, Info, KeyRound, Monitor, Plus } from 'lucide-react'
import { useSession } from './session'
import { Badge, Button, Empty, Item, Meta, Status, Tabs } from './ui'
import { operations, when } from './labels'
import type { Device } from './api'

function DeviceCard({ device: d }: { device: Device }) {
  const { me, local, open } = useSession()
  const disabled = d.revoked || d.device_revoked
  const status = disabled ? (
    <Badge>已撤销</Badge>
  ) : d.online ? (
    <Badge color="good">在线</Badge>
  ) : (
    <Badge>离线</Badge>
  )
  const detail = [
    d.name,
    d.card.harness + ' ' + d.card.version,
    '协议 v' + d.card.protocol,
    d.card.answer ? '支持分支问答' : '仅同步',
    '最近心跳 ' + when(d.last_seen),
  ].join(' · ')
  return (
    <Item
      title={d.card.name + (d.id === local.instance ? ' · 本机' : '')}
      sub={detail}
      info={status}
    >
      <Button className="mini" icon={Info} onClick={() => open({ type: 'card', id: d.id })}>
        详情
      </Button>
      {!disabled && d.owner !== me.id && d.allow_requests && (
        <Button
          className="mini"
          icon={KeyRound}
          onClick={() => open({ type: 'request', id: d.id })}
        >
          申请访问
        </Button>
      )}
    </Item>
  )
}
export function Devices() {
  const { devices, me, org, open } = useSession()
  const mine = devices.filter((d) => d.owner === me.id)
  const others = devices.filter((d) => d.owner !== me.id)
  return (
    <div className="scroll">
      <h3>我的实例</h3>
      {mine.map((d) => (
        <DeviceCard key={d.id} device={d} />
      ))}
      {!mine.length && (
        <Empty
          icon={Monitor}
          title="尚未绑定 DSH"
          description="使用一次性绑定码连接本机或另一台设备上的 DSH。"
        >
          <Button icon={Plus} className="primary" onClick={() => open({ type: 'bind' })}>
            绑定 DSH
          </Button>
        </Empty>
      )}
      {org && (
        <>
          <h3>组织内的 DSH</h3>
          {others.map((d) => (
            <DeviceCard key={d.id} device={d} />
          ))}
          {!others.length && <Meta>暂时没有其他成员的实例。</Meta>}
        </>
      )}
    </div>
  )
}
export function Applications() {
  const { applications, me, user, devices, route, open } = useSession()
  const incoming = route.tab !== 'out'
  const list = applications.filter((a) => (me.id === a.owner) === incoming)
  return (
    <>
      <Tabs first="收到的申请" second="我的申请" />
      <div className="scroll">
        {list.map((a) => (
          <Item
            key={a.id}
            title={
              (a.action_only ? '动作申请 · ' : '') +
              user(incoming ? a.issuer : a.owner) +
              ' → ' +
              (devices.find((d) => d.id === a.target)?.card.name || 'DSH')
            }
            sub={(a.purpose || '用途已清理') + ' · ' + when(a.created)}
            info={<Status value={a.status} />}
          >
            <Button
              icon={ArrowRight}
              className="mini"
              onClick={() => open({ type: 'application', id: a.id })}
            >
              查看申请
            </Button>
          </Item>
        ))}
        {!list.length && (
          <Empty icon={Inbox} title="暂无申请" description="申请与审批的进度会在这里更新。" />
        )}
      </div>
    </>
  )
}
export function Audit() {
  const { state, orgId, user } = useSession()
  const list = state.audit.filter((x) => !x.org || x.org === orgId)
  return (
    <div className="scroll">
      {list.length ? (
        <table className="table">
          <thead>
            <tr>
              <th>时间</th>
              <th>操作人</th>
              <th>操作</th>
              <th>对象编号</th>
            </tr>
          </thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.n}>
                <td>{when(x.at)}</td>
                <td>{x.actor ? user(x.actor) : '系统'}</td>
                <td>{operations[x.action] || x.action}</td>
                <td>
                  <code title={x.object ?? undefined}>{x.object?.slice(0, 12)}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty icon={ClipboardList} title="暂无审计记录" />
      )}
    </div>
  )
}
