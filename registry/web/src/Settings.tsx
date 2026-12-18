import { useState, type ReactNode } from 'react'
import { ArrowUpRight, KeyRound, LogOut, Monitor, Plus, Users } from 'lucide-react'
import { command, signedOut, type Organization, type Role } from './api'
import { roles } from './labels'
import { useSession, type Preference } from './session'
import { ActionButton, Avatar, Badge, Button, CopyButton, Meta, PageTitle } from './ui'

const roleInfo = {
  owner: '管理组织、管理员及成员',
  admin: '管理团队、邀请和成员',
  member: '发起披露和分支',
  guest: '读取获授权内容和创建获授权分支',
}
function Field({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children?: ReactNode
}) {
  return (
    <div className="config-line">
      <div>
        <strong>{title}</strong>
        {description && <Meta>{description}</Meta>}
      </div>
      <div>{children}</div>
    </div>
  )
}
function CopyId({ id }: { id: string }) {
  return (
    <div className="copy">
      <code>{id}</code>
      <CopyButton value={id} />
    </div>
  )
}
function Toggle({ pref, title }: { pref: Preference; title: string }) {
  const { prefs, toggle } = useSession()
  return (
    <Button
      role="switch"
      aria-label={title}
      aria-checked={prefs[pref]}
      className="switch"
      onClick={() => toggle(pref)}
    >
      <span />
    </Button>
  )
}
function Details({ org }: { org: Organization }) {
  const { members, teams, canManage, refresh, notify, go } = useSession()
  const [draft, setDraft] = useState<string | null>(null)
  const name = draft ?? org.name
  async function save() {
    await command({ op: 'renameOrg', org: org.id, name: name.trim() })
    await refresh()
    setDraft(null)
    notify('组织名称已更新')
  }
  return (
    <>
      <PageTitle title="组织设置" description="管理组织的基本信息和访问范围。" />
      <h3>组织详情</h3>
      <div className="box">
        <Field title="组织名称" description="在组织切换菜单和成员目录中显示。">
          <input
            aria-label="组织名称"
            id="org-name"
            maxLength={64}
            value={name}
            disabled={!canManage}
            onChange={(e) => setDraft(e.currentTarget.value)}
          />
        </Field>
        <Field title="组织编号" description="用于识别组织，不能作为邀请凭据。">
          <CopyId id={org.id} />
        </Field>
        <div className="config-foot">
          {canManage ? (
            <>
              <Button className="mini" onClick={() => setDraft(null)}>
                取消
              </Button>
              <ActionButton
                run={save}
                className="primary mini"
                id="save-name"
                disabled={!name.trim() || name.trim() === org.name}
              >
                保存
              </ActionButton>
            </>
          ) : (
            <Meta>请联系组织所有者或管理员修改。</Meta>
          )}
        </div>
      </div>
      <h3>成员与团队</h3>
      <div className="box">
        <Field
          title="组织成员"
          description={members.length + ' 位成员 · ' + teams.length + ' 个团队'}
        >
          <Button icon={Users} className="mini" onClick={() => go({ page: 'orgs' })}>
            管理成员
          </Button>
        </Field>
        <Field title="我的角色" description={roleInfo[org.role]}>
          <Badge color="good">{roles[org.role]}</Badge>
        </Field>
      </div>
    </>
  )
}
function Access() {
  const { org, go } = useSession()
  return (
    <>
      <PageTitle title="访问控制" description="组织角色不自动授予对话、附件或来源设备权限。" />
      <h3>角色权限</h3>
      <div className="box">
        {(Object.keys(roles) as Role[]).map((role) => (
          <Field key={role} title={roles[role]} description={roleInfo[role]}>
            {org?.role === role && <Badge color="good">我的角色</Badge>}
          </Field>
        ))}
      </div>
      <h3>披露策略</h3>
      <div className="box">
        <Field title="默认能力" description="只有显式选择的对象才能获得权限。">
          读取对话、创建分支
        </Field>
        <Field title="独立问答" description="每次问答都重新检查授权，不执行动作。">
          <Button className="mini" icon={ArrowUpRight} onClick={() => go({ page: 'streams' })}>
            查看披露
          </Button>
        </Field>
        <Field title="撤回与清理" description="撤回后立即阻止新访问，正文及附件延迟清理。">
          24 小时
        </Field>
      </div>
    </>
  )
}
function Preferences() {
  const { me } = useSession()
  return (
    <>
      <PageTitle title="偏好设置" description="管理你的账号资料和本机显示偏好。" />
      <h3>个人资料</h3>
      <div className="box">
        <Field title="显示名称" description="与摇光登录账号同步。">
          <div className="row">
            <Avatar name={me.name} />
            <strong>{me.name}</strong>
          </div>
        </Field>
        <Field title="账号编号" description="不同设备使用同一身份。">
          <CopyId id={me.id} />
        </Field>
      </div>
      <h3>外观与导航</h3>
      <div className="box">
        <Field title="固定左侧导航" description="展开时显示图标与名称。">
          <Toggle pref="pinned" title="固定左侧导航" />
        </Field>
        <Field title="紧凑列表" description="减小会话列表和成员表的行间距。">
          <Toggle pref="compact" title="紧凑列表" />
        </Field>
      </div>
    </>
  )
}
export function Logout({ mini = false }: { mini?: boolean }) {
  async function logout() {
    const response = await fetch('/auth/logout', { method: 'POST' })
    if (!response.ok && response.status !== 401) throw Error('unavailable')
    signedOut()
  }
  return (
    <ActionButton run={logout} className={mini ? 'mini danger' : ''} icon={LogOut}>
      退出登录
    </ActionButton>
  )
}
function Security() {
  const { open, go } = useSession()
  return (
    <>
      <PageTitle title="账号安全" description="使用摇光统一身份管理登录。" />
      <h3>登录与密码</h3>
      <div className="box">
        <Field title="账号密码" description="修改后所有设备需要重新登录。">
          <Button icon={KeyRound} className="mini" onClick={() => open({ type: 'password' })}>
            修改密码
          </Button>
        </Field>
        <Field title="当前会话" description="退出本浏览器中的摇光账号。">
          <Logout mini />
        </Field>
      </div>
      <h3>设备访问</h3>
      <div className="box">
        <Field title="已绑定的 DSH" description="可分别撤销设备或实例，不影响其他设备。">
          <Button icon={Monitor} className="mini" onClick={() => go({ page: 'devices' })}>
            管理设备
          </Button>
        </Field>
      </div>
    </>
  )
}
function Organizations() {
  const { state, orgId, choose, open } = useSession()
  return (
    <>
      <PageTitle title="我的组织" description="切换当前工作区或加入新的组织。" />
      <h3>组织列表</h3>
      <div className="box">
        {state.orgs.map((o) => (
          <Field key={o.id} title={o.name} description={roles[o.role]}>
            {o.id === orgId ? (
              <Badge color="good">当前组织</Badge>
            ) : (
              <Button className="mini" onClick={() => choose(o.id)}>
                切换
              </Button>
            )}
          </Field>
        ))}
        {!state.orgs.length && (
          <Field title="暂无组织" description="创建自己的组织或使用邀请码加入。" />
        )}
        <div className="config-foot">
          <Button className="mini" onClick={() => open({ type: 'join' })}>
            使用邀请码
          </Button>
          <Button icon={Plus} className="primary mini" onClick={() => open({ type: 'createOrg' })}>
            创建组织
          </Button>
        </div>
      </div>
    </>
  )
}
export function Settings() {
  const { org, route, go } = useSession()
  const { page, tab = 'general' } = route
  const account = page === 'account'
  return (
    <>
      <nav className="subnav" aria-label={account ? '账号设置' : '组织设置'}>
        <h2>{account ? '账号设置' : '组织设置'}</h2>
        <h4>{account ? '个人' : '配置'}</h4>
        <Button className={tab === 'general' ? 'selected' : ''} onClick={() => go({ page })}>
          {account ? '偏好设置' : '常规'}
        </Button>
        {account ? (
          <>
            <Button
              className={tab === 'security' ? 'selected' : ''}
              onClick={() => go({ page, tab: 'security' })}
            >
              账号安全
            </Button>
            <h4>工作区</h4>
            <Button
              className={tab === 'organizations' ? 'selected' : ''}
              onClick={() => go({ page, tab: 'organizations' })}
            >
              我的组织
            </Button>
            <Button onClick={() => go({ page: 'devices' })}>DSH 实例</Button>
          </>
        ) : (
          <>
            <Button
              className={tab === 'access' ? 'selected' : ''}
              onClick={() => go({ page, tab: 'access' })}
            >
              访问控制
            </Button>
            <h4>成员与合规</h4>
            <Button onClick={() => go({ page: 'orgs' })}>成员与团队</Button>
            <Button onClick={() => go({ page: 'audit' })}>审计记录</Button>
          </>
        )}
      </nav>
      <div className="config-scroll">
        <div className="config">
          {account ? (
            tab === 'security' ? (
              <Security />
            ) : tab === 'organizations' ? (
              <Organizations />
            ) : (
              <Preferences />
            )
          ) : (
            org && (tab === 'access' ? <Access /> : <Details org={org} />)
          )}
        </div>
      </div>
    </>
  )
}
