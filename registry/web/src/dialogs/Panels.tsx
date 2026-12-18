import { useEffect } from 'react'
import { useSession, type Panel } from '../session'
import { Commands } from '../Navigation'
import {
  Invitation,
  Invite,
  Join,
  CreateTeam,
  ManageMember,
  Password,
  Seats,
  SwitchOrganization,
} from './Organization'
import { Bind, ConfirmBinding, DeviceCard, Register, RevokeDevice } from './Device'
import { Grant, Manage, Publish, Stop } from './Disclosure'
import { Advance, ApplicationDetails, Ask, Request } from './Collaboration'
import { Form, Note } from './Form'

function Dismiss() {
  const { open } = useSession()
  useEffect(() => open(null), [open])
  return null
}

// Resolve IDs from the latest authorized response, never from an object
// retained when a dialog was opened. Access can change mid-interaction.
export function Panels({ panel: p }: { panel: Panel }) {
  const {
    org,
    me,
    members,
    teams,
    applications,
    devices,
    canManage,
    streams,
    local,
    incoming,
    state,
  } = useSession()
  const id = 'id' in p ? p.id : undefined
  const s = streams.find((item) => item.id === id)
  const device = devices.find((item) => item.id === id)
  const canPublish = me.share && org && org.role !== 'guest'
  switch (p.type) {
    case 'search':
      return <Commands />
    case 'switch':
      return <SwitchOrganization />
    case 'createOrg':
    case 'join':
      return <Join create={p.type === 'createOrg'} />
    case 'password':
      return <Password />
    case 'invite':
      if (canManage) return <Invite />
      break
    case 'invited':
      if (canManage) return <Invitation token={p.code} />
      break
    case 'team':
      if (canManage) return <CreateTeam />
      break
    case 'seats':
    case 'deleteTeam': {
      const team = teams.find((t) => t.id === p.id)
      if (team && canManage) return <Seats team={team} remove={p.type === 'deleteTeam'} />
      break
    }
    case 'role':
    case 'remove': {
      const m = members.find((m) => m.uid === p.id)
      if (
        m &&
        canManage &&
        me.id !== m.uid &&
        m.role !== 'owner' &&
        (m.role !== 'admin' || org?.role === 'owner')
      )
        return <ManageMember member={m} remove={p.type === 'remove'} />
      break
    }
    case 'bind':
      return <Bind />
    case 'register':
      return <Register />
    case 'bindCode':
      return <ConfirmBinding here={p} />
    case 'external':
      return <ConfirmBinding />
    case 'card':
      if (device) return <DeviceCard device={device} />
      break
    case 'revokeInstance':
    case 'revokeDevice':
      if (device && device.owner === me.id && !device.revoked && !device.device_revoked)
        return <RevokeDevice op={p.type} device={device} />
      break
    case 'publish':
      if (!incoming) break
      if (!me.share)
        return (
          <Form title="无法披露">
            <Note>当前账号没有披露权限。</Note>
          </Form>
        )
      if (!local.bound) return <Bind />
      if (!org) return <SwitchOrganization />
      if (!canPublish)
        return (
          <Form title="无法披露">
            <Note>访客不能在当前组织披露，请切换到有权限的组织。</Note>
          </Form>
        )
      return <Publish session={incoming} />
    case 'manage':
    case 'grant':
    case 'pause':
    case 'withdraw':
    case 'removeGrant':
      if (!s || s.owner !== me.id || s.phase === 'expired' || s.phase === 'revoked') break
      if (p.type === 'manage') return <Manage stream={s} />
      if (p.type === 'grant') return canPublish ? <Grant stream={s} /> : <Dismiss />
      if (
        p.type === 'removeGrant' &&
        !state.rights.some((r) => r.stream === s.id && r.id === p.grant && !r.revoked)
      )
        break
      return (
        <Stop
          id={s.id}
          pause={p.type === 'pause'}
          grant={p.type === 'removeGrant' ? p.grant : undefined}
        />
      )
    case 'branch':
      if (s?.phase === 'active' && s.branching && (p.mode !== 'source' || s.answer))
        return <Ask id={s.id} mode={p.mode} />
      break
    case 'ask':
    case 'advance':
      if (
        state.branches.some(
          (b) =>
            b.org === org?.id &&
            b.id === p.id &&
            !b.frozen &&
            streams.some((s) => s.id === b.stream && s.phase === 'active' && s.branching),
        )
      )
        return p.type === 'ask' ? <Ask id={p.id} /> : <Advance id={p.id} />
      break
    case 'request':
      return <Request target={p.id} />
    case 'action':
      if (s?.phase === 'active' && s.actions && s.owner !== me.id) return <Request action={s} />
      break
    case 'application': {
      const a = applications.find((a) => a.id === p.id)
      if (a) return <ApplicationDetails application={a} />
      break
    }
  }
  return <Dismiss />
}
