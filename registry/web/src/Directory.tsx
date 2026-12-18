import { useState } from 'react'
import { Ellipsis, Plus, Search, Settings, UserPlus, Users } from 'lucide-react'
import { useSession } from './session'
import { Avatar, Badge, Button, CopyButton, Empty, Item, PageTitle, Tabs } from './ui'
import { roles } from './labels'
function Teams() {
  const { members, teams, canManage, open } = useSession()
  return (
    <>
      <div className="tools">
        <div className="spacer" />
        {canManage && (
          <Button icon={Plus} className="primary" onClick={() => open({ type: 'team' })}>
            新建团队
          </Button>
        )}
      </div>
      <div className="box team-list">
        {teams.map((team) => (
          <Item
            key={team.id}
            title={team.name}
            sub={
              members
                .filter((m) => team.users.includes(m.uid))
                .map((m) => m.name)
                .join('、') || '暂无成员'
            }
            info={<Badge>{team.users.length} 人</Badge>}
          >
            <CopyButton label="团队" value={team.id} />
            {canManage && (
              <Button
                icon={Users}
                className="mini"
                onClick={() => open({ type: 'seats', id: team.id })}
              >
                管理成员
              </Button>
            )}
          </Item>
        ))}
        {!teams.length && (
          <Empty
            icon={Users}
            title="还没有团队"
            description="添加团队后，可以把对话披露给该团队。"
          />
        )}
      </div>
    </>
  )
}
function Members() {
  const { me, org, members, teams, canManage, open, go } = useSession()
  const [query, setQuery] = useState('')
  const [role, setRole] = useState('')
  const filtered = members.filter(
    (m) => (!role || m.role === role) && m.name.toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <>
      <div className="tools">
        <label className="search">
          <Search aria-hidden />
          <input
            id="member-search"
            type="search"
            aria-label="搜索成员"
            placeholder="搜索成员"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
        </label>
        <select
          aria-label="筛选角色"
          id="role-filter"
          value={role}
          onChange={(e) => setRole(e.currentTarget.value)}
        >
          <option value="">全部角色</option>
          {Object.entries(roles).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
        <div className="spacer" />
        <Button icon={Settings} onClick={() => go({ page: 'settings' })}>
          组织设置
        </Button>
        {canManage && (
          <Button icon={UserPlus} className="primary" onClick={() => open({ type: 'invite' })}>
            邀请成员
          </Button>
        )}
      </div>
      <div id="member-rows">
        <div className="members-grid">
          <div className="member-grid table-head">
            <span>成员</span>
            <span>团队</span>
            <span>角色</span>
            <span />
          </div>
          {filtered.map((m) => {
            const self = m.uid === me.id
            const manage =
              canManage &&
              !self &&
              m.role !== 'owner' &&
              (org?.role === 'owner' || m.role !== 'admin')
            return (
              <div className="member-grid" key={m.uid}>
                <div className="row">
                  <Avatar name={m.name} />
                  <span>{m.name}</span>
                  {self && <small className="you">我</small>}
                  <CopyButton label="成员" value={m.uid} />
                </div>
                <div className="group-list">
                  {teams
                    .filter((t) => t.users.includes(m.uid))
                    .map((t) => t.name)
                    .join('、') || '—'}
                </div>
                <div>{roles[m.role]}</div>
                <div>
                  {manage && (
                    <Button
                      icon={Ellipsis}
                      className="mini"
                      onClick={() => open({ type: 'role', id: m.uid })}
                    >
                      管理
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
          {!filtered.length && (
            <Empty
              icon={Users}
              title="没有符合条件的成员"
              description="请修改姓名或角色筛选条件。"
            />
          )}
          <div className="table-foot">{filtered.length} 位成员</div>
        </div>
      </div>
    </>
  )
}
export function Directory() {
  const { org, route } = useSession()
  return (
    <div className="directory-scroll">
      <div className="directory">
        <PageTitle title="组织与团队" description={'管理 ' + org?.name + ' 的成员、角色和邀请。'} />
        <Tabs first="成员" second="团队" teams />
        {route.tab === 'teams' ? <Teams /> : <Members />}
      </div>
    </div>
  )
}
