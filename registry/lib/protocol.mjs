import {
  createHash,
  randomBytes,
  createCipheriv,
  createDecipheriv,
  timingSafeEqual,
} from 'node:crypto'
import { z } from 'zod'

export class Fault extends Error {
  constructor(code = 'denied', status = 403) {
    super(code)
    this.status = status
  }
}
export function check(test, code, status) {
  if (!test) throw new Fault(code, status)
  return test
}
export function parse(schema, value) {
  const result = schema.safeParse(value)
  check(result.success, 'invalid', 400)
  return result.data
}
export const uuid = z.uuid()
export const hash = z.string().regex(/^[a-f0-9]{64}$/)
export const label = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((s) => s.isWellFormed() && !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(s))
export const code = z.string().regex(/^[A-F0-9]{16}$/)
export const nonce = z.string().regex(/^[a-zA-Z0-9_-]{43}$/)
export const native = z.string().regex(/^session-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
export const text = z
  .string()
  .trim()
  .min(1)
  .max(180000)
  .refine((s) => s.isWellFormed() && !s.includes('\0'))
export const question = text.max(8000)
export const read = 'conversation.read',
  branch = 'branch.create',
  download = 'attachment.download',
  action = 'action.request'
export const caps = z
  .array(z.enum([read, branch, download, action]))
  .min(1)
  .max(4)
  .refine((a) => a.includes(read) && new Set(a).size === a.length)
export const subject = z.strictObject({
  kind: z.enum(['member', 'team', 'organization']),
  subject: uuid,
})
export const time = z.number().int().positive().max(8640000000000000)
export const policy = z
  .strictObject({
    org: uuid,
    expires: time,
    targets: z.array(subject).min(1).max(50),
    caps,
    answer: z.boolean(),
    attachments: z.boolean(),
  })
  .refine((x) => !x.caps.includes(download) || x.attachments)
export const agentCard = z.strictObject({
  name: label,
  protocol: z.literal(1),
  harness: z.literal('DeepSeek Harness'),
  version: z
    .string()
    .regex(/^[\d.]+(?:-[\w.]+)?$/)
    .max(48),
  answer: z.boolean(),
})
export const proofSchema = z.strictObject({
  type: z.literal('prove'),
  v: z.literal(1),
  device: uuid,
  instance: uuid,
  card: agentCard,
  pub: z.string().regex(/^[a-zA-Z0-9_-]{59}$/),
  expected: uuid.nullable(),
  pair: hash.nullable(),
  signature: z.string().regex(/^[a-zA-Z0-9_-]{86}$/),
})
export const proofBytes = (challenge, f) =>
  Buffer.from(
    JSON.stringify([
      'dsh-registry/1',
      challenge,
      f.device,
      f.instance,
      f.pub,
      f.expected,
      f.pair,
      f.card.name,
      f.card.protocol,
      f.card.harness,
      f.card.version,
      f.card.answer,
    ]),
  )
export const filename = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[\p{L}\p{N} _().-]+\.(?:txt|md|csv|json)$/iu)
export const document = z.strictObject({
  name: filename,
  content: z
    .string()
    .min(1)
    .max(96 * 1024)
    .refine((s) => s.isWellFormed() && !s.includes('\0') && Buffer.byteLength(s) <= 96 * 1024),
})
const turn = { ref: uuid, role: z.enum(['user', 'assistant']), text, at: time }
export const entry = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('message'), ...turn }),
  z.strictObject({ kind: z.literal('edit'), ...turn }),
  z.strictObject({ kind: z.literal('delete'), ref: uuid, at: time }),
  z.strictObject({ kind: z.literal('title'), title: label, at: time }),
  z.strictObject({
    kind: z.literal('attachment'),
    name: filename,
    at: time,
    sha: hash,
    content: document.shape.content,
  }),
])
export const envelope = z.strictObject({
  id: uuid,
  seq: z.number().int().positive(),
  data: entry,
  digest: hash,
})
export const rpc = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('heartbeat') }),
  z.strictObject({ type: z.literal('begin'), id: uuid, reference: uuid, policy }),
  z.strictObject({ type: z.literal('probe'), id: uuid }),
  z.strictObject({ type: z.literal('resume'), id: uuid }),
  z.strictObject({
    type: z.literal('batch'),
    id: uuid,
    ticket: nonce,
    events: z.array(envelope).min(1).max(64),
  }),
  z.strictObject({
    type: z.literal('commit'),
    id: uuid,
    ticket: nonce,
    cursor: z.number().int().positive(),
    head: hash,
  }),
  z.strictObject({ type: z.literal('receive') }),
  z
    .strictObject({
      type: z.literal('result'),
      id: uuid,
      answer: text.optional(),
      error: z
        .enum([
          'busy',
          'unavailable',
          'timeout',
          'expired',
          'credential',
          'model_config',
          'blocked',
          'context_limit',
        ])
        .optional(),
    })
    .refine((x) => !!x.answer !== !!x.error),
])
export const frame = z.strictObject({
  v: z.literal(1),
  token: nonce,
  seq: z.number().int().positive(),
  body: rpc,
})
export const jobSchema = z.strictObject({
  id: uuid,
  stream: uuid,
  branch: uuid,
  mode: z.enum(['source', 'own']),
  owner: uuid,
  context: z.array(z.strictObject({ role: z.enum(['user', 'assistant']), text })).max(32768),
  question,
  through: z.number().int().positive(),
})
export const randomCode = () => randomBytes(8).toString('hex').toUpperCase()
export const token = () => randomBytes(32).toString('base64url')
export const sha = (data) => createHash('sha256').update(data).digest('hex')
export const eq = (a, b) =>
  !!a && !!b && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
