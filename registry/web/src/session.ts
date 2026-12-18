import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react'
import { snapshot, type Registry, type Local, type Mode } from './api'
import { explain } from './labels'

export type Page =
  'streams' | 'devices' | 'branches' | 'applications' | 'orgs' | 'audit' | 'settings' | 'account'
export interface Route {
  page: Page
  tab?: 'in' | 'out' | 'teams' | 'access' | 'security' | 'organizations' | 'general'
  id?: string
}
export type Panel =
  | {
      type:
        | 'search'
        | 'switch'
        | 'createOrg'
        | 'join'
        | 'invite'
        | 'team'
        | 'password'
        | 'bind'
        | 'register'
        | 'external'
        | 'publish'
    }
  | { type: 'invited'; code: string }
  | { type: 'bindCode'; code: string; id: string }
  | { type: 'request'; id?: string }
  | {
      type:
        | 'role'
        | 'remove'
        | 'seats'
        | 'deleteTeam'
        | 'card'
        | 'revokeInstance'
        | 'revokeDevice'
        | 'manage'
        | 'grant'
        | 'pause'
        | 'withdraw'
        | 'action'
        | 'ask'
        | 'advance'
        | 'application'
      id: string
    }
  | { type: 'removeGrant'; id: string; grant: string }
  | { type: 'branch'; id: string; mode: Mode }
export type Preference = 'compact' | 'pinned'
export function preference(user: string, name: Preference | 'org', value?: string) {
  const key = 'yg.registry.' + user + '.' + name
  try {
    if (value !== undefined) localStorage.setItem(key, value)
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function directory(state: Registry, selected: string | null) {
  const { me } = state
  const org = state.orgs.find((o) => o.id === selected) ?? state.orgs[0]
  const orgId = org?.id ?? ''
  const members = state.members.filter((m) => m.org === orgId)
  const teams = state.teams.filter((t) => t.org === orgId)
  const names = new Map(members.map((m) => [m.uid, m.name]))
  const user = (id: string) => (id === me.id ? me.name : (names.get(id) ?? '已离开成员'))
  const owned = state.devices.filter((d) => d.owner === me.id && !d.revoked && !d.device_revoked)
  const devices = state.devices.filter((d) => d.owner === me.id || names.has(d.owner))
  const streams = state.streams.filter((s) => s.org === orgId)
  const applications = state.applications.filter((a) => a.org === orgId)
  const canManage = org?.role === 'owner' || org?.role === 'admin'
  return { org, orgId, me, members, teams, user, owned, devices, streams, applications, canManage }
}
interface Session extends ReturnType<typeof directory> {
  state: Registry
  local: Local
  route: Route
  panel: Panel | null
  incoming: string | null
  prefs: Record<Preference, boolean>
  toggle: (pref: Preference) => void
  open: (panel: Panel | null) => void
  go: (route: Route) => void
  choose: (id: string, route?: Route) => void
  notify: (message: string) => void
  toast: string
  refresh: () => Promise<void>
  done: (message: string, route?: Route) => Promise<void>
  finishDisclosure: (id: string) => void
  afterBind: (instance?: string) => void
}
export const SessionContext = createContext<Session | null>(null)
export function useSession() {
  const value = useContext(SessionContext)
  if (!value) throw Error('Missing registry session')
  return value
}

// Serialize refreshes. Never let an earlier response restore a revoked session.
export function useRegistry() {
  const [data, setData] = useState<Awaited<ReturnType<typeof snapshot>>>()
  const [error, setError] = useState('')
  const update = useRef<() => Promise<void>>(async () => {})
  const refresh = useCallback(() => update.current(), [])
  useEffect(() => {
    const lifetime = new AbortController()
    let owner: string | undefined
    let feed: EventSource | undefined
    let pending: Promise<void> | undefined
    let repeat = false
    function stop() {
      lifetime.abort()
      feed?.close()
    }
    function reset(e: unknown) {
      stop()
      setData(undefined)
      setError(explain(e))
    }
    async function load() {
      do {
        repeat = false
        try {
          const next = await snapshot(lifetime.signal)
          if (lifetime.signal.aborted) return
          if (owner && owner !== next.state.me.id) {
            reset('auth')
            location.reload()
            return
          }
          owner = next.state.me.id
          setData(next)
          if (!feed) {
            feed = new EventSource(import.meta.env.BASE_URL + 'api/watch')
            feed.onmessage = refresh
            feed.onerror = refresh
            feed.addEventListener('revoked', () => reset('auth'))
          }
        } catch (e) {
          if (!lifetime.signal.aborted) reset(e)
        }
      } while (repeat && !lifetime.signal.aborted)
    }
    update.current = () => {
      if (lifetime.signal.aborted) return Promise.resolve()
      if (pending) repeat = true
      else
        pending = load().finally(() => {
          pending = undefined
        })
      return pending
    }
    void refresh()
    const { signal } = lifetime
    document.addEventListener(
      'visibilitychange',
      () => {
        if (!document.hidden) void refresh()
      },
      { signal },
    )
    window.addEventListener(
      'storage',
      (e) => {
        if (e.key === 'yg-logout') {
          reset('auth')
          location.replace('/login/')
        }
      },
      { signal },
    )
    window.addEventListener('pagehide', stop, { signal })
    // A restored page must create a new authenticated subscription.
    const show = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload()
    }
    window.addEventListener('pageshow', show)
    return () => {
      stop()
      window.removeEventListener('pageshow', show)
    }
  }, [refresh])
  return { data, error, refresh }
}
