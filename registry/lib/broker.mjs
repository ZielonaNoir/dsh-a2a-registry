import { randomUUID } from 'node:crypto'
import { check, safe, sensitive, branch, action, download, parse, jobSchema } from './protocol.mjs'
import { scope, instance, transcript, addTurn, turns } from './store.mjs'

// The original DSH session identifier, tool history, workspace and credentials
// cannot occur in this protocol. Branches only hold an authorized snapshot range.
async function locked(t, id) {
  const b = check(
    await t.one('SELECT * FROM branches WHERE id=$1 AND requester=actor() FOR UPDATE', id),
  )
  check(!b.frozen, 'frozen', 409)
  const s = await scope(t, b.stream, branch)
  check(s.first_seq <= b.first_seq)
  const target = await instance(t, b.target, b.mode === 'own' ? t.uid : s.owner)
  check(
    target.card.answer && (b.mode === 'own' || (b.target === s.instance && s.answer)),
    'offline_policy',
    409,
  )
  return { b, s }
}
export async function createBranch(t, v) {
  const s = await scope(t, v.id, branch)
  check(s.cursor >= s.first_seq, 'empty', 400)
  const local = v.mode === 'own'
  const i = await instance(t, local ? v.target : s.instance, local ? t.uid : s.owner)
  check(i.card.answer && (local || s.answer), 'offline_policy', 409)
  const b = await t.one(
    'INSERT INTO branches(stream,requester,mode,target,through,first_seq,org) VALUES($1,actor(),$2,$3,$4,$5,$6) RETURNING *',
    s.id,
    v.mode,
    i.id,
    s.cursor,
    s.first_seq,
    s.org,
  )
  await addTurn(t, b.id, 'snapshot', { through: s.cursor, first: s.first_seq })
  await t.audit(local ? 'branch.own' : 'branch.source', b.id, s.org, s.owner)
  return ask(t, { ...v, id: b.id })
}
export async function ask(t, v) {
  const { b, s } = await locked(t, v.id)
  check(
    !(await t.one("SELECT 1 FROM jobs WHERE branch=$1 AND state IN ('queued','running')", b.id)),
    'busy',
    409,
  )
  if (v.op === 'advance') {
    check(b.through < s.cursor, 'no_updates', 409)
    await t.q('UPDATE branches SET through=$2 WHERE id=$1', b.id, s.cursor)
    await addTurn(t, b.id, 'snapshot', { through: s.cursor, first: b.first_seq })
    await t.audit('branch.advanced', b.id, s.org, s.owner)
    return { id: b.id }
  }
  check(
    (
      await t.one(
        "SELECT count(*)::int n FROM jobs WHERE requester=actor() AND created>now()-interval '1 minute'",
      )
    ).n < 10,
    'limited',
    429,
  )
  const job = randomUUID()
  await addTurn(t, b.id, 'user', { text: safe(v.question) }, job)
  await t.q(
    'INSERT INTO jobs(id,branch,target,requester) VALUES($1,$2,$3,actor())',
    job,
    b.id,
    b.target,
  )
  await t.audit('branch.queued', b.id, s.org, s.owner)
  return { id: b.id, job }
}
export async function branchDetail(t, id) {
  const { b, s } = await locked(t, id)
  const source = await transcript(t, s, b.first_seq, b.through)
  const history = await turns(t, id)
  await t.audit('branch.read', id, s.org, s.owner)
  return {
    source: source.messages,
    through: b.through,
    newer: b.through < s.cursor,
    turns: history,
  }
}
// Jobs are claimed by an authenticated instance, but the snapshot is fetched
// under the original requester's RLS identity, including on a delayed delivery.
export async function deliver(db, device, f) {
  const receive = f.type === 'receive'
  const job = await db.tx(device.owner, async (t) => {
    await instance(t, device.id)
    return receive
      ? t.one(
          "SELECT * FROM jobs WHERE target=$1 AND state='queued' ORDER BY created,id LIMIT 1",
          device.id,
        )
      : t.one("SELECT * FROM jobs WHERE target=$1 AND id=$2 AND state='running'", device.id, f.id)
  })
  if (!job) {
    check(receive, 'stopped', 410)
    return { job: null }
  }
  return db.tx(job.requester, async (t) => {
    const { b, s } = await locked(t, job.branch)
    check(b.target === device.id)
    const current = await t.one(
      'SELECT * FROM jobs WHERE id=$1 AND target=$2 FOR UPDATE',
      job.id,
      device.id,
    )
    check(current.state === (receive ? 'queued' : 'running'), 'stopped', 410)
    if (receive) {
      const { messages } = await transcript(t, s, b.first_seq, b.through)
      const history = (await turns(t, b.id)).filter((x) => ['user', 'assistant'].includes(x.kind))
      const last = history.pop()
      check(last?.kind === 'user')
      const context = [
        ...messages.map(({ role, text }) => ({ role, text })),
        ...history.map(({ kind, text }) => ({ role: kind, text })),
      ]
      const out = parse(jobSchema, {
        id: job.id,
        stream: s.id,
        branch: b.id,
        mode: b.mode,
        owner: device.owner,
        context,
        question: last.text,
        through: b.through,
      })
      if (Buffer.byteLength(JSON.stringify(out)) > 58 * 1024) {
        await t.q(
          "UPDATE jobs SET state='failed',error='context_limit',updated=now() WHERE id=$1",
          job.id,
        )
        await addTurn(t, b.id, 'failed', { error: 'context_limit' })
        await t.audit('branch.failed', b.id, s.org, s.owner)
        return { job: null }
      }
      await t.q("UPDATE jobs SET state='running',updated=now() WHERE id=$1", job.id)
      await t.audit('branch.dispatched', b.id, s.org, s.owner)
      return { job: out }
    }
    const err = f.error || (sensitive(f.answer) ? 'blocked' : null)
    await t.q(
      'UPDATE jobs SET state=$2,error=$3,updated=now() WHERE id=$1',
      job.id,
      err ? 'failed' : 'complete',
      err,
    )
    await addTurn(t, b.id, err ? 'failed' : 'assistant', err ? { error: err } : { text: f.answer })
    await t.audit(err ? 'branch.failed' : 'branch.replied', b.id, s.org, s.owner)
    return { ok: true }
  })
}
