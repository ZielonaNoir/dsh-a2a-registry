export const $ = (q) => document.querySelector(q)
export const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (y) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[y],
  )
export const icon = (name) => `<i data-lucide="${name}" aria-hidden="true"></i>`
export const btn = (action, label, ic = '', cl = '', id = '', value = '') =>
  `<button type="button" data-action="${action}" class="${cl}" data-id="${esc(id)}" data-value="${esc(value)}">${ic ? icon(ic) : ''}${esc(label)}</button>`
export const badge = (x, color = '') =>
  `<span class="badge ${color}"><span class="dot"></span>${esc(x)}</span>`
export const opt = (id, name, selected = false) =>
  `<option value="${esc(id)}" ${selected ? 'selected' : ''}>${esc(name)}</option>`
export const meta = (s) => `<div class="meta">${esc(s)}</div>`
export const when = (x) =>
  x
    ? new Date(x)
        .toLocaleString('zh-CN', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        })
        .replaceAll('/', '-')
    : '—'
export const day = (x) => when(x).slice(0, 10)
export const empty = (ic, title, body = '', actions = '') =>
  `<div class="empty">${icon(ic)}<h3>${esc(title)}</h3>${esc(body)}<div class="actions">${actions}</div></div>`
export const item = (heading, sub = '', actions = '', info = '') =>
  `<div class="item"><div><div class="row wrap"><strong>${esc(heading)}</strong>${info}</div>${sub ? meta(sub) : ''}</div><div class="actions">${actions}</div></div>`
export const roles = { owner: '所有者', admin: '管理员', member: '成员', guest: '访客' }
export const capabilities = {
  'conversation.read': '读取对话',
  'branch.create': '创建分支',
  'attachment.download': '下载附件',
  'action.request': '申请动作',
}
export const phases = {
  syncing: '首次同步',
  active: '同步中',
  paused: '已暂停',
  expired: '已到期',
  revoked: '已撤回',
}
export const jobs = {
  queued: '等待接收',
  running: '回答中',
  complete: '已回复',
  failed: '未完成',
  cancelled: '已取消',
  frozen: '已冻结',
}
export const applicationStatus = {
  pending: '待审批',
  approved: '已批准',
  denied: '已拒绝',
  cancelled: '已取消',
  revoked: '已撤销',
  expired: '已过期',
  acknowledged: '已确认',
}
export const labels = { ...phases, ...jobs, ...applicationStatus }
export const status = (p) =>
  badge(
    labels[p] || p,
    ['active', 'complete', 'approved'].includes(p)
      ? 'good'
      : ['syncing', 'queued', 'paused', 'running', 'pending'].includes(p)
        ? 'warn'
        : p === 'failed'
          ? 'danger'
          : '',
  )
const errors = {
  change_title: '请先改写披露标题，以免包含排除的消息。',
  auth: '登录已过期，请重新登录摇光。',
  inactive: '账号权限暂不可用，请稍后重试。',
  denied: '当前账号没有这项权限，或授权已失效。',
  invalid: '请检查输入内容和选择范围。',
  unavailable: '暂时无法连接服务，请稍后重试。',
  changed: '会话在预览后发生变化，请重新预览。',
  empty: '没有可以披露的问答，请先发送消息或调整排除项。',
  sensitive: '检测到可能含有密钥、私有路径或环境变量的内容，已拦截。',
  large: '内容超出安全上限，未截断或发送。',
  no_session: '找不到所选的本地 DSH 对话，请从原会话重新打开。',
  partial: 'DSH 正在写入会话，请稍后重试。',
  format: '当前会话格式暂不支持，已停止同步。',
  already: '这台 DSH 已绑定或正在等待确认。',
  expiry: '有效期须晚于当前时间，且不超过原授权期限或一年。',
  invalid_code: '此码已失效、已用过或不属于当前账号。',
  conflict: '记录已变化，请刷新后再试。',
  limited: '操作频率或数量达到上限，请稍后重试。',
  blocked: '本地安全策略已拦截这次请求或回复。',
  context_limit: '上下文超过当前 DSH 安全调用上限，未发送给模型。',
  model_config: '目标 DSH 尚未配置可用模型。',
  busy: '已有请求处理中，请稍后再试。',
  expired: '模型套餐已过期。',
  credential: '目标模型的凭据不可用。',
  offline: '同步代理暂时离线，请稍后重试。',
  offline_policy: '此 DSH 没有开放问答。',
  unbound: '请先绑定本机 DSH。',
  timeout: '模型回复超时，系统不会自动重复计费调用。',
  stopped: '披露已终止。',
  frozen: '这个分支已冻结，无法继续。',
  no_documents: '披露时没有开启附件。',
  no_updates: '当前分支已是最新。',
  paused: '已暂停同步。',
}
export const explain = (e) => errors[e?.message || e] || errors.unavailable
export async function call(data, local = false) {
  const url = local ? './local/command' : data ? './api/command' : './api/state'
  const r = await fetch(url, {
    method: data ? 'POST' : 'GET',
    cache: 'no-store',
    headers: data ? { 'Content-Type': 'application/json', 'X-DSH-Registry': '1' } : {},
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(25000),
  })
  const value = await r.json().catch(() => null)
  if (!value || !r.ok) throw Error(value?.error || (r.status === 401 ? 'auth' : 'unavailable'))
  return value
}
let to
export function toast(text) {
  const el = $('#toast')
  el.textContent = text
  el.hidden = false
  clearTimeout(to)
  to = setTimeout(() => (el.hidden = true), 3500)
}
export function paint() {
  window.lucide?.createIcons()
}
export function turn(m, author, bot = 'DSH') {
  const self = (m.role || m.kind) === 'user'
  return `<div class="turn"><span class="avatar ${self ? '' : 'bot'}">${icon(self ? 'user' : 'bot')}</span><div><strong>${esc(self ? author : bot)}</strong><time>${when(m.at)}</time><p>${esc(m.text)}</p></div></div>`
}
