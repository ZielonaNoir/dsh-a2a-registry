import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Building2,
  ChevronsUpDown,
  Mail,
  MessageSquareText,
  Plus,
  RefreshCw,
  ShieldAlert,
  Upload,
} from 'lucide-react'
import { type Local, type Registry } from './api'
import {
  SessionContext,
  directory,
  preference,
  useRegistry,
  useSession,
  type Panel,
  type Preference,
  type Route,
} from './session'
import { ActionButton, Button, Empty, Toast } from './ui'
import { Frame, pageName } from './Navigation'
import { Directory } from './Directory'
import { Settings } from './Settings'
import { Devices, Audit, Applications } from './Activity'
import { Conversations } from './Conversations'
import { Panels } from './dialogs/Panels'
import '../style.css'
import '../console.css'

const id = new URLSearchParams(location.hash.slice(1)).get('disclose')
const requested = id && /^session-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ? id : null
if (location.hash) history.replaceState(null, '', location.pathname)

function PageAction() {
  const { route, org, go, open, refresh } = useSession()
  switch (route.page) {
    case 'orgs':
    case 'settings':
      return (
        <Button icon={ChevronsUpDown} onClick={() => open({ type: 'switch' })}>
          切换组织
        </Button>
      )
    case 'applications':
      return (
        org && (
          <Button icon={Plus} className="primary" onClick={() => open({ type: 'request' })}>
            发起申请
          </Button>
        )
      )
    case 'audit':
      return (
        <ActionButton icon={RefreshCw} run={refresh}>
          刷新
        </ActionButton>
      )
    case 'branches':
      return (
        <Button
          icon={MessageSquareText}
          className="primary"
          onClick={() => go({ page: 'streams' })}
        >
          选择披露对话
        </Button>
      )
    default:
      return (
        <Button icon={Plus} className="primary" onClick={() => open({ type: 'bind' })}>
          绑定 DSH
        </Button>
      )
  }
}
function Content() {
  const { org, route, open, incoming } = useSession()
  const page = route.page
  if (page === 'account' || (page === 'settings' && org)) return <Settings />
  if (page === 'orgs' && org) return <Directory />
  return (
    <>
      <div className="heading">
        <h1>{pageName(page)}</h1>
        <div className="actions">
          <PageAction />
        </div>
      </div>
      {incoming && (
        <div className="notice between wrap">
          已选择本地会话。完成绑定并加入组织后可预览披露。
          <Button icon={Upload} className="accent" onClick={() => open({ type: 'publish' })}>
            继续披露
          </Button>
        </div>
      )}
      {page === 'devices' ? (
        <Devices />
      ) : page === 'audit' ? (
        <Audit />
      ) : !org ? (
        <Empty
          title="先创建或加入组织"
          icon={Building2}
          description="组织用于选择披露对象。加入组织不会自动获得对话访问权。"
        >
          <Button icon={Plus} className="primary" onClick={() => open({ type: 'createOrg' })}>
            创建组织
          </Button>
          <Button icon={Mail} onClick={() => open({ type: 'join' })}>
            使用邀请码
          </Button>
        </Empty>
      ) : page === 'applications' ? (
        <Applications />
      ) : (
        <Conversations key={route.id} />
      )}
    </>
  )
}

function Workspace({
  state,
  local,
  refresh,
}: {
  state: Registry
  local: Local
  refresh: () => Promise<void>
}) {
  const uid = state.me.id
  const [selected, setSelected] = useState(() => directory(state, preference(uid, 'org')).orgId)
  const scope = directory(state, selected)
  const lostScope = !!selected && selected !== scope.orgId
  const [route, setRoute] = useState<Route>({ page: 'streams' })
  const [panel, open] = useState<Panel | null>(requested ? { type: 'publish' } : null)
  const [incoming, setIncoming] = useState(requested)
  const [waiting, setWaiting] = useState<string>()
  const [toast, setToast] = useState('')
  const [prefs, setPrefs] = useState(() => ({
    pinned: preference(uid, 'pinned') === 'yes',
    compact: preference(uid, 'compact') === 'yes',
  }))
  useEffect(() => {
    if (scope.orgId) preference(uid, 'org', scope.orgId)
    if (selected !== scope.orgId) setSelected(scope.orgId)
    // A membership can disappear during an open form. Never retarget it to another tenant.
    if (lostScope) {
      open(null)
      setRoute({ page: 'streams' })
      setToast('当前组织已不可用，请重新选择组织。')
    }
  }, [uid, scope.orgId, selected, lostScope])
  useEffect(() => {
    document.body.classList.toggle('pinned', prefs.pinned)
    document.body.classList.toggle('compact', prefs.compact)
    return () => document.body.classList.remove('pinned', 'compact')
  }, [prefs])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 3500)
    return () => clearTimeout(timer)
  }, [toast])
  function toggle(key: Preference) {
    const next = !prefs[key]
    preference(uid, key, next ? 'yes' : 'no')
    setPrefs({ ...prefs, [key]: next })
  }
  function go(next: Route) {
    setWaiting(undefined)
    setToast('')
    setRoute(next)
    open(null)
  }
  function choose(org: string, next?: Route) {
    setSelected(org)
    go(incoming ? { page: 'streams' } : (next ?? { page: route.page }))
    if (incoming) open({ type: 'publish' })
  }
  async function done(message: string, next?: Route) {
    open(null)
    await refresh()
    if (next) go(next)
    setToast(message)
  }
  function afterBind(instance?: string) {
    go({ page: 'devices' })
    setToast('绑定成功，正在连接 DSH。')
    setWaiting(instance)
    void refresh()
  }
  useEffect(() => {
    if (!waiting) return
    if (panel) {
      setWaiting(undefined)
      return
    }
    if (local.bound && local.instance === waiting) {
      setWaiting(undefined)
      if (incoming) open({ type: 'publish' })
      return
    }
    const timer = setInterval(refresh, 1000)
    const limit = setTimeout(() => {
      setWaiting(undefined)
      setToast('正在等待本机 DSH 连接，连接后可以继续披露。')
    }, 12000)
    return () => {
      clearInterval(timer)
      clearTimeout(limit)
    }
  }, [incoming, waiting, local.bound, local.instance, panel, refresh])
  function finishDisclosure(id: string) {
    setIncoming(null)
    void done('已在本机登记，正在同步。', { page: 'streams', tab: 'out', id })
  }
  const session = {
    ...scope,
    state,
    local,
    route,
    panel,
    incoming,
    prefs,
    toggle,
    open,
    go,
    choose,
    notify: setToast,
    toast,
    refresh,
    done,
    afterBind,
    finishDisclosure,
  }
  return (
    <SessionContext.Provider value={session}>
      <Frame>
        <Content />
      </Frame>
      {panel && !lostScope && <Panels key={panel.type + scope.orgId} panel={panel} />}
      {!panel && <Toast />}
    </SessionContext.Provider>
  )
}
function App() {
  const { data, error, refresh } = useRegistry()
  if (error)
    return (
      <Empty icon={ShieldAlert} title="无法连接注册站" description={error}>
        <Button icon={RefreshCw} onClick={() => location.reload()}>
          重新连接
        </Button>
      </Empty>
    )
  if (!data)
    return (
      <div className="empty" role="status">
        正在验证摇光账号…
      </div>
    )
  return <Workspace key={data.state.me.id} {...data} refresh={refresh} />
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
