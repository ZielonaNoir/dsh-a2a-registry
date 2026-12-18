import { useState } from 'react'
import { Building2, Check, Mail, Plus } from 'lucide-react'
import { command, signedOut, type Member, type Team } from '../api'
import { roles, ensure } from '../labels'
import { useSession } from '../session'
import { Button, Meta } from '../ui'
import { Form, TextField, Note, Code, Choice, CheckBox, Confirm, code, value } from './Form'

export function Password() {
  async function save(f: FormData) {
    const newPassword = value(f, 'newPassword')
    ensure(newPassword === value(f, 'repeat'), '两次输入的新密码不同。')
    const r = await fetch('/auth/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: value(f, 'password'), newPassword }),
    })
    ensure(r.ok, '修改失败，请检查当前密码和新密码。')
    signedOut()
  }
  return (
    <Form title="修改账号密码" label="保存并退出" submit={save}>
      <TextField
        caption="当前密码"
        name="password"
        type="password"
        autoComplete="current-password"
        maxLength={512}
      />
      <TextField
        caption="新密码"
        name="newPassword"
        type="password"
        autoComplete="new-password"
        minLength={12}
        maxLength={128}
      />
      <TextField
        caption="确认新密码"
        name="repeat"
        type="password"
        autoComplete="new-password"
        minLength={12}
        maxLength={128}
      />
      <Note>新密码至少 12 位。保存后，所有设备都需要重新登录摇光。</Note>
    </Form>
  )
}
export function SwitchOrganization() {
  const { state, orgId, choose, open } = useSession()
  return (
    <Form title="切换组织">
      {state.orgs.map((o) => (
        <Button
          key={o.id}
          className="choice"
          icon={o.id === orgId ? Check : Building2}
          onClick={() => choose(o.id)}
        >
          {o.name}
        </Button>
      ))}
      <Button icon={Plus} className="choice" onClick={() => open({ type: 'createOrg' })}>
        创建组织
      </Button>
      <Button icon={Mail} className="choice" onClick={() => open({ type: 'join' })}>
        使用邀请码
      </Button>
    </Form>
  )
}
export function Join({ create }: { create: boolean }) {
  const { choose, refresh } = useSession()
  async function submit(f: FormData) {
    const { id } = await command(
      create ? { op: 'createOrg', name: value(f, 'name') } : { op: 'join', code: code(f) },
    )
    await refresh()
    choose(id, { page: 'orgs' })
  }
  return (
    <Form title={create ? '创建组织' : '加入组织'} label={create ? '创建' : '加入'} submit={submit}>
      {create ? (
        <TextField caption="组织名称" name="name" placeholder="例如，研发中心" />
      ) : (
        <TextField caption="一次性邀请码" name="code" />
      )}
    </Form>
  )
}
function RoleSelect({ member }: { member?: Member }) {
  const { org } = useSession()
  return (
    <Choice
      caption={member ? '组织角色' : '加入后角色'}
      name="role"
      defaultValue={member?.role ?? 'member'}
    >
      {Object.entries(roles)
        .filter(([k]) => k !== 'owner' && (k !== 'admin' || org?.role === 'owner'))
        .map(([k, n]) => (
          <option key={k} value={k}>
            {n}
          </option>
        ))}
    </Choice>
  )
}
export function Invite() {
  const { orgId, open } = useSession()
  async function submit(f: FormData) {
    const { code } = await command({ op: 'invite', org: orgId, role: value(f, 'role') })
    open({ type: 'invited', code })
  }
  return (
    <Form title="邀请成员" label="生成邀请码" submit={submit}>
      <RoleSelect />
      <Note>生成一个有效期为 24 小时的一次性邀请码。请通过可信渠道交给指定成员。</Note>
    </Form>
  )
}
export function Invitation({ token }: { token: string }) {
  return (
    <Form title="组织邀请码">
      <Code value={token} />
      <Meta>成员登录注册站后，打开顶部组织菜单并选择「使用邀请码」。</Meta>
    </Form>
  )
}
export function ManageMember({ member, remove }: { member: Member; remove: boolean }) {
  const { orgId, done, open } = useSession()
  const uid = member.uid
  if (remove)
    return (
      <Confirm
        title="移出组织"
        label="确认移出"
        run={async () => {
          await command({ op: 'remove', org: orgId, uid })
          await done('已移出组织')
        }}
      >
        成员 {member.name} 会失去此组织中的披露权限，其发起的披露将停止。
      </Confirm>
    )
  return (
    <Form
      title={'管理成员 · ' + member.name}
      label="保存"
      submit={async (f) => {
        await command({ op: 'role', org: orgId, uid, role: value(f, 'role') })
        await done('角色已更新')
      }}
      extra={
        <>
          <Button className="danger" onClick={() => open({ type: 'remove', id: uid })}>
            移出组织
          </Button>
          <span className="spacer" />
        </>
      }
    >
      <RoleSelect member={member} />
    </Form>
  )
}
export function CreateTeam() {
  const { orgId, done } = useSession()
  return (
    <Form
      title="新建团队"
      label="创建"
      submit={async (f) => {
        await command({ op: 'team', name: value(f, 'name'), org: orgId })
        await done('团队已创建')
      }}
    >
      <TextField caption="团队名称" name="name" />
    </Form>
  )
}
export function Seats({ team, remove }: { team: Team; remove: boolean }) {
  const { members, orgId, done, open, refresh } = useSession()
  // Track explicit edits only. Other admins can update the team while this dialog is open.
  const [edits, setEdits] = useState<Record<string, boolean>>({})
  if (remove)
    return (
      <Confirm
        title="删除团队"
        label="删除团队"
        run={async () => {
          await command({ op: 'deleteTeam', org: orgId, team: team.id })
          await done('团队已删除')
        }}
      >
        删除 {team.name} 后，授予此团队的访问权限也将撤销。
      </Confirm>
    )
  async function submit() {
    try {
      for (const m of members) {
        const active = edits[m.uid]
        if (active !== undefined && team.users.includes(m.uid) !== active)
          await command({ op: 'seat', org: orgId, team: team.id, uid: m.uid, active })
      }
    } catch (error) {
      await refresh()
      throw error
    }
    await done('团队成员已更新')
  }
  return (
    <Form
      title={team.name + ' · 成员'}
      label="保存成员"
      submit={submit}
      extra={
        <>
          <Button className="danger" onClick={() => open({ type: 'deleteTeam', id: team.id })}>
            删除团队
          </Button>
          <span className="spacer" />
        </>
      }
    >
      <Note>加入团队后，该用户立即获得团队被授予的对话权限。</Note>
      <div className="checks">
        {members.map((m) => (
          <CheckBox
            key={m.uid}
            name="users"
            value={m.uid}
            checked={edits[m.uid] ?? team.users.includes(m.uid)}
            onChange={(e) => {
              const next = { ...edits }
              if (team.users.includes(m.uid) === e.currentTarget.checked) delete next[m.uid]
              else next[m.uid] = e.currentTarget.checked
              setEdits(next)
            }}
          >
            {m.name}
          </CheckBox>
        ))}
      </div>
    </Form>
  )
}
