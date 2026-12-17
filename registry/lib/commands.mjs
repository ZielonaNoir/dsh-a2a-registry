import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  action,
  branch,
  caps,
  check,
  code,
  download,
  expiry,
  label,
  parse,
  question,
  randomCode,
  read,
  safe,
  sha,
  subject,
  text,
  time,
  uuid,
  Fault,
} from './protocol.mjs'
import { grant, instance, member, owner, scope, transcript } from './store.mjs'
import { ask, branchDetail, createBranch } from './broker.mjs'

const roles = z.enum(['member', 'admin', 'guest'])
const schemas = {
  renameOrg: { org: uuid, name: label },
  createOrg: { name: label },
  invite: { org: uuid, role: roles },
  join: { code },
  role: { org: uuid, uid: uuid, role: roles },
  remove: { org: uuid, uid: uuid },
  team: { org: uuid, name: label },
  seat: { org: uuid, team: uuid, uid: uuid, active: z.boolean() },
  deleteTeam: { org: uuid, team: uuid },
  bind: { code },
  revokeDevice: { id: uuid },
  revokeInstance: { id: uuid },
  requests: { id: uuid, enabled: z.boolean() },
  view: { id: uuid },
  attachment: { id: uuid, seq: z.int().positive() },
  pause: { id: uuid },
  resume: { id: uuid },
  withdraw: { id: uuid },
  removeGrant: { id: uuid, grant: uuid },
  grant: { id: uuid, target: subject, caps, expires: time, first: z.int().positive() },
  request: {
    org: uuid,
    dsh: uuid,
    target: uuid,
    stream: uuid.optional(),
    purpose: text.max(800),
    caps,
    expires: time,
    action: z.boolean().optional(),
  },
  approve: { id: uuid, stream: uuid, caps, expires: time, first: z.int().positive() },
  deny: { id: uuid },
  cancel: { id: uuid },
  branch: { id: uuid, mode: z.enum(['own', 'source']), target: uuid.optional(), question },
  ask: { id: uuid, question },
  advance: { id: uuid },
  openBranch: { id: uuid },
}
export const commandSchema = z.discriminatedUnion(
  'op',
  Object.entries(schemas).map(([op, shape]) => z.strictObject({ op: z.literal(op), ...shape })),
)
const admins = ['owner', 'admin']
const online =
  "(i.online AND i.last_seen>now()-interval '45 seconds' AND i.revoked IS NULL AND d.revoked IS NULL AND NOT p.blocked)"
