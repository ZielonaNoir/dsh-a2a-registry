import pg from 'pg'
import { randomUUID } from 'node:crypto'
import {
  crypt,
  check,
  Fault,
  safe,
  expiry,
  project,
  download,
  token,
  eq,
  sha,
  digest,
  link,
} from './protocol.mjs'

export function database(config, secret) {
  const db = new pg.Pool({
    ...config,
    options:
      '-c search_path=relay,pg_catalog -c statement_timeout=7000 -c lock_timeout=3500 -c idle_in_transaction_session_timeout=10000',
    max: 12,
    connectionTimeoutMillis: 5000,
  })
  db.on('error', () => console.error('postgres connection closed'))
  const vault = crypt(secret)
  async function tx(uid, fn) {
    const c = await db.connect()
    try {
      await c.query('BEGIN')
      await c.query("SELECT set_config('relay.uid',$1,true)", [uid || ''])
      const q = async (sql, ...args) => (await c.query(sql, args)).rows
      const one = async (...args) => (await q(...args))[0]
      const audit = async (action, object, org = null, owner = null) =>
        q(
          'INSERT INTO audit(actor,action,object,org,owner) VALUES(actor(),$1,$2,$3,$4)',
          action,
          object,
          org,
          owner,
        )
      const tools = { ...vault, q, one, uid, audit }
      const value = await fn(tools)
      await c.query('COMMIT')
      return value
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {})
      throw e
    } finally {
      c.release()
    }
  }
  return { tx, close: () => db.end() }
}
export async function member(t, org, roles) {
  const row = check(
    await t.one('SELECT role FROM members WHERE org=$1 AND uid=actor() FOR SHARE', org),
  )
  if (roles) check(roles.includes(row.role))
  return row.role
}
export async function instance(t, id, owner = t.uid) {
  return check(
    await t.one(
      'SELECT i.*,d.owner FROM instances i JOIN devices d ON d.id=i.device JOIN people p ON p.id=d.owner WHERE i.id=$1 AND d.owner=$2 AND d.revoked IS NULL AND i.revoked IS NULL AND NOT p.blocked FOR SHARE OF i,d',
      id,
      owner,
    ),
  )
}
export async function owner(t, id, lock = true) {
  return check(
    await t.one(
      'SELECT * FROM streams WHERE id=$1 AND owner=actor()' + (lock ? ' FOR UPDATE' : ''),
      id,
    ),
  )
}
export async function scope(t, id, cap = 'conversation.read') {
  const s = check(
    await t.one('SELECT s.*,scope(id,$2) AS first_seq FROM streams s WHERE id=$1', id, cap),
  )
  check(s.first_seq != null)
  return s
}
export async function grant(t, s, target, caps, until, first = 1) {
  check(!['revoked', 'expired'].includes(s.phase) && s.expires > new Date())
  check(!caps.includes(download) || s.attachments, 'no_documents', 400)
  check(first <= s.cursor + 1, 'invalid', 400)
  check(
    target.kind === 'member'
      ? target.subject !== s.owner &&
          (await t.one(
            'SELECT 1 FROM members WHERE org=$1 AND uid=$2 FOR SHARE',
            s.org,
            target.subject,
          ))
      : target.kind === 'team'
        ? await t.one('SELECT 1 FROM teams WHERE org=$1 AND id=$2 FOR SHARE', s.org, target.subject)
        : target.subject === s.org,
  )
  const { id } = await t.one(
    'INSERT INTO rights(stream,kind,subject,caps,first_seq,expires) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
    s.id,
    target.kind,
    target.subject,
    caps,
    first,
    expiry(until, s.expires),
  )
  await t.audit('grant.created', id, s.org, s.owner)
  return id
}
export async function transcript(t, s, first = s.first_seq, through = s.cursor) {
  const rows = await t.q(
    'SELECT seq,payload FROM events WHERE stream=$1 AND seq BETWEEN $2 AND $3 ORDER BY seq',
    s.id,
    first,
    through,
  )
  check(rows.length === through - first + 1, 'unavailable', 409)
  return project(
    rows.map((r) => ({ seq: r.seq, data: t.open('event/' + s.id + '/' + r.seq, r.payload) })),
  )
}
export async function upload(t, device, f) {
  const i = await instance(t, device)
  const { id } = f
  if (f.type === 'begin') {
    const p = f.policy
    await member(t, p.org, ['owner', 'admin', 'member'])
    check(!p.answer || i.card.answer)
    const row = await t.one(
      'INSERT INTO streams(id,org,owner,instance,reference,expires,answer,attachments) VALUES($1,$2,actor(),$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING RETURNING *',
      id,
      p.org,
      device,
      f.reference,
      expiry(p.expires),
      p.answer,
      p.attachments,
    )
    if (row) {
      for (const target of p.targets) await grant(t, row, target, p.caps, p.expires)
      await t.audit('sync.started', id, p.org, t.uid)
    }
  }
  const s = await owner(t, id)
  check(s.instance === device && (!f.reference || s.reference === f.reference))
  if (s.phase === 'paused') throw new Fault('paused', 409)
  check(
    ['syncing', 'active'].includes(s.phase) &&
      s.expires > new Date() &&
      (await t.one(
        'SELECT 1 FROM rights WHERE stream=$1 AND revoked IS NULL AND expires>now()',
        id,
      )),
    'stopped',
    410,
  )
  await member(t, s.org, ['owner', 'admin', 'member'])
  if (f.type === 'probe') return { cursor: s.cursor, head: s.head }
  if (f.type === 'begin' || f.type === 'resume') {
    const ticket = token()
    await t.q(
      "UPDATE streams SET ticket=$2,ticket_until=now()+interval '90 seconds' WHERE id=$1",
      id,
      sha(ticket),
    )
    return {
      ticket,
      cursor: s.cursor,
      head: s.head,
      pending: s.pending_cursor,
      chain: s.pending_head,
    }
  }
  check(eq(s.ticket, sha(f.ticket)) && s.ticket_until > new Date(), 'ticket', 409)
  if (f.type === 'batch') {
    let cursor = s.pending_cursor,
      head = s.pending_head,
      stored = s.stored_bytes
    for (const e of f.events) {
      check(e.digest === digest(e.id, e.seq, e.data), 'bad_hash', 409)
      if (e.seq <= cursor) {
        // Pending events are intentionally hidden by RLS until checkpoint.
        check(
          await t.one('SELECT 1 WHERE event_matches($1,$2,$3,$4)', id, e.seq, e.id, e.digest),
          'conflict',
          409,
        )
        continue
      }
      check(e.seq === cursor + 1 && e.seq <= 32768, 'sequence', 409)
      const { content, ...data } = e.data
      if (data.kind === 'title') safe(data.title)
      if (data.text) safe(data.text)
      if (content) {
        check(s.attachments && sha(content) === data.sha)
        safe(content)
        safe(data.name)
      }
      head = link(head, e.digest)
      const payload = t.seal('event/' + id + '/' + e.seq, data)
      const attachment = content ? t.seal('document/' + id + '/' + e.seq, content) : null
      stored += payload.length + (attachment?.length ?? 0)
      check(stored <= 16 * 1024 * 1024, 'large', 413)
      await t.q(
        'INSERT INTO events(stream,seq,event_key,digest,chain,payload) VALUES($1,$2,$3,$4,$5,$6)',
        id,
        e.seq,
        e.id,
        e.digest,
        head,
        payload,
      )
      if (attachment)
        await t.q(
          'INSERT INTO documents(stream,seq,payload) VALUES($1,$2,$3)',
          id,
          e.seq,
          attachment,
        )
      cursor = e.seq
    }
    await t.q(
      'UPDATE streams SET pending_cursor=$2,pending_head=$3,stored_bytes=$4 WHERE id=$1',
      id,
      cursor,
      head,
      stored,
    )
    return { pending: cursor, chain: head }
  }
  check(
    f.type === 'commit' && f.cursor === s.pending_cursor && f.head === s.pending_head,
    'incomplete',
    409,
  )
  const row = await t.one(
    "UPDATE streams SET phase='active',cursor=pending_cursor,head=pending_head,ticket=NULL,ticket_until=NULL,updated=now() WHERE id=$1 RETURNING *,1::int AS first_seq",
    id,
  )
  const { title } = await transcript(t, row)
  check(title, 'missing_title', 409)
  await t.q('UPDATE streams SET title=$2 WHERE id=$1', id, t.seal('title/' + id, title))
  if (!s.cursor) await t.audit('disclosure.published', id, s.org, t.uid)
  return { cursor: row.cursor, head: row.head }
}
export async function addTurn(t, bid, kind, body, key = randomUUID()) {
  const { n } = await t.one('SELECT coalesce(max(seq),0)+1 AS n FROM turns WHERE branch=$1', bid)
  await t.q(
    'INSERT INTO turns(branch,seq,event_key,kind,payload,digest) VALUES($1,$2,$3,$4,$5,$6)',
    bid,
    n,
    key,
    kind,
    t.seal('turn/' + bid + '/' + n, body),
    sha(JSON.stringify([key, kind, body])),
  )
}
export async function turns(t, bid) {
  return (
    await t.q('SELECT kind,seq,payload,created FROM turns WHERE branch=$1 ORDER BY seq', bid)
  ).map((r) => ({
    kind: r.kind,
    seq: r.seq,
    at: r.created,
    ...t.open('turn/' + bid + '/' + r.seq, r.payload),
  }))
}
