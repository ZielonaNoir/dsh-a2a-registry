import { navigation } from './console.js'
import {
  $,
  esc,
  icon,
  btn,
  badge,
  opt,
  meta,
  when,
  day,
  empty,
  item,
  roles,
  capabilities,
  phases,
  labels,
  status,
  explain,
  call,
  toast,
  paint,
  turn,
} from './ui.js'
import { dialogs } from './dialogs.js'
const pages = {
  streams: ['披露对话', 'message-square-text'],
  devices: ['我的 DSH', 'layers'],
  branches: ['A2A 分支', 'git-branch'],
  applications: ['访问申请', 'inbox'],
  orgs: ['组织与团队', 'users'],
  audit: ['审计记录', 'clipboard-list'],
  settings: ['组织设置', 'settings'],
  account: ['账号设置', 'user-round'],
}
const operations = {
  'org.renamed': '修改组织名',
  'org.created': '创建组织',
  'org.joined': '加入组织',
  'invite.created': '生成邀请码',
  'member.role': '变更角色',
  'member.remove': '移除成员',
  'team.created': '创建团队',
  'team.deleted': '删除团队',
  'team.added': '加入团队',
  'team.removed': '移出团队',
  'request.revoked': '申请已撤销',
  'instance.bound': '绑定 DSH',
  'instance.revokeInstance': '撤销实例',
  'instance.revokeDevice': '撤销设备',
  'instance.requests': '修改申请设置',
  'grant.created': '新增授权',
  'grant.revoked': '撤销授权',
  'grant.expired': '授权到期',
  'sync.started': '开始同步',
  'disclosure.published': '完成回填',
  'disclosure.read': '读取对话',
  'disclosure.pause': '暂停披露',
  'disclosure.resume': '恢复披露',
  'disclosure.withdraw': '撤回披露',
  'disclosure.expired': '披露失效',
  'disclosure.purged': '删除正文',
  'attachment.download': '下载附件',
  'action.requested': '申请动作',
  'request.sent': '提出申请',
  'request.expired': '申请过期',
  'request.approved': '批准申请',
  'request.acknowledged': '确认动作申请',
  'request.denied': '拒绝申请',
  'request.cancelled': '取消申请',
  'branch.own': '交给自己的 DSH',
  'branch.source': '询问来源 DSH',
  'branch.advanced': '更新快照',
  'branch.read': '读取分支',
  'branch.queued': '分支排队',
  'branch.dispatched': '分派分支',
  'branch.replied': '分支已回复',
  'branch.failed': '分支未完成',
}
const ui = {
  page: 'streams',
  tab: 'in',
  keyword: '',
  filter: '',
  selected: null,
  opened: false,
  org: null,
  state: null,
  local: {},
  incoming: null,
}
const mobile = () => matchMedia('(max-width:710px)').matches
const organization = () => ui.state.orgs.find((x) => x.id === ui.org)
const myOrg = (x) => x.org === ui.org
const user = (id) =>
  id === ui.state.me.id
    ? ui.state.me.name
    : ui.state.members.find((m) => m.uid === id && myOrg(m))?.name || '已离开成员'
const dsh = (id) => ui.state.devices.find((d) => d.id === id)
const targetName = (r) =>
  r.kind === 'member'
    ? user(r.subject)
    : r.kind === 'team'
      ? ui.state.teams.find((x) => x.id === r.subject)?.name || '已删除团队'
      : organization()?.name
const mine = (x) => x.owner === ui.state.me.id
const valid = (d) => !d.revoked && !d.device_revoked
const owned = () => ui.state.devices.filter((d) => mine(d) && valid(d))
const title = (id) => ui.state.streams.find((x) => x.id === id)?.title || '原披露不可用'
const mayManage = () => ['owner', 'admin'].includes(organization()?.role)
const main = $('#main'),
  modal = $('#modal')
let generation = 0,
  refreshing = null,
  again = false,
  cache = null,
  sse = null
