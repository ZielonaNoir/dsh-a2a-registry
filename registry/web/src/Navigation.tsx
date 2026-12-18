import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  Boxes,
  Building2,
  Check,
  ChevronsUpDown,
  ClipboardList,
  CloudCheck,
  CloudOff,
  GitBranch,
  Inbox,
  Layers,
  Mail,
  Menu,
  MessageSquareText,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { useSession, type Page } from './session'
import { roles } from './labels'
import { Avatar, Badge, Button, Dialog, Meta, initial } from './ui'
import { Logout } from './Settings'
import mark from './mark.svg'

const pages: Record<Page, [string, LucideIcon]> = {
  streams: ['披露对话', MessageSquareText],
  devices: ['我的 DSH', Layers],
  branches: ['A2A 分支', GitBranch],
  applications: ['访问申请', Inbox],
  orgs: ['组织与团队', Users],
  audit: ['审计记录', ClipboardList],
  settings: ['组织设置', Settings],
  account: ['账号设置', UserRound],
}
const pageKeys = Object.keys(pages) as Page[]
export const pageName = (page: Page) => pages[page][0]

function Sidebar() {
  const { route, applications, me, go, local, prefs, toggle } = useSession()
  const pending = applications.filter((a) => a.owner === me.id && a.status === 'pending').length
  return (
    <aside id="sidebar" aria-label="工作区导航">
      {pageKeys
        .filter((k) => k !== 'account')
        .map((key) => {
          const [name, Icon] = pages[key]
          const current = route.page === key
          return (
            <Fragment key={key}>
              {key === 'orgs' && <hr />}
              <Button
                aria-label={name}
                data-id={key}
                aria-current={current ? 'page' : undefined}
                className={current ? 'current' : ''}
                icon={Icon}
                onClick={() => go({ page: key })}
              >
                <span>{name}</span>
                {key === 'applications' && pending > 0 && <Badge color="warn">{pending}</Badge>}
              </Button>
            </Fragment>
          )
        })}
      <div className="spacer" />
      <Button
        icon={local.connected ? CloudCheck : CloudOff}
        title={local.connected ? '本机已连接' : '查看设备连接'}
        aria-label="连接状态"
        onClick={() => go({ page: 'devices' })}
      >
        <span>{local.connected ? '本机已连接' : '本机未连接'}</span>
      </Button>
      <Button
        className="pin"
        icon={prefs.pinned ? PanelLeftClose : PanelLeftOpen}
        aria-label={prefs.pinned ? '取消固定' : '固定导航'}
        onClick={() => toggle('pinned')}
      >
        <span>{prefs.pinned ? '取消固定' : '固定导航'}</span>
      </Button>
    </aside>
  )
}

function AccountMenu() {
  const { me, org, go } = useSession()
  return (
    <>
      <div className="account-tag">
        <Avatar name={me.name} />
        <div>
          <strong>{me.name}</strong>
          <Meta>{org ? roles[org.role] : '摇光账号'}</Meta>
        </div>
      </div>
      <hr />
      <Button icon={UserRound} onClick={() => go({ page: 'account' })}>
        账号设置
      </Button>
      <Button icon={ShieldCheck} onClick={() => go({ page: 'account', tab: 'security' })}>
        账号安全
      </Button>
      <Button icon={Boxes} onClick={() => go({ page: 'account', tab: 'organizations' })}>
        我的组织
      </Button>
      <hr />
      <Logout />
    </>
  )
}