export const digest = (id, seq, data) => sha(JSON.stringify([id, seq, parse(entry, data)]))
export const link = (previous, digest) => sha(previous + '|' + digest)
export function expiry(value, max = Date.now() + 366 * 86400000) {
  check(value > Date.now() && value <= Number(max), 'expiry', 400)
  return new Date(value)
}
export function crypt(secret) {
  check(secret.length === 32, 'key', 500)
  return {
    seal(aad, value) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', secret, iv)
      cipher.setAAD(Buffer.from(aad))
      const encrypted = Buffer.concat([
        cipher.update(JSON.stringify(value), 'utf8'),
        cipher.final(),
      ])
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
    },
    open(aad, data) {
      const cipher = createDecipheriv('aes-256-gcm', secret, data.subarray(0, 12))
      cipher.setAAD(Buffer.from(aad))
      cipher.setAuthTag(data.subarray(12, 28))
      return JSON.parse(
        Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8'),
      )
    },
  }
}
// Refuse the whole item, even when a credential appears inside a Markdown code block.
// Guarding is intentionally conservative. Tool streams and local file blocks never enter this path.
export function sensitive(value) {
  const s = value.normalize('NFKC').replace(/[\u200b-\u200f\ufeff]/gu, '')
  return (
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:\b(?:sk|rk|pk)-(?:proj-)?[a-z0-9_-]{12,}|\b(?:gh[pousr]_|github_pat_|xox[bpars]-|AKIA|ASIA|AIza)[\w-]{10,}|\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{6,})/i.test(
      s,
    ) ||
    /(?:bearer|basic)\s+[a-z0-9+/_.=-]{6,}|(?:pass(?:word|wd)?|pwd|credential|authorization|cookie|api[_ -]?key|access[_ -]?key|token|secret|密码|密钥|口令|令牌)["']?\s*(?:[:=]|是|为)\s*["']?[^\s,}]{1,}|(?:^|\s)(?:export\s+)?[A-Z][A-Z0-9_]{2,}=[^\s]+/im.test(
      s,
    ) ||
    /(?:^|\s)[a-z][a-z+.-]*:\/\/[^/\s]+:[^/\s]+@|(?:[a-z]:[\\/](?:users|documents)|\/(?:home|root|users|etc|mnt|var|opt|private|workspace|data)\/|~[\\/]|\.ssh[\\/]|\.env\b|id_(rsa|ed25519)\b)|<\s*(?:system[-_ ]?(?:reminder|prompt)?|tool[-_ ]?(?:result|call)|environment_context)\b/i.test(
      s,
    ) ||
    /\b[a-f0-9]{40,}\b|\b[a-zA-Z0-9_+/=-]{56,}/.test(s)
  )
}
export function safe(value) {
  check(!sensitive(value), 'sensitive', 422)
  return value
}
export function project(events) {
  const visible = new Map(),
    files = []
  let title
  for (const { seq, data: d } of events) {
    if (d.kind === 'title') title = d.title
    if (d.kind === 'message' || d.kind === 'edit')
      visible.set(d.ref, { seq, role: d.role, text: d.text, at: d.at })
    if (d.kind === 'delete') visible.delete(d.ref)
    if (d.kind === 'attachment') files.push({ seq, name: d.name, sha: d.sha })
  }
  return { title, messages: [...visible.values()], files }
}