export async function identity(t, who) {
  const p = await t.one(
    'INSERT INTO people(id,display_name,workhash,can_share) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name,can_share=excluded.can_share WHERE people.workhash=excluded.workhash AND NOT people.blocked RETURNING id',
    who.id,
    who.name,
    who.workhash,
    who.share,
  )
  check(p)
}
export async function list(t, who) {
  const me = { id: t.uid, name: who.name, share: who.share }
  const orgs = await t.q(
    'SELECT o.id,o.name,m.role FROM orgs o JOIN members m ON m.org=o.id WHERE m.uid=actor() ORDER BY o.created',
  )
  const groups = orgs.map((o) => o.id)
  const members = await t.q(
    'SELECT m.*,p.display_name AS name FROM members m JOIN people p ON p.id=m.uid WHERE m.org=ANY($1::uuid[]) AND NOT p.blocked ORDER BY p.display_name',
    groups,
  )
  const teams = await t.q(
    "SELECT g.*,coalesce(array_agg(s.uid) FILTER(WHERE s.uid IS NOT NULL),'{}') AS users FROM teams g LEFT JOIN seats s ON s.team=g.id WHERE g.org=ANY($1::uuid[]) GROUP BY g.id ORDER BY g.name",
    groups,
  )
  const devices = await t.q(
    'SELECT i.id,i.device,i.card,i.created,i.allow_requests,i.last_seen,d.owner,p.display_name AS name,d.revoked AS device_revoked,i.revoked,' +
      online +
      ' AS online FROM instances i JOIN devices d ON d.id=i.device JOIN people p ON p.id=d.owner WHERE d.owner=actor() OR (NOT p.blocked AND i.revoked IS NULL AND d.revoked IS NULL AND EXISTS (SELECT 1 FROM members WHERE uid=d.owner AND org=ANY($1::uuid[]))) ORDER BY i.created',
    groups,
  )
  const rows = await t.q(
    "SELECT s.id,s.org,s.owner,s.instance,s.title,s.phase,s.expires,s.updated,s.answer,s.attachments,s.cursor,s.purge_at,s.purged,scope(s.id,'conversation.read') AS first_seq,scope(s.id,'attachment.download') AS download_from,scope(s.id,'branch.create') IS NOT NULL AS branching,scope(s.id,'action.request') IS NOT NULL AS actions FROM streams s WHERE s.org=ANY($1::uuid[]) ORDER BY updated DESC",
    groups,
  )
  const streams = rows.map(({ title, ...r }) => ({
    ...r,
    title: r.purged
      ? '正文已删除'
      : r.phase === 'revoked' || r.phase === 'expired' || r.expires <= new Date()
        ? '已停止披露 · ' + r.id.slice(0, 8)
        : !title
          ? '待同步'
          : r.first_seq > 1
            ? '部分披露'
            : t.open('title/' + r.id, title),
  }))
  const rights = await t.q(
    'SELECT * FROM rights WHERE stream=ANY($1::uuid[]) ORDER BY created',
    streams.filter((s) => s.owner === t.uid).map((s) => s.id),
  )
  const branches = await t.q(
    'SELECT b.*,j.state,j.error,j.updated FROM branches b LEFT JOIN LATERAL(SELECT state,error,updated FROM jobs WHERE branch=b.id ORDER BY created DESC LIMIT 1) j ON true WHERE b.requester=actor() ORDER BY j.updated DESC',
  )
  const applications = (
    await t.q(
      'SELECT * FROM applications WHERE org=ANY($1::uuid[]) ORDER BY created DESC LIMIT 100',
      groups,
    )
  ).map(({ purpose, ...a }) => ({
    ...a,
    purpose: purpose ? t.open('purpose/' + a.id, purpose) : '',
  }))
  const audit = await t.q(
    'SELECT n,actor,action,object,owner,org,at FROM audit ORDER BY n DESC LIMIT 250',
  )
  return { me, orgs, members, teams, devices, streams, rights, branches, applications, audit }
}
async function organization(t, v) {
  if (v.op === 'createOrg') {
    const o = await t.one(
      'INSERT INTO orgs(name,owner) VALUES($1,actor()) RETURNING id',
      safe(v.name),
    )
    await t.q("INSERT INTO members VALUES($1,actor(),'owner')", o.id)
    await t.audit('org.created', o.id, o.id)
    return o
  }
  if (v.op === 'join') {
    const i = check(
      await t.one('DELETE FROM invites WHERE digest=$1 AND expires>now() RETURNING *', sha(v.code)),
      'invalid_code',
      400,
    )
    check(
      i.issuer !== t.uid &&
        (await t.one(
          "SELECT 1 FROM members WHERE org=$1 AND uid=$2 AND (role='owner' OR role='admin' AND $3<>'admin')",
          i.org,
          i.issuer,
          i.role,
        )),
    )
    await t.q('INSERT INTO members VALUES($1,actor(),$2)', i.org, i.role)
    await t.audit('org.joined', t.uid, i.org)
    return { id: i.org }
  }
  const role = await member(t, v.org, admins)
  if (v.op === 'renameOrg') {
    await t.q('UPDATE orgs SET name=$2 WHERE id=$1', v.org, safe(v.name))
    await t.audit('org.renamed', v.org, v.org)
    return { id: v.org }
  }
  if (v.op === 'invite') {
    check(role === 'owner' || v.role !== 'admin')
    const key = randomCode()
    await t.q(
      "INSERT INTO invites(digest,org,issuer,role,expires) VALUES($1,$2,actor(),$3,now()+interval '24 hours')",
      sha(key),
      v.org,
      v.role,
    )
    await t.audit('invite.created', v.org, v.org)
    return { code: key }
  }
  if (v.op === 'team') {
    const team = await t.one(
      'INSERT INTO teams(org,name) VALUES($1,$2) RETURNING id',
      v.org,
      safe(v.name),
    )
    await t.audit('team.created', team.id, v.org)
    return team
  }
  if (v.team)
    check(await t.one('SELECT 1 FROM teams WHERE org=$1 AND id=$2 FOR UPDATE', v.org, v.team))
  if (v.op === 'deleteTeam') {
    await t.q('DELETE FROM teams WHERE id=$1 AND org=$2', v.team, v.org)
    await t.q('SELECT housekeeping()')
    await t.audit('team.deleted', v.team, v.org)
    return {}
  }
  const other = check(
    await t.one('SELECT role FROM members WHERE org=$1 AND uid=$2 FOR UPDATE', v.org, v.uid),
  )
  if (v.op === 'seat') {
    if (v.active)
      await t.q(
        'INSERT INTO seats(org,team,uid) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        v.org,
        v.team,
        v.uid,
      )
    else await t.q('DELETE FROM seats WHERE org=$1 AND team=$2 AND uid=$3', v.org, v.team, v.uid)
  } else {
    check(
      other.role !== 'owner' &&
        v.uid !== t.uid &&
        (role === 'owner' || (other.role !== 'admin' && v.role !== 'admin')),
    )
    if (v.op === 'role')
      await t.q('UPDATE members SET role=$3 WHERE org=$1 AND uid=$2', v.org, v.uid, v.role)
    else await t.q('DELETE FROM members WHERE org=$1 AND uid=$2', v.org, v.uid)
  }
  await t.q('SELECT housekeeping()')
  await t.audit(
    v.op === 'seat' ? (v.active ? 'team.added' : 'team.removed') : 'member.' + v.op,
    v.uid,
    v.org,
  )
  return {}
}
async function manageDevices(t, v) {
  if (v.op === 'bind') {
    const item = check(
      await t.one(
        'DELETE FROM pending WHERE digest=$1 AND expires>now() AND (expected IS NULL OR expected=actor()) RETURNING *',
        sha(v.code),
      ),
      'invalid_code',
      400,
    )
    await t.q(
      'INSERT INTO devices(id,owner,pub) VALUES($1,actor(),$2) ON CONFLICT(id) DO NOTHING',
      item.device,
      item.pub,
    )
    check(
      await t.one(
        'SELECT id FROM devices WHERE id=$1 AND pub=$2 AND owner=actor() AND revoked IS NULL FOR UPDATE',
        item.device,
        item.pub,
      ),
    )
    await t.q(
      'INSERT INTO instances(id,device,card) VALUES($1,$2,$3)',
      item.instance,
      item.device,
      item.card,
    )
    await t.audit('instance.bound', item.instance, null, t.uid)
    return { id: item.instance }
  }
  if (v.op === 'revokeDevice') {
    check(
      await t.one(
        'UPDATE devices SET revoked=now() WHERE owner=actor() AND id=$1 AND revoked IS NULL RETURNING id',
        v.id,
      ),
    )
    await t.q('UPDATE instances SET online=false WHERE device=$1', v.id)
  } else {
    const filter =
      ' WHERE i.id=$1 AND i.device IN(SELECT id FROM devices WHERE owner=actor() AND revoked IS NULL) AND i.revoked IS NULL RETURNING id'
    check(
      v.op === 'requests'
        ? await t.one('UPDATE instances i SET allow_requests=$2' + filter, v.id, v.enabled)
        : await t.one('UPDATE instances i SET revoked=now(),online=false' + filter, v.id),
    )
  }
  await t.q('SELECT housekeeping()')
  await t.audit('instance.' + v.op, v.id, null, t.uid)
  return {}
}
async function manage(t, v) {
  const s = await owner(t, v.id)
  check(['syncing', 'paused', 'active'].includes(s.phase) && s.expires > new Date(), 'stopped', 410)
  if (['resume', 'grant'].includes(v.op)) await member(t, s.org, ['owner', 'admin', 'member'])
  if (v.op === 'grant') {
    const id = await grant(t, s, v.target, v.caps, v.expires, v.first)
    return { id }
  }
  if (v.op === 'removeGrant') {
    check(
      await t.one(
        'UPDATE rights SET revoked=now() WHERE stream=$1 AND id=$2 AND revoked IS NULL RETURNING id',
        s.id,
        v.grant,
      ),
    )
    await t.audit('grant.revoked', v.grant, s.org, t.uid)
  } else {
    if (v.op === 'resume') check(s.phase === 'paused', 'conflict', 409)
    if (v.op === 'pause') check(s.phase !== 'paused', 'conflict', 409)
    const phase =
      v.op === 'withdraw'
        ? 'revoked'
        : v.op === 'pause'
          ? 'paused'
          : s.cursor
            ? 'active'
            : 'syncing'
    await t.q(
      "UPDATE streams SET phase=$2,ticket=NULL,ticket_until=NULL,updated=now(),purge_at=CASE WHEN $2='revoked' THEN now()+interval '24 hours' END WHERE id=$1",
      s.id,
      phase,
    )
    if (v.op === 'withdraw') {
      await t.q('UPDATE rights SET revoked=now() WHERE stream=$1 AND revoked IS NULL', s.id)
    }
    await t.audit('disclosure.' + v.op, s.id, s.org, t.uid)
  }
  await t.q('SELECT housekeeping()')
  return {}
}
async function applications(t, v) {
  if (v.op === 'request') {
    await member(t, v.org)
    await instance(t, v.dsh)
    const target = check(
      await t.one(
        'SELECT d.owner FROM instances i JOIN devices d ON d.id=i.device JOIN members m ON m.uid=d.owner AND m.org=$1 JOIN people p ON p.id=d.owner WHERE i.id=$2 AND d.owner<>actor() AND i.revoked IS NULL AND d.revoked IS NULL AND i.allow_requests AND NOT p.blocked',
        v.org,
        v.target,
      ),
    )
    check(
      (
        await t.one(
          "SELECT count(*)::int n FROM applications WHERE issuer=actor() AND target=$1 AND created>now()-interval '10 minutes'",
          v.target,
        )
      ).n < 3,
      'limited',
      429,
    )
    if (v.action) {
      const s = await scope(t, check(v.stream), action)
      check(s.instance === v.target && s.org === v.org && v.caps.includes(action))
    }
    const id = randomUUID()
    // An unverified invitation reference cannot be used as a conversation-existence oracle.
    await t.q(
      'INSERT INTO applications(id,org,issuer,owner,dsh,target,hint,caps,purpose,expires,action_only) VALUES($1,$2,actor(),$3,$4,$5,$6,$7,$8,$9,$10)',
      id,
      v.org,
      target.owner,
      v.dsh,
      v.target,
      v.stream || null,
      v.caps,
      t.seal('purpose/' + id, safe(v.purpose)),
      expiry(v.expires),
      !!v.action,
    )
    await t.audit(v.action ? 'action.requested' : 'request.sent', id, v.org, target.owner)
    return { id }
  }
  const a = check(
    await t.one(
      "SELECT * FROM applications WHERE id=$1 AND status='pending' AND expires>now() FOR UPDATE",
      v.id,
    ),
  )
  check(v.op === 'cancel' ? a.issuer === t.uid : a.owner === t.uid)
  let status = v.op === 'cancel' ? 'cancelled' : v.op === 'deny' ? 'denied' : 'approved'
  let gid = null
  if (v.op === 'approve') {
    const s = await owner(t, v.stream)
    check(
      s.org === a.org &&
        s.instance === a.target &&
        (!a.hint || a.hint === s.id) &&
        s.phase === 'active' &&
        s.expires > new Date(),
    )
    await member(t, s.org, ['owner', 'admin', 'member'])
    await instance(t, a.dsh, a.issuer)
    check(v.caps.every((c) => a.caps.includes(c)) && v.expires <= Number(a.expires))
    if (a.action_only) {
      check(await t.one('SELECT 1 WHERE action_allowed($1,$2)', s.id, a.issuer))
      status = 'acknowledged'
    } else
      gid = await grant(t, s, { kind: 'member', subject: a.issuer }, v.caps, v.expires, v.first)
  }
  await t.q(
    'UPDATE applications SET status=$2,grant_id=$3,stream=$4 WHERE id=$1',
    a.id,
    status,
    gid,
    v.stream || null,
  )
  await t.audit('request.' + status, a.id, a.org, a.issuer)
  return { id: a.id }
}
export async function command(t, who, input) {
  const v = parse(commandSchema, input)
  if (
    [
      'createOrg',
      'renameOrg',
      'invite',
      'join',
      'role',
      'remove',
      'team',
      'seat',
      'deleteTeam',
    ].includes(v.op)
  )
    return organization(t, v)
  if (['bind', 'revokeDevice', 'revokeInstance', 'requests'].includes(v.op))
    return manageDevices(t, v)
  if (['request', 'approve', 'deny', 'cancel'].includes(v.op)) {
    if (v.op === 'approve') check(who.share)
    return applications(t, v)
  }
  if (['grant', 'pause', 'resume', 'withdraw', 'removeGrant'].includes(v.op)) {
    if (['grant', 'resume'].includes(v.op)) check(who.share)
    return manage(t, v)
  }
  if (v.op === 'branch') return createBranch(t, v)
  if (v.op === 'advance' || v.op === 'ask') return ask(t, v)
  if (v.op === 'openBranch') return branchDetail(t, v.id)
  const s = await scope(t, v.id)
  if (v.op === 'view') {
    const result = await transcript(t, s)
    await t.audit('disclosure.read', s.id, s.org, s.owner)
    const start = (await t.one("SELECT scope($1,'attachment.download') n", s.id)).n
    result.files = result.files.map((x) => ({ ...x, allowed: !!start && x.seq >= start }))
    return { ...result, cursor: s.cursor }
  }
  if (v.op === 'attachment') {
    const r = check(
      await t.one('SELECT payload FROM documents WHERE stream=$1 AND seq=$2', s.id, v.seq),
    )
    await t.audit('attachment.download', s.id, s.org, s.owner)
    return { content: t.open('document/' + s.id + '/' + v.seq, r.payload) }
  }
  throw new Fault('invalid', 400)
}
