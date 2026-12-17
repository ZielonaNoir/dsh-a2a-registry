import {
  $,
  esc,
  icon,
  btn,
  badge,
  opt,
  meta,
  empty,
  item,
  roles,
  call,
  toast,
  paint,
  explain,
} from './ui.js'
const prefs = (ui, name) => 'yg.registry.' + ui.state.me.id + '.' + name
const get = (ui, name) => localStorage.getItem(prefs(ui, name))
const set = (ui, name, value) => localStorage.setItem(prefs(ui, name), value)
const sub = {
  settings: [
    ['组织设置'],
    ['配置'],
    ['general', '常规'],
    ['access', '访问控制'],
    ['成员与合规'],
    ['team', '成员与团队'],
    ['logs', '审计记录'],
  ],
  account: [
    ['账号设置'],
    ['个人'],
    ['general', '偏好设置'],
    ['security', '账号安全'],
    ['工作区'],
    ['organizations', '我的组织'],
    ['sessions', 'DSH 实例'],
  ],
}
const field = (title, description, part) =>
  `<div class="config-line"><div><strong>${esc(title)}</strong>${description ? meta(description) : ''}</div><div>${part}</div></div>`
const card = (content, footer = '') =>
  `<div class="box">${content}${footer ? `<div class="config-foot">${footer}</div>` : ''}</div>`
const idAction = (id, label) =>
  `<button class="icon id-copy" type="button" data-action="copy" data-value="${esc(id)}" title="复制${label}编号" aria-label="复制${label}编号">${icon('copy')}</button>`
const copy = (id) =>
  `<div class="copy"><code>${esc(id)}</code>${btn('copy', '复制', 'copy', 'mini', '', id)}</div>`
