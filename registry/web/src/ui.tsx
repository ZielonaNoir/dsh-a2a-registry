import { useEffect, useRef, useState, type ReactNode, type ComponentProps } from 'react'
import { Check, Copy, User, Bot, type LucideIcon } from 'lucide-react'
import { labels, when, explain } from './labels'
import { useSession } from './session'

export function Button({
  icon: Icon,
  children,
  ...rest
}: ComponentProps<'button'> & { icon?: LucideIcon }) {
  return (
    <button type="button" {...rest}>
      {Icon && <Icon aria-hidden />}
      {children}
    </button>
  )
}
export function Avatar({ name }: { name: string }) {
  return (
    <span className="avatar" aria-hidden>
      {initial(name)}
    </span>
  )
}
export function initial(name: string) {
  return [...name][0]?.toUpperCase()
}
export function CopyButton({
  value,
  label,
  accent = false,
}: {
  value: string
  label?: string
  accent?: boolean
}) {
  const [copied, setCopied] = useState(false)
  const { notify } = useSession()
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  const title = label ? '复制' + label + '编号' : undefined
  return (
    <Button
      icon={copied ? Check : Copy}
      aria-label={title}
      title={title}
      disabled={copied}
      className={label ? 'icon id-copy' : accent ? 'accent' : 'mini'}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setCopied(true)
        } catch {
          notify('无法访问剪贴板，请手动复制。')
        }
      }}
    >
      {!label && (copied ? '已复制' : '复制')}
    </Button>
  )
}
export function Badge({ children, color = '' }: { children: ReactNode; color?: string }) {
  return (
    <span className={'badge ' + color}>
      <span className="dot" />
      {children}
    </span>
  )
}
export function Status({ value }: { value: keyof typeof labels }) {
  const color = ['active', 'complete', 'approved'].includes(value)
    ? 'good'
    : ['syncing', 'queued', 'paused', 'running', 'pending'].includes(value)
      ? 'warn'
      : value === 'failed'
        ? 'danger'
        : ''
  return <Badge color={color}>{labels[value]}</Badge>
}
export function Meta({ children }: { children: ReactNode }) {
  return <div className="meta">{children}</div>
}
export function Empty({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon
  title: string
  description?: string
  children?: ReactNode
}) {
  return (
    <div className="empty">
      <Icon aria-hidden />
      <h3>{title}</h3>
      {description}
      <div className="actions">{children}</div>
    </div>
  )
}
export function Item({
  title,
  sub,
  children,
  info,
}: {
  title: string
  sub?: string
  info?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="item">
      <div>
        <div className="row wrap">
          <strong>{title}</strong>
          {info}
        </div>
        {sub && <Meta>{sub}</Meta>}
      </div>
      <div className="actions">{children}</div>
    </div>
  )
}
export function Turn({
  text,
  at,
  self,
  author,
  bot = 'DSH',
}: {
  text: string
  at: string | number
  self: boolean
  author: string
  bot?: string
}) {
  return (
    <div className="turn">
      <span className={self ? 'avatar' : 'avatar bot'}>
        {self ? <User aria-hidden /> : <Bot aria-hidden />}
      </span>
      <div>
        <strong>{self ? author : bot}</strong>
        <time>{when(at)}</time>
        <p>{text}</p>
      </div>
    </div>
  )
}
export function PageTitle({ title, description }: { title: string; description: string }) {
  return (
    <>
      <h1>{title}</h1>
      <p className="lead">{description}</p>
    </>
  )
}
export function Tabs({
  first,
  second,
  teams = false,
}: {
  first: string
  second: string
  teams?: boolean
}) {
  const { route, go } = useSession()
  const other = teams ? 'teams' : 'out'
  const selected = route.tab === other
  return (
    <div className="tabs">
      <Button
        aria-pressed={!selected}
        className={!selected ? 'active' : ''}
        onClick={() => go({ page: route.page })}
      >
        {first}
      </Button>
      <Button
        aria-pressed={selected}
        className={selected ? 'active' : ''}
        onClick={() => go({ page: route.page, tab: other })}
      >
        {second}
      </Button>
    </div>
  )
}
export function ActionButton({
  run,
  children,
  disabled,
  ...props
}: Omit<ComponentProps<typeof Button>, 'onClick'> & { run: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false)
  const { notify } = useSession()
  return (
    <Button
      {...props}
      disabled={disabled || busy}
      aria-busy={busy}
      onClick={async () => {
        setBusy(true)
        try {
          await run()
        } catch (error) {
          notify(explain(error))
        } finally {
          setBusy(false)
        }
      }}
    >
      {children}
    </Button>
  )
}

export function Toast() {
  const { toast } = useSession()
  return toast ? (
    <div id="toast" role="status">
      {toast}
    </div>
  ) : null
}
export function Dialog({ children, className = '' }: { children: ReactNode; className?: string }) {
  const { open } = useSession()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    el.querySelector<HTMLElement>('input:not([type=checkbox]),textarea,select')?.focus({
      preventScroll: true,
    })
    return () => el.close()
  }, [])
  return (
    <dialog
      id="modal"
      ref={ref}
      className={className}
      aria-labelledby="modal-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!event.currentTarget.querySelector('form[aria-busy="true"]')) open(null)
      }}
    >
      {children}
      <Toast />
    </dialog>
  )
}
