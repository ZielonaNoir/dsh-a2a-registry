import { zstdDecompressSync } from 'node:zlib'
import { randomUUID } from 'node:crypto'
import {
  check,
  digest,
  link,
  parse,
  label,
  native,
  document,
  safe,
  sensitive,
  sha,
} from '../lib/protocol.mjs'

const MiB = 1024 ** 2
// DSH v4 uses independent concatenated Zstandard frames. Scan block lengths
// instead of searching for magic bytes inside compressed blocks. Never commit a torn tail.
export function* frames(b) {
  check(b.length <= 64 * MiB, 'large', 413)
  let i = 0,
    total = 0
  while (i < b.length) {
    const start = i
    check(i + 5 <= b.length && b.readUInt32LE(i) === 0xfd2fb528, 'partial', 409)
    const flag = b[i + 4],
      single = (flag & 32) !== 0,
      dictionary = flag & 3,
      size = flag >>> 6
    check(!(flag & 24), 'format', 422)
    i +=
      5 +
      (single ? 0 : 1) +
      (dictionary === 3 ? 4 : dictionary) +
      (size ? 1 << size : Number(single))
    let last = false
    do {
      check(i + 3 <= b.length, 'partial', 409)
      const h = b.readUIntLE(i, 3),
        kind = (h >> 1) & 3
      check(kind !== 3, 'format', 422)
      i += 3 + (kind === 1 ? 1 : h >>> 3)
      last = (h & 1) !== 0
    } while (!last)
    if (flag & 4) i += 4
    check(i <= b.length, 'partial', 409)
    const frame = zstdDecompressSync(b.subarray(start, i), {
      maxOutputLength: Math.min(32 * MiB, 128 * MiB - total),
    })
    total += frame.length
    check(total < 128 * MiB, 'large', 413)
    yield frame
  }
}
export function journal(bytes, id) {
  parse(native, id)
  let first = true,
    prev = -1,
    blocked = 0,
    title = '',
    titleAt = 0,
    len = 0
  const items = []
  for (const frame of frames(bytes)) {
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(frame)
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      const r = JSON.parse(line)
      if (first) {
        check(
          r.type === 'session' && r.version === 4 && r.id === id && !(r.delegationDepth > 0),
          'format',
          422,
        )
        first = false
        continue
      }
      check(Number.isSafeInteger(r.seq) && r.seq > prev, 'format', 422)
      prev = r.seq
      if (r.type === 'session/title') {
        const v = label.safeParse(r.data?.title)
        title = v.success && !sensitive(v.data) ? v.data : ''
        titleAt = r.time
        continue
      }
      if (r.surfaceOp !== 'append') continue
      const user = r.type === 'user/message' && r.data?.source?.kind === 'user'
      const bot =
        r.type === 'assistant/message' &&
        r.data?.message?.role === 'assistant' &&
        r.data?.message?.source?.kind === 'model'
      if (!user && !bot) continue
      const blocks = user ? r.data.content : r.data.message.content
      check(Array.isArray(blocks), 'format', 422)
      const text = blocks
        .filter((x) => x?.type === 'text' && typeof x.text === 'string')
        .map((x) => x.text)
        .join('')
        .trim()
      if (!text) continue
      if (!text.isWellFormed() || text.includes('\0') || sensitive(text)) {
        blocked++
        continue
      }
      len += Buffer.byteLength(text)
      check(text.length <= 180000 && len <= 8 * MiB && items.length < 12000, 'large', 413)
      items.push({ key: r.seq, role: user ? 'user' : 'assistant', text, at: r.time })
    }
  }
  check(!first, 'empty', 400)
  // A title generated from an excluded prompt can itself disclose that prompt.
  if (blocked) title = ''
  const view = { items, blocked, title, titleAt }
  return { ...view, revision: sha(JSON.stringify(view)) }
}
export function initial(id, view, p) {
  check(view.revision === p.revision, 'changed', 409)
  check(
    view.items.some((x) => !p.excluded.includes(x.key)),
    'empty',
    400,
  )
  if (p.excluded.length && view.title) check(p.title.trim() !== view.title, 'change_title', 400)
  check(
    !p.followTitle || (!p.excluded.length && !!view.title && view.title === p.title),
    'invalid',
    400,
  )
  const s = {
    id: randomUUID(),
    native: id,
    reference: randomUUID(),
    policy: p.policy,
    followTitle: p.followTitle,
    custom: safe(p.title),
    excluded: p.excluded,
    denied: view.items.filter((x) => p.excluded.includes(x.key)).map((x) => sha(x.text)),
    cursor: 0,
    head: '',
    refs: {},
    status: 'syncing',
    blocked: view.blocked,
  }
  stage(s, view, p.files)
  return s
}
export function stage(s, view, files = []) {
  check(!s.pending, 'busy', 409)
  let cursor = s.cursor,
    head = s.head
  const events = [],
    refs = {},
    at = Date.now()
  const append = (data) => {
    const id = randomUUID()
    const d = digest(id, ++cursor, data)
    head = link(head, d)
    events.push({ id, seq: cursor, data, digest: d })
  }
  const title = (s.followTitle && view.title) || s.custom
  if (!s.cursor || title !== s.title) append({ kind: 'title', title, at })
  const excluded = new Set(s.excluded),
    denied = new Set(s.denied)
  for (const item of view.items) {
    if (excluded.has(item.key) || denied.has(sha(item.text))) continue
    const { key, ...value } = item
    const previous = s.refs[key],
      ref = previous?.ref || randomUUID(),
      hash = sha(JSON.stringify(value))
    refs[key] = { ref, hash }
    if (previous?.hash !== hash) append({ kind: previous ? 'edit' : 'message', ref, ...value })
  }
  for (const [key, v] of Object.entries(s.refs)) {
    if (!refs[key]) append({ kind: 'delete', ref: v.ref, at })
  }
  check(files.length <= 4 && (!files.length || s.policy.attachments), 'invalid', 400)
  for (const f of files) {
    const { name, content } = parse(document, f)
    safe(name)
    safe(content)
    append({ kind: 'attachment', name, content, sha: sha(content), at })
  }
  s.blocked = view.blocked
  if (events.length)
    s.pending = { cursor, head, title, refs, events, fingerprint: view.fingerprint }
  return events.length
}
// A durable pending batch retains its event IDs through transport failures.
// Neither unacknowledged cursors nor a server-provided cursor may skip a local event.
export function retire(s, status) {
  // Keep a content-free receipt for the owner, not the local session reference or outbox.
  for (const key of Object.keys(s))
    if (!['id', 'cursor', 'lastSync', 'blocked'].includes(key)) delete s[key]
  s.status = status
}
export async function sync(s, channel, persist, load) {
  if (Date.now() >= s.policy.expires) {
    retire(s, 'expired')
    await persist()
    return
  }
  let ack = await channel(
    s.cursor
      ? { type: s.pending ? 'resume' : 'probe', id: s.id }
      : { type: 'begin', id: s.id, policy: s.policy, reference: s.reference },
  )
  if (!s.pending) {
    check(ack.cursor === s.cursor && ack.head === s.head, 'conflict', 409)
    const previous = s.blocked
    const view = await load(s.fingerprint)
    if (!view || !stage(s, view)) {
      const changed = s.status !== 'active' || previous !== s.blocked
      if (view) s.fingerprint = view.fingerprint
      s.status = 'active'
      if (changed) await persist()
      return
    }
    await persist()
    ack = await channel({ type: 'resume', id: s.id })
  }
  const p = s.pending
  let from = 0,
    head = s.head
  check(
    ack.pending >= s.cursor && ack.pending <= p.cursor && [s.cursor, p.cursor].includes(ack.cursor),
    'conflict',
    409,
  )
  for (; from < ack.pending - s.cursor; from++) head = link(head, p.events[from].digest)
  check(head === ack.chain, 'conflict', 409)
  while (from < p.events.length) {
    const events = []
    let size = 0
    while (from < p.events.length && events.length < 48) {
      const item = p.events[from],
        n = Buffer.byteLength(JSON.stringify(item))
      if (size + n > 800 * 1024) break
      size += n
      events.push(item)
      from++
      head = link(head, item.digest)
    }
    check(events.length, 'large', 413)
    const done = await channel({ type: 'batch', id: s.id, ticket: ack.ticket, events })
    check(done.pending === s.cursor + from && done.chain === head, 'conflict', 409)
  }
  if (ack.cursor !== p.cursor) {
    const done = await channel({
      type: 'commit',
      id: s.id,
      ticket: ack.ticket,
      cursor: p.cursor,
      head: p.head,
    })
    check(done.cursor === p.cursor && done.head === p.head, 'conflict', 409)
  } else check(ack.head === p.head, 'conflict', 409)
  Object.assign(s, {
    cursor: p.cursor,
    head: p.head,
    refs: p.refs,
    title: p.title,
    fingerprint: p.fingerprint,
    status: 'active',
    lastSync: Date.now(),
  })
  delete s.pending
  await persist()
}