const title = (name, subtitle) => `<h1>${esc(name)}</h1><p class="lead">${esc(subtitle)}</p>`
const avatar = (name) => `<span class="avatar">${esc([...name][0]?.toUpperCase())}</span>`
const roleInfo = {
  owner: '管理组织、管理员及成员',
  admin: '管理团队、邀请和成员',
  member: '发起披露和分支',
  guest: '读取获授权内容和创建获授权分支',
}
export function navigation({
  ui,
  pages,
  select,
  organization,
  refresh,
  render,
  dialogs,
  mayManage,
}) {
  const pop = $('#popover'),
    modal = $('#modal')
  const drawer = $('#sidebar')
  const current = () => ui.state.orgs.filter((o) => o.id === ui.org)[0]
  function draw() {
    const { me, applications } = ui.state
    const pinned = get(ui, 'pinned') === 'yes'
    document.body.classList.toggle('pinned', pinned)
    document.body.classList.toggle('compact', get(ui, 'compact') === 'yes')
    const org = current()
    if (org) set(ui, 'org', org.id)
    $('#org-select').innerHTML =
      icon('boxes') +
      `<span>${esc(org?.name || '选择组织')}</span>` +
      (org ? `<small>${roles[org.role]}</small>` : '') +
      icon('chevrons-up-down')
    const pending = applications.filter(
      (a) => a.org === ui.org && a.owner === me.id && a.status === 'pending',
    ).length
    drawer.innerHTML =
      Object.entries(pages)
        .filter(([k]) => k !== 'account')
        .map(
          ([k, [name, ic]]) =>
            `${k === 'orgs' ? '<hr>' : ''}<button type="button" aria-label="${name}" data-action="page" data-id="${k}" ${ui.page === k ? 'class="current" aria-current="page"' : ''}>${icon(ic)}<span>${name}</span>${k === 'applications' && pending ? badge(pending, 'warn') : ''}</button>`,
        )
        .join('') +
      `<div class="spacer"></div><button type="button" title="${ui.local.connected ? '本机已连接' : '查看设备连接'}" data-action="page" data-id="devices" aria-label="连接状态">${icon(ui.local.connected ? 'cloud-check' : 'cloud-off')}<span>${ui.local.connected ? '本机已连接' : '本机未连接'}</span></button>${btn('pin', pinned ? '取消固定' : '固定导航', pinned ? 'panel-left-close' : 'panel-left-open', 'pin')}`
    $('#avatar').textContent = [...me.name][0].toUpperCase()
    $('#avatar').title = me.name
    $('#layout').classList.toggle('has-sub', !!sub[ui.page] && (ui.page === 'account' || !!ui.org))
    if (pop.dataset.menu === 'organizations' && !pop.hidden) orgResults()
  }
  function subnav(page, tab) {
    return `<nav class="subnav"><h2>${sub[page][0][0]}</h2>${sub[page]
      .slice(1)
      .map(([key, name]) =>
        name ? btn('sub', name, '', tab === key ? 'selected' : '', key) : `<h4>${key}</h4>`,
      )
      .join('')}</nav>`
  }
  function settings() {
    const org = current(),
      me = ui.state.me
    const tab = ui.tab === 'in' ? 'general' : ui.tab
    const page = ui.page
    let body = ''
    if (page === 'settings' && tab === 'general') {
      body =
        title('组织设置', '管理组织的基本信息和访问范围。') +
        '<h3>组织详情</h3>' +
        card(
          field(
            '组织名称',
            '在组织切换菜单和成员目录中显示。',
            `<input aria-label="组织名称" id="org-name" maxlength="64" value="${esc(org.name)}" ${mayManage() ? '' : 'disabled'}>`,
          ) + field('组织编号', '用于识别组织，不能作为邀请凭据。', copy(org.id)),
          mayManage()
            ? btn('resetName', '取消', '', 'mini') +
                '<button type="button" class="primary mini" id="save-name" data-action="rename" disabled>保存</button>'
            : meta('请联系组织所有者或管理员修改。'),
        ) +
        '<h3>成员与团队</h3>' +
        card(
          field(
            '组织成员',
            ui.state.members.filter((m) => m.org === org.id).length +
              ' 位成员 · ' +
              ui.state.teams.filter((t) => t.org === org.id).length +
              ' 个团队',
            btn('page', '管理成员', 'users', 'mini', 'orgs'),
          ) + field('我的角色', roleInfo[org.role], badge(roles[org.role], 'good')),
        )
    } else if (page === 'settings') {
      body =
        title('访问控制', '组织角色不自动授予对话、附件或来源设备权限。') +
        '<h3>角色权限</h3>' +
        card(
          Object.entries(roleInfo)
            .map(([k, v]) => field(roles[k], v, org.role === k ? badge('我的角色', 'good') : ''))
            .join(''),
        ) +
        '<h3>披露策略</h3>' +
        card(
          field('默认能力', '只有显式选择的对象才能获得权限。', '读取对话、创建分支') +
            field(
              '独立问答',
              '每次问答都重新检查授权，不执行动作。',
              btn('page', '查看披露', 'arrow-up-right', 'mini', 'streams'),
            ) +
            field('撤回与清理', '撤回后立即阻止新访问，正文及附件延迟清理。', '24 小时'),
        )
    } else if (tab === 'general') {
      body =
        title('偏好设置', '管理你的账号资料和本机显示偏好。') +
        '<h3>个人资料</h3>' +
        card(
          field(
            '显示名称',
            '与摇光登录账号同步。',
            `<div class="row">${avatar(me.name)}<strong>${esc(me.name)}</strong></div>`,
          ) + field('账号编号', '不同设备使用同一身份。', copy(me.id)),
        ) +
        '<h3>外观与导航</h3>' +
        card(
          field('固定左侧导航', '展开时显示图标与名称。', toggle('pinned')) +
            field('紧凑列表', '减小会话列表和成员表的行间距。', toggle('compact')),
        )
    } else if (tab === 'security') {
      body =
        title('账号安全', '使用摇光统一身份管理登录。') +
        '<h3>登录与密码</h3>' +
        card(
          field(
            '账号密码',
            '修改后所有设备需要重新登录。',
            btn('password', '修改密码', 'key-round', 'mini'),
          ) +
            field(
              '当前会话',
              '退出本浏览器中的摇光账号。',
              btn('logout', '退出登录', 'log-out', 'mini danger'),
            ),
        ) +
        '<h3>设备访问</h3>' +
        card(
          field(
            '已绑定的 DSH',
            '可分别撤销设备或实例，不影响其他设备。',
            btn('page', '管理设备', 'monitor', 'mini', 'devices'),
          ),
        )
    } else {
      body =
        title('我的组织', '切换当前工作区或加入新的组织。') +
        '<h3>组织列表</h3>' +
        card(
          ui.state.orgs
            .map((o) =>
              field(
                o.name,
                roles[o.role],
                o.id === org?.id
                  ? badge('当前组织', 'good')
                  : btn('chooseOrg', '切换', '', 'mini', o.id),
              ),
            )
            .join('') || field('暂无组织', '创建自己的组织或使用邀请码加入。', ''),
          btn('join', '使用邀请码', '', 'mini') +
            btn('createOrg', '创建组织', 'plus', 'primary mini'),
        )
    }
    return subnav(page, tab) + `<div class="config-scroll"><div class="config">${body}</div></div>`
  }
  function toggle(pref) {
    const on = get(ui, pref) === 'yes'
    return `<button type="button" data-action="pref" data-id="${pref}" role="switch" aria-label="${pref === 'pinned' ? '固定左侧导航' : '紧凑列表'}" aria-checked="${on}" class="switch"><span></span></button>`
  }
  function memberRows() {
    const org = current(),
      can = mayManage()
    const role = ui.filter
    const teams = ui.state.teams.filter((t) => t.org === org.id)
    const members = ui.state.members.filter(
      (m) =>
        m.org === org.id &&
        (!role || m.role === role) &&
        m.name.toLowerCase().includes(ui.keyword.toLowerCase()),
    )
    return `<div class="members-grid"><div class="member-grid table-head"><span>成员</span><span>团队</span><span>角色</span><span></span></div>
  ${
    members
      .map((m) => {
        const self = m.uid === ui.state.me.id
        const manage =
          can && !self && m.role !== 'owner' && (org.role === 'owner' || m.role !== 'admin')
        const tags = teams.filter((t) => t.users.includes(m.uid))
        return `<div class="member-grid"><div class="row">${avatar(m.name)}<span>${esc(m.name)}</span>${self ? '<small class="you">我</small>' : ''}${idAction(m.uid, '成员')}</div><div class="group-list">${esc(tags.map((t) => t.name).join('、') || '—')}</div><div>${roles[m.role]}</div><div>${manage ? btn('role', '管理', 'ellipsis', 'mini', m.uid) : ''}</div></div>`
      })
      .join('') || empty('users', '没有符合条件的成员', '请修改姓名或角色筛选条件。')
  }<div class="table-foot">${members.length} 位成员</div></div>`
  }
  function directory() {
    const group = current(),
      tabs = [
        ['in', '成员'],
        ['teams', '团队'],
      ]
    const teams = ui.state.teams.filter((x) => x.org === ui.org)
    const accounts = ui.state.members.filter((x) => x.org === ui.org)
    return `<div class="directory-scroll"><div class="directory">${title('组织与团队', '管理 ' + group.name + ' 的成员、角色和邀请。')}
  <div class="tabs">${tabs.map(([k, name]) => btn('tab', name, '', k === ui.tab ? 'active' : '', k)).join('')}</div>
  ${
    ui.tab === 'teams'
      ? `<div class="tools"><div class="spacer"></div>${mayManage() ? btn('team', '新建团队', 'plus', 'primary') : ''}</div><div class="box team-list">${
          teams
            .map((tm) =>
              item(
                tm.name,
                accounts
                  .filter((m) => tm.users.includes(m.uid))
                  .map((m) => m.name)
                  .join('、') || '暂无成员',
                idAction(tm.id, '团队') +
                  (mayManage() ? btn('seats', '管理成员', 'users', 'mini', tm.id) : ''),
                badge(tm.users.length + ' 人'),
              ),
            )
            .join('') || empty('users', '还没有团队', '添加团队后，可以把对话披露给该团队。')
        }</div>`
      : `<div class="tools"><label class="search">${icon('search')}<input id="member-search" type="search" aria-label="搜索成员" placeholder="搜索成员" value="${esc(ui.keyword)}"></label><select aria-label="筛选角色" id="role-filter">${opt('', '全部角色')}${Object.entries(
          roles,
        )
          .map(([k, n]) => opt(k, n, k === ui.filter))
          .join('')}</select>
    <div class="spacer"></div>${btn('page', '组织设置', 'settings', '', 'settings')}${mayManage() ? btn('invite', '邀请成员', 'user-plus', 'primary') : ''}</div>
    <div id="member-rows">${memberRows()}</div>`
  }
  </div></div>`
  }
  function dismiss() {
    pop.hidden = true
    pop.replaceChildren()
    $('#avatar').setAttribute('aria-expanded', 'false')
    $('#org-select').setAttribute('aria-expanded', 'false')
  }
  function orgResults() {
    const q = $('#org-query')?.value?.trim().toLowerCase() || ''
    const matches = ui.state.orgs.filter((o) => o.name.toLowerCase().includes(q))
    $('#org-results').innerHTML =
      matches
        .map((o) =>
          btn(
            'chooseOrg',
            o.name,
            o.id === ui.org ? 'check' : '',
            'org-choice ' + (o.id === ui.org ? 'selected' : ''),
            o.id,
          ),
        )
        .join('') || meta('未找到相关组织')
    paint()
  }
  function openMenu(name) {
    if (!pop.hidden && pop.dataset.menu === name) {
      dismiss()
      return
    }
    dismiss()
    pop.dataset.menu = name
    pop.hidden = false
    const orgs = name === 'organizations'
    const anchor = orgs ? $('#org-select') : $('#avatar')
    anchor.setAttribute('aria-expanded', 'true')
    if (orgs) {
      pop.style.setProperty(
        '--pos',
        Math.min(anchor.getBoundingClientRect().left, innerWidth - 316) + 'px',
      )
      pop.innerHTML = `<label class="search">${icon('search')}<input id="org-query" placeholder="搜索组织…" aria-label="搜索组织"></label><div id="org-results"></div><hr>${btn('subpage', '我的组织', 'boxes', '', 'account', 'organizations')}${btn('join', '使用邀请码', 'mail')}${btn('createOrg', '创建组织', 'plus')}`
      orgResults()
      $('#org-query').oninput = orgResults
      $('#org-query').focus()
    } else {
      pop.innerHTML = `<div class="account-tag">${avatar(ui.state.me.name)}<div><strong>${esc(ui.state.me.name)}</strong>${meta(roles[current()?.role] || '摇光账号')}</div></div><hr>${btn('page', '账号设置', 'user-round', '', 'account')}${btn('subpage', '账号安全', 'shield-check', '', 'account', 'security')}${btn('subpage', '我的组织', 'boxes', '', 'account', 'organizations')}<hr>${btn('logout', '退出登录', 'log-out')}`
    }
    paint()
  }
  function search() {
    const items = [
      ...Object.entries(pages).map(([k, [name, ic]]) => ['page', name, ic, k]),
      ['bind', '绑定 DSH', 'monitor'],
      ['createOrg', '创建组织', 'plus'],
      ['join', '使用邀请码', 'mail'],
      ...ui.state.orgs.map((o) => ['chooseOrg', o.name, 'building-2', o.id]),
      ...ui.state.streams
        .filter((s) => s.org === ui.org)
        .map((s) => [
          'open',
          s.title,
          'message-square-text',
          s.id,
          s.owner === ui.state.me.id ? 'out' : 'in',
        ]),
    ]
    modal.className = 'commands'
    modal.dataset.sensitive = ''
    modal.innerHTML = `<h2 id="modal-title" hidden>快捷搜索</h2><label class="search">${icon('search')}<input type="search" placeholder="搜索页面、组织或已披露的对话…" id="query" aria-label="搜索页面、组织或已披露的对话"></label><div id="results"></div>`
    const input = $('#query'),
      out = $('#results')
    let position = 0
    const filter = () => {
      position = 0
      const rows = items.filter((it) => it[1].toLowerCase().includes(input.value.toLowerCase()))
      out.innerHTML = rows.length
        ? '<h4>快速前往</h4>' +
          rows
            .map(([a, name, ic, k, v], i) => btn(a, name, ic, i === 0 ? 'selected' : '', k, v))
            .join('')
        : meta('没有匹配的结果')
      paint()
    }
    input.oninput = filter
    filter()
    input.onkeydown = (e) => {
      const opts = [...out.querySelectorAll('button')]
      if (!opts.length) return
      if (e.key === 'Enter') {
        e.preventDefault()
        opts[position]?.click()
      }
      if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault()
        opts[position]?.classList.remove('selected')
        position = (position + opts.length + (e.key === 'ArrowDown' ? 1 : -1)) % opts.length
        opts[position].classList.add('selected')
        opts[position].scrollIntoView({ block: 'nearest' })
      }
    }
    modal.showModal()
    input.focus()
  }
  async function signedOut() {
    for (const s of [sessionStorage, localStorage])
      for (const key of Object.keys(s))
        if (key.startsWith('dsh.') || key === 'yg-harness-owner') s.removeItem(key)
    localStorage.setItem('yg-logout', Date.now().toString())
    location.replace('/login/')
  }
  async function handle(a, k, v) {
    if (!['organizations', 'profile'].includes(a)) dismiss()
    if (modal.open && modal.classList.contains('commands')) {
      modal.close()
      modal.replaceChildren()
    }
    if (['organizations', 'profile'].includes(a)) openMenu(a)
    else if (a === 'search') search()
    else if (a === 'pin' || a === 'pref') {
      const pref = a === 'pin' ? 'pinned' : k
      set(ui, pref, get(ui, pref) === 'yes' ? 'no' : 'yes')
      render()
    } else if (a === 'sub') {
      if (['logs', 'team', 'sessions'].includes(k))
        select({ logs: 'audit', team: 'orgs', sessions: 'devices' }[k])
      else select(ui.page, null, k)
    } else if (a === 'subpage') select(k, null, v)
    else if (a === 'open') select('streams', k, v)
    else if (a === 'resetName') render()
    else if (a === 'rename') {
      await call({ op: 'renameOrg', org: ui.org, name: $('#org-name').value })
      await refresh()
      toast('组织名称已更新')
    } else if (a === 'password') return dialogs('password')
    else if (a === 'logout') {
      const r = await fetch('/auth/logout', { method: 'POST' })
      if (!r.ok && r.status !== 401) throw Error('unavailable')
      await signedOut()
    } else return false
    return true
  }
  document.addEventListener('keydown', (e) => {
    if (!ui.state) return
    if (e.key === 'Escape') dismiss()
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      if (!modal.open) {
        dismiss()
        search()
      }
    }
    if (pop.hidden || !['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return
    const keys = [...pop.querySelectorAll('button')],
      i = keys.indexOf(document.activeElement)
    if (e.key === 'Enter' && document.activeElement?.id === 'org-query') {
      e.preventDefault()
      keys[0]?.click()
    }
    if (e.key !== 'Enter') {
      e.preventDefault()
      keys[(i + (e.key === 'ArrowUp' ? -1 : 1) + keys.length) % keys.length]?.focus()
    }
  })
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#popover,#org-select,#avatar')) dismiss()
  })
  document.addEventListener('input', (e) => {
    if (e.target.id === 'member-search') {
      ui.keyword = e.target.value
      $('#member-rows').innerHTML = memberRows()
      paint()
    }
    if (e.target.id === 'org-name')
      $('#save-name').disabled = !e.target.value.trim() || e.target.value.trim() === current().name
  })
  document.addEventListener('change', (e) => {
    if (e.target.id === 'role-filter') {
      ui.filter = e.target.value
      $('#member-rows').innerHTML = memberRows()
      paint()
    }
  })
  return { draw, settings, directory, handle, dismiss, signedOut, org: () => get(ui, 'org') }
}
