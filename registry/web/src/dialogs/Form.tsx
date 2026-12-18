import {
  useEffect,
  useState,
  useRef,
  type ReactNode,
  type ComponentProps,
  type FormEvent,
} from 'react'
import { X } from 'lucide-react'
import type { Capability } from '../api'
import { capabilities, explain } from '../labels'
import { useSession } from '../session'
import { Button, CopyButton, Dialog, Meta } from '../ui'

type FormProps = {
  title: string
  children: ReactNode
  label?: string
  submit?: (data: FormData) => Promise<unknown>
  wide?: boolean
  danger?: boolean
  extra?: ReactNode
}
export function Form({ title, children, label, submit, wide, danger, extra }: FormProps) {
  const { open } = useSession()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const alert = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: 'nearest' })
  }, [error])
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!submit || busy) return
    setBusy(true)
    setError('')
    try {
      await submit(new FormData(e.currentTarget))
    } catch (err) {
      setError(explain(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog className={wide ? 'wide' : ''}>
      <form onSubmit={onSubmit} aria-busy={busy} inert={busy}>
        <div className="top">
          <h2 id="modal-title">{title}</h2>
          <div className="spacer" />
          <Button
            icon={X}
            className="icon"
            aria-label="关闭"
            disabled={busy}
            onClick={() => open(null)}
          />
        </div>
        <section>
          {children}
          {error && (
            <div ref={alert} className="error" role="alert">
              {error}
            </div>
          )}
        </section>
        {(label || extra) && (
          <footer>
            {extra}
            <Button disabled={busy} onClick={() => open(null)}>
              取消
            </Button>
            {label && (
              <button
                type="submit"
                className={danger ? 'primary danger' : 'primary'}
                disabled={busy}
              >
                {label}
              </button>
            )}
          </footer>
        )}
      </form>
    </Dialog>
  )
}
export function Note({ children }: { children: ReactNode }) {
  return <div className="notice">{children}</div>
}
export function Confirm({
  title = '确认撤销',
  children,
  label = '确认撤销',
  run,
}: {
  title?: string
  children: ReactNode
  label?: string
  run: () => Promise<unknown>
}) {
  return (
    <Form title={title} label={label} submit={run} danger>
      <Note>{children}</Note>
    </Form>
  )
}
export function TextField({ caption, ...props }: ComponentProps<'input'> & { caption: string }) {
  return (
    <label className="field">
      {caption}
      <input required autoComplete="off" maxLength={64} {...props} />
    </label>
  )
}
export function Choice({
  caption,
  children,
  ...props
}: ComponentProps<'select'> & { caption: string }) {
  return (
    <label className="field">
      {caption}
      <select required {...props}>
        {children}
      </select>
    </label>
  )
}
export function CheckBox({ children, ...props }: ComponentProps<'input'>) {
  return (
    <label className="check">
      <input type="checkbox" value="yes" {...props} />
      <span>{children}</span>
    </label>
  )
}
export function Code({ value }: { value: string }) {
  return (
    <>
      <code className="pair-code">{value}</code>
      <CopyButton value={value} accent />
    </>
  )
}
function localTime(at: number) {
  const d = new Date(at)
  return new Date(at - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
export function Expires({ max }: { max?: string }) {
  const [now] = useState(Date.now)
  const end = max ? Date.parse(max) : now + 365 * 86400000
  return (
    <TextField
      caption="有效期至（本地时间）"
      type="datetime-local"
      name="expires"
      min={localTime(now)}
      max={localTime(end)}
      defaultValue={localTime(Math.min(now + 30 * 86400000, end))}
    />
  )
}
const baseCaps: Capability[] = ['conversation.read', 'branch.create']
export function Capabilities({
  requested,
  attachments = true,
}: {
  requested?: Capability[]
  attachments?: boolean
}) {
  const keys = requested ?? (Object.keys(capabilities) as Capability[])
  return (
    <div>
      <strong>允许的能力</strong>
      <div className="checks">
        {keys
          .filter((k) => attachments || k !== 'attachment.download')
          .map((key) => (
            <CheckBox
              key={key}
              name="caps"
              value={key}
              defaultChecked={(requested ?? baseCaps).includes(key)}
              disabled={key === 'conversation.read'}
            >
              {capabilities[key]}
            </CheckBox>
          ))}
      </div>
    </div>
  )
}
export function StartAt({ cursor }: { cursor?: number }) {
  return (
    <>
      <TextField
        caption="起始事件序号（含）"
        type="number"
        name="first"
        min={1}
        max={cursor === undefined ? undefined : cursor + 1}
        defaultValue={1}
      />
      {cursor !== undefined && (
        <Meta>从 1 开始包含全部可见历史。填入 {cursor + 1} 可仅授权今后新增的事件。</Meta>
      )}
    </>
  )
}
export const value = (f: FormData, k: string) => String(f.get(k) ?? '')
export const code = (f: FormData) => value(f, 'code').replace(/[\s-]/g, '').toUpperCase()
export const until = (f: FormData) => new Date(value(f, 'expires')).getTime()
export const caps = (f: FormData): Capability[] => [
  'conversation.read',
  ...(f.getAll('caps') as Capability[]),
]