const select = (page, selected = null, tab = 'in') => {
  $('#toast').hidden = true
  Object.assign(ui, { page, selected, tab, keyword: '', filter: '', opened: !!selected })
  cache = null
  document.body.classList.remove('menu')
  $('#menu').setAttribute('aria-expanded', 'false')
  render()
}
function tabs(opts) {
  return `<div class="tabs">${opts.map(([k, name]) => btn('tab', name, '', k === ui.tab ? 'active' : '', k)).join('')}</div>`
}
function createButton() {
  if (ui.page === 'orgs' || ui.page === 'settings')
    return btn('organizations', '切换组织', 'chevrons-up-down')
  if (ui.page === 'applications' && ui.org) return btn('request', '发起申请', 'plus', 'primary')
  if (ui.page === 'audit') return btn('refresh', '刷新', 'refresh-cw')
  if (ui.page === 'branches')
    return btn('page', '选择披露对话', 'message-square-text', 'primary', 'streams')
  return btn('bind', '绑定 DSH', 'plus', 'primary')
}
function render() {
  const last = main.querySelector('article')?.scrollTop || 0,
    scroll = main.querySelector('.scroll')?.scrollTop || 0
  const search = document.activeElement?.id === 'search'
  const index = search ? $('#search').selectionStart : null
  generation++
  nav.draw()
  if (ui.page === 'account' || (ui.page === 'settings' && ui.org)) {
    main.innerHTML = nav.settings()
    paint()
    return
  }
  if (ui.page === 'orgs' && ui.org) {
    main.innerHTML = nav.directory()
    paint()
    return
  }
  const pending = ui.incoming
    ? `<div class="notice between wrap">已选择本地会话。完成绑定并加入组织后可预览披露。${btn('publish', '继续披露', 'upload', 'accent')}</div>`
    : ''
  let out =
    `<div class="heading"><h1>${pages[ui.page][0]}</h1><div class="actions">${createButton()}</div></div>` +
    pending
  if (!ui.org && !['devices', 'audit'].includes(ui.page)) {
    out += empty(
      'building-2',
      '先创建或加入组织',
      '组织用于选择披露对象。加入组织不会自动获得对话访问权。',
      btn('createOrg', '创建组织', 'plus', 'primary') + btn('join', '使用邀请码', 'mail'),
    )
  } else if (ui.page === 'streams' || ui.page === 'branches') {
    const streams = ui.page === 'streams'
    out += streams
      ? tabs([
          ['in', '与我共享'],
          ['out', '我的披露'],
        ])
      : ''
    out += `<div id="split" class="${ui.opened ? 'opened' : ''}"><div class="picker"><div class="filters"><label class="search">${icon('search')}<input type="search" id="search" aria-label="搜索对话标题" placeholder="搜索对话标题" value="${esc(ui.keyword)}"></label><select id="filter" aria-label="按状态筛选">${opt('', '全部状态')}${Object.keys(
      streams ? phases : { queued: 0, running: 0, complete: 0, failed: 0, frozen: 0 },
    )
      .map((k) => opt(k, labels[k], ui.filter === k))
      .join('')}</select></div><div id="rows"></div></div><article></article></div>`
  } else if (ui.page === 'devices') out += devicesPage()
  else if (ui.page === 'applications') out += requestsPage()
  else out += auditPage()
  main.innerHTML = out
  if ($('#rows')) {
    rows(last)
    if (search) {
      $('#search').focus()
      $('#search').setSelectionRange(index, index)
    }
  }
  if (main.querySelector('.scroll')) main.querySelector('.scroll').scrollTop = scroll
  paint()
}
function rows(pos = 0) {
  const branch = ui.page === 'branches',
    prev = $('#rows').scrollTop
  const items = branch
    ? ui.state.branches
        .filter((x) => {
          const s = ui.state.streams.find((s) => s.id === x.stream)
          return s ? myOrg(s) : x.frozen && x.org === ui.org
        })
        .map((b) => ({
          ...b,
          title: title(b.stream),
          phase: b.frozen ? 'frozen' : b.state,
          sub:
            (b.mode === 'own' ? '我的 DSH' : '来源 DSH') +
            ' · ' +
            labels[b.frozen ? 'frozen' : b.state] +
            ' · ' +
            day(b.updated),
        }))
    : ui.state.streams
        .filter((s) => myOrg(s) && mine(s) === (ui.tab === 'out'))
        .map((s) => ({
          ...s,
          sub: (s.phase === 'active' ? user(s.owner) : phases[s.phase]) + ' · ' + day(s.updated),
        }))
  const shown = items.filter(
    (x) =>
      (!ui.filter || x.phase === ui.filter) &&
      x.title.toLowerCase().includes(ui.keyword.trim().toLowerCase()),
  )
  const chosen = shown.find((x) => x.id === ui.selected) ?? shown[0]
  if (ui.selected !== chosen?.id) {
    cache = null
    generation++
    pos = 0
  }
  ui.selected = chosen?.id || null
  $('#rows').innerHTML = shown
    .map(
      (x) =>
        `<button type="button" data-action="select" data-id="${x.id}" class="${chosen.id === x.id ? 'selected' : ''}"><div><strong>${esc(x.title)}</strong><small>${esc(x.sub)}</small></div>${icon('chevron-right')}</button>`,
    )
    .join('')
  $('#rows').scrollTop = prev
  const article = $('article')
  if (!chosen) {
    ui.opened = false
    $('#split').classList.remove('opened')
    const filtered = ui.keyword || ui.filter
    $('#rows').innerHTML = empty(
      filtered ? 'search' : 'messages-square',
      filtered
        ? '没有匹配的记录'
        : branch
          ? '还没有分支'
          : ui.tab === 'out'
            ? '还没有披露对话'
            : '还没有收到披露',
      filtered
        ? ''
        : branch
          ? '从已授权的披露对话创建独立分支。'
          : ui.tab === 'out'
            ? '在 DSH 原生会话右侧选择「披露」。'
            : '你可以向组织内的 DSH 申请访问。',
      filtered
        ? btn('clear', '清空筛选')
        : branch
          ? btn('page', '浏览披露对话', '', '', 'streams')
          : ui.tab === 'in'
            ? btn('request', '发起申请', 'plus')
            : '',
    )
    article.innerHTML = ''
    paint()
    return
  }
  if (mobile() && !ui.opened) {
    article.innerHTML = ''
    paint()
    return
  }
  const id = chosen.id
  const back = btn('back', '返回列表', 'arrow-left', 'back subtle')
  const key = [
    ui.page,
    id,
    chosen.cursor,
    chosen.updated,
    chosen.frozen,
    chosen.phase,
    chosen.first_seq,
    chosen.branching,
    chosen.actions,
    chosen.download_from,
    chosen.through,
    branch && ui.state.streams.find((s) => s.id === chosen.stream)?.cursor,
  ].join(':')
  if (cache?.key !== key) {
    cache = null
    generation++
  }
  article.innerHTML =
    back + (branch ? branchBody(chosen, cache?.data) : streamBody(chosen, cache?.data))
  article.scrollTop = pos
  paint()
  if (cache || chosen.frozen || (!branch && chosen.phase !== 'active')) return
  const serial = ++generation
  call({ op: branch ? 'openBranch' : 'view', id })
    .then((data) => {
      if (serial !== generation || ui.selected !== id) return
      cache = { key, data }
      article.innerHTML = back + (branch ? branchBody(chosen, data) : streamBody(chosen, data))
      article.scrollTop = pos
      paint()
    })
    .catch((e) => {
      if (serial === generation) {
        article.innerHTML = back + empty('lock', '无法打开对话', explain(e), btn('refresh', '重试'))
        paint()
      }
    })
}
function streamBody(s, d) {
  const own = mine(s),
    dev = dsh(s.instance),
    local = ui.local.streams?.find((x) => x.id === s.id)
  const active = s.phase === 'active',
    ended = ['revoked', 'expired'].includes(s.phase)
  const problem =
    local && !['active', 'syncing', 'paused', 'stopped', 'expired'].includes(local.status)
  const managed = own && !ended
  const actions = [
    active && s.branching ? btn('branch', '交给我的 DSH', 'git-branch', 'accent', s.id, 'own') : '',
    active && s.branching && s.answer
      ? btn('branch', '询问来源 DSH', 'message-circle', 'accent', s.id, 'source')
      : '',
    active && !own && s.actions ? btn('action', '申请动作', 'hand', '', s.id) : '',
    managed ? btn('manage', '管理披露', 'settings-2', '', s.id) : '',
  ].join('')
  let html = `<div class="summary"><div class="row wrap"><h2>${esc(s.title)}</h2>${active && (!dev?.online || problem) ? badge(problem ? '同步异常' : '来源离线', 'warn') : status(s.phase)}</div>${meta('来源 ' + (dev?.card.name?.startsWith(user(s.owner)) ? dev.card.name : user(s.owner) + ' · ' + (dev?.card.name || 'DSH')) + ' ｜ 有效期至 ' + when(s.expires))}${actions ? '<div class="actions">' + actions + '</div>' : ''}</div>`
  if (own && local)
    html += meta(
      '已确认 ' +
        local.cursor +
        ' 个事件' +
        (local.blocked ? ' · 已拦截 ' + local.blocked + ' 条高风险内容' : '') +
        (local.lastSync ? ' · ' + when(local.lastSync) : ''),
    )
  if (problem)
    html += `<div class="notice">${esc(explain(local.status))} ${btn('retry', '重试同步', 'rotate-cw', 'mini', s.id)}</div>`
  if (!active)
    return (
      html +
      empty(
        'shield',
        phases[s.phase],
        s.purged
          ? '正文与附件已删除。'
          : s.purge_at
            ? '正文和附件将在 ' + when(s.purge_at) + ' 后清理。'
            : s.phase === 'paused'
              ? '接收者暂时无法读取或发起分支。'
              : '完成历史校验后，授权成员才能看到对话。',
      )
    )
  if (!d) return html + meta('正在加载对话…')
  if (d.files.length)
    html += d.files
      .map((f) =>
        item(
          f.name,
          '文本附件',
          f.allowed ? btn('file', '下载', 'download', 'mini', s.id, f.seq) : badge('未授权'),
        ),
      )
      .join('')
  return (
    html +
    (d.messages.map((x) => turn(x, own ? '我' : user(s.owner), dev?.card.name)).join('') ||
      empty('messages-square', '当前授权范围内没有消息'))
  )
}
function branchBody(b, d) {
  const frozen = !!b.frozen
  let html = `<div class="summary"><div class="row wrap"><h2>${esc(b.title)}</h2>${status(b.phase)}</div>${meta((b.mode === 'own' ? '我的 DSH' : '来源 DSH') + ' · ' + (dsh(b.target)?.card.name || '工作站') + ' · 快照 #' + b.through)}</div>`
  if (frozen) return html + empty('lock', '分支已冻结', '披露或成员授权发生变化，当前无法继续。')
  if (!d) return html + meta('正在加载分支…')
  html += `<details><summary>查看快照 · ${d.source.length} 条消息</summary>${d.source.map((x) => turn(x, '原对话用户')).join('')}</details>`
  if (d.newer) html += btn('advance', '更新到最新授权上下文', 'refresh-cw', 'accent', b.id)
  for (const x of d.turns)
    html +=
      x.kind === 'snapshot'
        ? meta('引用快照 #' + x.through)
        : x.kind === 'failed'
          ? `<div class="error">${esc(explain(x.error))}</div>`
          : turn(x, '我', dsh(b.target)?.card.name)
  if (b.error && b.error !== d.turns.at(-1)?.error) html += meta(explain(b.error))
  html += ['queued', 'running'].includes(b.state)
    ? meta('正在等待 DSH 回复。离线时请求将排队。')
    : btn('ask', '继续提问', 'send', 'primary', b.id)
  return html
}
function devicesPage() {
  const list = ui.state.devices.filter(
    (x) => mine(x) || ui.state.members.some((m) => myOrg(m) && m.uid === x.owner),
  )
  const cards = (arr) =>
    arr
      .map((d) => {
        const self = mine(d),
          ok = valid(d)
        return item(
          d.card.name + (d.id === ui.local.instance ? ' · 本机' : ''),
          d.name +
            ' · ' +
            d.card.harness +
            ' ' +
            d.card.version +
            ' · 协议 v' +
            d.card.protocol +
            ' · ' +
            (d.card.answer ? '支持分支问答' : '仅同步') +
            ' · 最近心跳 ' +
            when(d.last_seen),
          btn('card', '详情', 'info', 'mini', d.id) +
            (ok && !self && d.allow_requests
              ? btn('request', '申请访问', 'key-round', 'mini', d.id)
              : ''),
          !ok ? badge('已撤销') : d.online ? badge('在线', 'good') : badge('离线'),
        )
      })
      .join('')
  return `<div class="scroll"><h3>我的实例</h3>${cards(list.filter(mine)) || empty('monitor', '尚未绑定 DSH', '使用一次性绑定码连接本机或另一台设备上的 DSH。', btn('bind', '绑定 DSH', 'plus', 'primary'))}${ui.org ? '<h3>组织内的 DSH</h3>' + (cards(list.filter((d) => !mine(d))) || meta('暂时没有其他成员的实例。')) : ''}</div>`
}
function requestsPage() {
  const items = ui.state.applications.filter((x) => myOrg(x) && mine(x) === (ui.tab === 'in'))
  return (
    tabs([
      ['in', '收到的申请'],
      ['out', '我的申请'],
    ]) +
    `<div class="scroll">${items.map((a) => item((a.action_only ? '动作申请 · ' : '') + (mine(a) ? user(a.issuer) : user(a.owner)) + ' → ' + (dsh(a.target)?.card.name || 'DSH'), (a.purpose || '用途已清理') + ' · ' + when(a.created), btn('application', '查看申请', 'arrow-right', 'mini', a.id), status(a.status))).join('') || empty('inbox', '暂无申请', '申请与审批的进度会在这里更新。')}</div>`
  )
}
function auditPage() {
  const items = ui.state.audit.filter((x) => !x.org || myOrg(x))
  return `<div class="scroll">${items.length ? `<table class="table"><thead><tr><th>时间</th><th>操作人</th><th>操作</th><th>对象编号</th></tr></thead><tbody>${items.map((x) => `<tr><td>${when(x.at)}</td><td>${x.actor ? esc(user(x.actor)) : '系统'}</td><td>${esc(operations[x.action] || x.action)}</td><td><code title="${esc(x.object)}">${esc(x.object?.slice(0, 12))}</code></td></tr>`).join('')}</tbody></table>` : empty('clipboard-list', '暂无审计记录')}</div>`
}
function reset(e) {
  generation++
  cache = null
  nav.dismiss()
  ui.state = null
  ui.local = {}
  modal.close()
  modal.replaceChildren()
  $('#sidebar').replaceChildren()
  $('#avatar').textContent = ''
  main.innerHTML = empty(
    'shield-alert',
    '无法连接注册站',
    explain(e),
    btn('reload', '重新连接', 'refresh-cw'),
  )
  paint()
}
async function refresh() {
  if (refreshing) {
    again = true
    return refreshing
  }
  refreshing = (async () => {
    do {
      again = false
      try {
        const [state, local] = await Promise.all([
          call(),
          call({ op: 'status' }, true).catch(() => ({ offline: true })),
        ])
        if (ui.state && ui.state.me.id !== state.me.id) {
          location.reload()
          return
        }
        if (
          ui.state &&
          modal.open &&
          modal.classList.contains('commands') &&
          ui.state.streams.some(
            (x) =>
              !state.streams.some(
                (y) => y.id === x.id && y.title === x.title && y.phase === x.phase,
              ),
          )
        ) {
          modal.close()
          modal.replaceChildren()
        }
        if (ui.state && modal.open && modal.dataset.sensitive) {
          const current = state.streams.find((s) => s.id === modal.dataset.sensitive)
          if (!current || current.phase !== 'active') {
            modal.close()
            modal.replaceChildren()
          }
        }
        const same =
          ui.state &&
          JSON.stringify([
            state.orgs,
            state.members,
            state.teams,
            state.devices.map((d) => [d.id, d.revoked, d.online]),
            state.me,
          ]) ===
            JSON.stringify([
              ui.state.orgs,
              ui.state.members,
              ui.state.teams,
              ui.state.devices.map((d) => [d.id, d.revoked, d.online]),
              ui.state.me,
            ])
        const focused =
          main.contains(document.activeElement) && document.activeElement.matches('input,select')
        ui.state = state
        ui.local = local
        if (same && focused && ['settings', 'orgs', 'account'].includes(ui.page)) {
          nav.draw()
          paint()
          continue
        }
        if (!organization())
          ui.org = state.orgs.find((o) => o.id === nav.org())?.id || state.orgs[0]?.id || null
        render()
      } catch (e) {
        reset(e)
      }
    } while (again)
  })().finally(() => (refreshing = null))
  return refreshing
}
async function download(id, seq) {
  const f = cache?.data.files?.find((x) => x.seq === +seq && x.allowed)
  if (!f) return
  const { content } = await call({ op: 'attachment', id, seq: +seq })
  const data = new TextEncoder().encode(content)
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))]
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('')
  if (hash !== f.sha) throw Error('conflict')
  if (ui.selected !== id || !cache?.data.files?.includes(f)) return
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }))
  link.download = f.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