function OrganizationMenu() {
  const { state, orgId, open, choose, go } = useSession()
  const [query, setQuery] = useState('')
  const matches = state.orgs.filter((o) =>
    o.name.toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <>
      <label className="search">
        <Search />
        <input
          autoFocus
          id="org-query"
          placeholder="搜索组织…"
          aria-label="搜索组织"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && matches.length)
              choose(matches[0].id)
          }}
        />
      </label>
      <div id="org-results">
        {matches.map((o) => (
          <Button
            key={o.id}
            className={o.id === orgId ? 'org-choice selected' : 'org-choice'}
            icon={o.id === orgId ? Check : undefined}
            onClick={() => choose(o.id)}
          >
            {o.name}
          </Button>
        ))}
        {!matches.length && <Meta>未找到相关组织</Meta>}
      </div>
      <hr />
      <Button icon={Boxes} onClick={() => go({ page: 'account', tab: 'organizations' })}>
        我的组织
      </Button>
      <Button icon={Mail} onClick={() => open({ type: 'join' })}>
        使用邀请码
      </Button>
      <Button icon={Plus} onClick={() => open({ type: 'createOrg' })}>
        创建组织
      </Button>
    </>
  )
}
type MenuName = 'organizations' | 'profile'
export function Frame({ children }: { children: ReactNode }) {
  const { org, me, open, route, panel } = useSession()
  const [popup, setPopup] = useState<MenuName | null>(null)
  const [drawer, setDrawer] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const avatar = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const settings = route.page === 'account' || (route.page === 'settings' && org)
  useEffect(() => {
    setDrawer(false)
    setPopup(null)
  }, [route, panel])
  useEffect(() => {
    document.body.classList.toggle('menu', drawer)
    return () => {
      document.body.classList.remove('menu')
    }
  }, [drawer])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (!(e.target instanceof Element)) return
        if (!e.target.closest('#popover,#org-select,#avatar')) setPopup(null)
        if (!e.target.closest('#sidebar,#menu')) setDrawer(false)
      },
      { signal },
    )
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') {
          if (popup) (popup === 'organizations' ? anchor : avatar).current?.focus()
          setPopup(null)
          setDrawer(false)
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault()
          if (!panel) open({ type: 'search' })
        }
        if (!pop.current || !['ArrowDown', 'ArrowUp'].includes(e.key)) return
        const buttons = Array.from(pop.current.querySelectorAll('button'))
        if (!buttons.length) return
        const idx = buttons.findIndex((el) => el === document.activeElement)
        e.preventDefault()
        const next = e.key === 'ArrowDown' ? idx + 1 : idx < 0 ? -1 : idx - 1
        buttons[(next + buttons.length) % buttons.length].focus()
      },
      { signal },
    )
    return () => controller.abort()
  }, [open, popup, panel])
  const position =
    popup === 'organizations'
      ? ({
          '--pos':
            Math.min(anchor.current?.getBoundingClientRect().left ?? 8, innerWidth - 316) + 'px',
        } as CSSProperties)
      : undefined
  const toggle = (next: MenuName) => setPopup(next === popup ? null : next)
  return (
    <>
      <header>
        <Button
          id="menu"
          aria-label="切换菜单"
          aria-expanded={drawer}
          icon={Menu}
          onClick={() => setDrawer(!drawer)}
        />
        <a className="brand" href="./" aria-label="摇光 DSH 注册站">
          <img src={mark} width="25" height="25" alt="" />
          <strong>摇光</strong>
          <span>/</span>
          <b>DSH 注册站</b>
        </a>
        <div className="divider" />
        <Button
          ref={anchor}
          id="org-select"
          icon={Boxes}
          aria-expanded={popup === 'organizations'}
          onClick={() => toggle('organizations')}
        >
          <span>{org?.name || '选择组织'}</span>
          {org && <small>{roles[org.role]}</small>}
          <ChevronsUpDown />
        </Button>
        <div className="spacer" />
        <a href="/" target="_top" className="return">
          返回工作台
        </a>
        <Button
          id="find"
          icon={Search}
          aria-label="搜索命令"
          onClick={() => open({ type: 'search' })}
        >
          <span>搜索…</span>
          <kbd>Ctrl K</kbd>
        </Button>
        <Button
          ref={avatar}
          id="avatar"
          className="avatar"
          aria-expanded={popup === 'profile'}
          aria-label="账号菜单"
          title={me.name}
          onClick={() => toggle('profile')}
        >
          {initial(me.name)}
        </Button>
        {popup && (
          <div ref={pop} id="popover" data-menu={popup} style={position}>
            {popup === 'organizations' ? <OrganizationMenu /> : <AccountMenu />}
          </div>
        )}
      </header>
      <div id="layout" className={settings ? 'has-sub' : ''}>
        <Sidebar />
        <main key={org?.id + '-' + route.page + '-' + route.tab}>{children}</main>
      </div>
    </>
  )
}
type Result = { key: string; name: string; icon: LucideIcon; run: () => void }
export function Commands() {
  const { state, me, streams, open, go, choose } = useSession()
  const [q, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const current = useRef<HTMLButtonElement>(null)
  const items: Result[] = [
    ...pageKeys.map((page) => ({
      key: page,
      name: pages[page][0],
      icon: pages[page][1],
      run: () => go({ page }),
    })),
    { key: 'bind', name: '绑定 DSH', icon: Monitor, run: () => open({ type: 'bind' }) },
    { key: 'create', name: '创建组织', icon: Plus, run: () => open({ type: 'createOrg' }) },
    { key: 'join', name: '使用邀请码', icon: Mail, run: () => open({ type: 'join' }) },
    ...state.orgs.map((o) => ({
      key: o.id,
      name: o.name,
      icon: Building2,
      run: () => choose(o.id),
    })),
    ...streams.map((s) => ({
      key: s.id,
      name: s.title,
      icon: MessageSquareText,
      run: () => go({ page: 'streams', id: s.id, tab: me.id === s.owner ? 'out' : 'in' }),
    })),
  ]
  const shown = items.filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()))
  const selected = Math.max(0, Math.min(index, shown.length - 1))
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest' })
  }, [selected, q])
  function keyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (!shown.length || e.nativeEvent.isComposing) return
    if (e.key === 'Enter') {
      e.preventDefault()
      shown[selected].run()
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setIndex((selected + shown.length + (e.key === 'ArrowDown' ? 1 : -1)) % shown.length)
    }
  }
  return (
    <Dialog className="commands">
      <h2 id="modal-title" hidden>
        快捷搜索
      </h2>
      <label className="search">
        <Search />
        <input
          id="query"
          aria-label="搜索页面、组织或已披露的对话"
          placeholder="搜索页面、组织或已披露的对话…"
          type="search"
          value={q}
          onChange={(e) => {
            setQuery(e.currentTarget.value)
            setIndex(0)
          }}
          onKeyDown={keyDown}
        />
      </label>
      <div id="results">
        {shown.length ? <h4>快速前往</h4> : <Meta>没有匹配的结果</Meta>}
        {shown.map((item, i) => (
          <Button
            key={item.key}
            ref={i === selected ? current : undefined}
            icon={item.icon}
            onClick={item.run}
            className={i === selected ? 'selected' : ''}
          >
            {item.name}
          </Button>
        ))}
      </div>
    </Dialog>
  )
}
