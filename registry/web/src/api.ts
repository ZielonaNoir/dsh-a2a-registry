import type { applicationStatus, capabilities, jobs, phases, roles } from './labels'

export type Role = keyof typeof roles
export type Capability = keyof typeof capabilities
export type Mode = 'own' | 'source'
export interface Organization {
  id: string
  name: string
  role: Role
}
export interface Member {
  org: string
  uid: string
  name: string
  role: Role
}
export interface Team {
  org: string
  id: string
  name: string
  users: string[]
}
export interface Device {
  id: string
  device: string
  owner: string
  name: string
  online: boolean
  revoked: string | null
  device_revoked: string | null
  allow_requests: boolean
  last_seen: string | null
  card: { answer: boolean; name: string; harness: string; version: string; protocol: number }
}
export interface Stream {
  id: string
  org: string
  owner: string
  instance: string
  title: string
  phase: keyof typeof phases
  cursor: number
  first_seq: number | null
  download_from: number | null
  attachments: boolean
  answer: boolean
  branching: boolean
  actions: boolean
  updated: string
  expires: string
  purge_at: string | null
  purged: string | null
}
export interface Target {
  kind: 'member' | 'team' | 'organization'
  subject: string
}
export interface Right extends Target {
  id: string
  stream: string
  caps: Capability[]
  first_seq: number
  expires: string
  revoked: string | null
}
export interface Branch {
  id: string
  org: string
  stream: string
  mode: Mode
  target: string
  through: number
  first_seq: number
  state: keyof typeof jobs
  frozen: string | null
  updated: string
  error: string | null
}
export interface Application {
  id: string
  org: string
  issuer: string
  owner: string
  target: string
  dsh: string
  hint: string | null
  purpose: string
  action_only: boolean
  status: keyof typeof applicationStatus
  caps: Capability[]
  created: string
  expires: string
}
export interface Registry {
  me: { id: string; name: string; share: boolean }
  orgs: Organization[]
  members: Member[]
  teams: Team[]
  devices: Device[]
  streams: Stream[]
  rights: Right[]
  branches: Branch[]
  applications: Application[]
  audit: {
    n: string
    actor: string | null
    object: string | null
    org: string | null
    action: string
    at: string
  }[]
}
export interface Local {
  bound: boolean
  connected?: boolean
  offline?: boolean
  code?: string
  instance?: string
  streams?: { id: string; status: string; cursor: number; blocked: number; lastSync: number }[]
}
export interface Attachment {
  seq: number
  name: string
  sha: string
  allowed: boolean
}
interface Message {
  seq: number
  at: number
  role: 'user' | 'assistant'
  text: string
}
export interface History {
  cursor: number
  files: Attachment[]
  messages: Message[]
}
export interface BranchHistory {
  newer: boolean
  source: Message[]
  turns: ({ seq: number; at: string } & (
    | { kind: 'user' | 'assistant'; text: string }
    | { kind: 'snapshot'; through: number }
    | { kind: 'failed'; error: string }
  ))[]
}
export interface Preview {
  title: string
  revision: string
  blocked: number
  items: { role: Message['role']; text: string; key: number }[]
}

type Command =
  | { op: 'createOrg'; name: string }
  | { op: 'renameOrg' | 'team'; org: string; name: string }
  | { op: 'join' | 'bind'; code: string }
  | { op: 'invite'; org: string; role: string }
  | { op: 'role'; org: string; uid: string; role: string }
  | { op: 'remove'; org: string; uid: string }
  | { op: 'seat'; org: string; team: string; uid: string; active: boolean }
  | { op: 'deleteTeam'; org: string; team: string }
  | {
      op:
        | 'revokeInstance'
        | 'revokeDevice'
        | 'pause'
        | 'resume'
        | 'withdraw'
        | 'cancel'
        | 'deny'
        | 'advance'
        | 'view'
        | 'openBranch'
      id: string
    }
  | { op: 'requests'; id: string; enabled: boolean }
  | { op: 'attachment'; id: string; seq: number }
  | { op: 'grant'; id: string; target: Target; caps: Capability[]; expires: number; first: number }
  | { op: 'removeGrant'; id: string; grant: string }
  | {
      op: 'request'
      org: string
      target: string
      dsh: string
      stream?: string
      action: boolean
      purpose: string
      caps: Capability[]
      expires: number
    }
  | {
      op: 'approve'
      id: string
      stream: string
      caps: Capability[]
      first: number
      expires: number
    }
  | { op: 'branch'; id: string; mode: Mode; target?: string; question: string }
  | { op: 'ask'; id: string; question: string }
type LocalCommand =
  | { op: 'status' }
  | { op: 'register'; name: string; answer: boolean }
  | { op: 'preview'; session: string }
  | { op: 'retry'; id: string }
  | {
      op: 'publish'
      session: string
      title: string
      revision: string
      followTitle: boolean
      excluded: number[]
      files: { name: string; content: string }[]
      policy: {
        org: string
        targets: Target[]
        caps: Capability[]
        expires: number
        attachments: boolean
        answer: boolean
      }
    }
interface Replies {
  createOrg: { id: string }
  join: { id: string }
  invite: { code: string }
  bind: { id: string }
  view: History
  openBranch: BranchHistory
  attachment: { content: string }
  branch: { id: string }
  ask: { id: string }
  register: { instance: string; code: string }
  preview: Preview
  publish: { id: string }
  status: Local
}
export type Reply<K> = K extends keyof Replies ? Replies[K] : unknown

async function request<T>(
  path: string,
  data?: Command | LocalCommand,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(25000)
  const r = await fetch(import.meta.env.BASE_URL + path, {
    method: data ? 'POST' : 'GET',
    cache: 'no-store',
    headers: data ? { 'Content-Type': 'application/json', 'X-DSH-Registry': '1' } : {},
    body: data ? JSON.stringify(data) : undefined,
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  })
  const value = await r.json().catch(() => null)
  if (!value || !r.ok) throw Error(value?.error || (r.status === 401 ? 'auth' : 'unavailable'))
  return value
}
export const command = <C extends Command>(data: C, signal?: AbortSignal) =>
  request<Reply<C['op']>>('api/command', data, signal)
export const localCommand = <C extends LocalCommand>(data: C, signal?: AbortSignal) =>
  request<Reply<C['op']>>('local/command', data, signal)
export async function snapshot(signal: AbortSignal) {
  const [state, local] = await Promise.all([
    request<Registry>('api/state', undefined, signal),
    localCommand({ op: 'status' }, signal).catch((): Local => ({ bound: false, offline: true })),
  ])
  return { state, local }
}
export function signedOut() {
  for (const storage of [sessionStorage, localStorage]) {
    for (const key of Object.keys(storage)) {
      if (key.startsWith('dsh.') || key === 'yg-harness-owner') storage.removeItem(key)
    }
  }
  localStorage.setItem('yg-logout', Date.now().toString())
  location.replace('/login/')
}