const popup = dialogs({
  ui,
  select,
  refresh,
  organization,
  user,
  dsh,
  targetName,
  owned,
  mine,
  mayManage,
  signedOut: () => nav.signedOut(),
})
const nav = navigation({
  ui,
  pages,
  select,
  organization,
  refresh,
  render,
  dialogs: popup,
  mayManage,
})
async function handle(action, id, value) {
  if (await nav.handle(action, id, value)) return
  switch (action) {
    case 'menu':
      $('#menu').setAttribute('aria-expanded', String(document.body.classList.toggle('menu')))
      return
    case 'reload':
      return location.reload()
    case 'page':
      select(id)
      return refresh()
    case 'refresh':
      cache = null
      return refresh()
    case 'tab':
      return select(ui.page, null, id)
    case 'clear':
      return select(ui.page, null, ui.tab)
    case 'select':
      ui.selected = id
      ui.opened = true
      $('#split').classList.add('opened')
      return rows()
    case 'back':
      ui.opened = false
      $('#split').classList.remove('opened')
      return rows()
    case 'file':
      return download(id, value)
    case 'retry':
      await call({ op: 'retry', id }, true)
      toast('已请求重新同步')
      return refresh()
    default:
      return popup(action, id, value)
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-action]')
  if (!b || b.disabled) return
  const { action, id, value } = b.dataset
  handle(action, id, value).catch((err) => toast(explain(err)))
})
main.addEventListener('input', (e) => {
  if (e.target.id === 'search') {
    ui.keyword = e.target.value
    rows()
  }
})
main.addEventListener('change', (e) => {
  if (e.target.id === 'filter') {
    ui.filter = e.target.value
    rows()
  }
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    document.body.classList.remove('menu')
    $('#menu').setAttribute('aria-expanded', 'false')
  }
})
matchMedia('(max-width:710px)').addEventListener('change', () => {
  if (ui.state) render()
})
async function start() {
  const hash = new URLSearchParams(location.hash.slice(1))
  const id = hash.get('disclose')
  if (id && /^session-[0-9a-f-]{36}$/.test(id)) ui.incoming = id
  if (location.hash) history.replaceState(null, '', location.pathname)
  await refresh()
  if (!ui.state) return
  sse = new EventSource('./api/watch')
  sse.onmessage = () => refresh()
  sse.addEventListener('revoked', () => {
    sse.close()
    reset(Error('auth'))
  })
  sse.onerror = () => {
    cache = null
    refresh()
  }
  if (ui.incoming && ui.state.me.share) {
    if (!ui.local.bound) await popup('bind')
    else if (!ui.org) await popup('switch')
    else await popup('publish')
  }
}
window.addEventListener('storage', (e) => {
  if (e.key === 'yg-logout') {
    reset(Error('auth'))
    location.replace('/login/')
  }
})
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload()
})
window.addEventListener('pagehide', () => {
  sse?.close()
  cache = null
})
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    cache = null
    refresh()
  }
})
start().catch((err) => toast(explain(err)))
