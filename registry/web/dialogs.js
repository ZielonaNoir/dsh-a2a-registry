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
} from './ui.js'
const field = (label, html) => `<label class="field">${esc(label)}${html}</label>`
const input = (name, caption, placeholder = '', value = '') =>
  field(
    caption,
    `<input name="${name}" placeholder="${esc(placeholder)}" value="${esc(value)}" required maxlength="64" autocomplete="off">`,
  )
const check = (name, value, label, checked = false, options = '') =>
  `<label class="check"><input type="checkbox" name="${name}" value="${esc(value)}" ${checked ? 'checked' : ''} ${options}><span>${esc(label)}</span></label>`
const choice = (target, title, ic) => btn(target, title, ic, 'choice')
const note = (t) => `<div class="notice">${esc(t)}</div>`
const area = (name, title, placeholder = '', n = 8000) =>
  field(
    title,
    `<textarea name="${name}" placeholder="${esc(placeholder)}" required maxlength="${n}"></textarea>`,
  )
const select = (caption, name, values) =>
  field(caption, `<select name="${name}" required>${values}</select>`)
const ts = (x) => {
  const d = new Date(x)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const expires = (max = Date.now() + 365 * 86400000) =>
  field(
    '有效期至（本地时间）',
    `<input type="datetime-local" name="expires" min="${ts(Date.now())}" max="${ts(max)}" value="${ts(Math.min(Date.now() + 30 * 86400000, +new Date(max)))}" required>`,
  )
const until = (f) => new Date(f.get('expires')).getTime()
const cap = (
  keys = Object.keys(capabilities),
  defaultKeys = ['conversation.read', 'branch.create'],
) =>
  `<div><strong>允许的能力</strong><div class="checks">${keys.map((k) => check('caps', k, capabilities[k], defaultKeys.includes(k), k === 'conversation.read' ? 'disabled' : '')).join('')}</div></div>`
const caps = (f) => ['conversation.read', ...f.getAll('caps')]
const first = (s) =>
  field(
    '起始事件序号（含）',
    `<input type="number" name="first" min="1" max="${s.cursor + 1}" value="1" required>`,
  ) + meta('从 1 开始包含全部可见历史。填入 ' + (s.cursor + 1) + ' 可仅授权今后新增的事件。')
const displayCode = (code) =>
  `<code class="pair-code">${esc(code)}</code>${btn('copy', '复制', 'copy', 'accent', '', code)}`
const norm = (f) => String(f.get('code')).replace(/[\s-]/g, '').toUpperCase()
function show(title, body, label, submit, extra = {}) {
  const el = $('#modal')
  el.className = extra.wide ? 'wide' : ''
  el.dataset.sensitive = extra.sensitive || ''
  el.innerHTML = `<form><div class="top"><h2 id="modal-title">${esc(title)}</h2><div class="spacer"></div><button type="button" class="icon" aria-label="关闭" data-action="close">${icon('x')}</button></div>
 <section>${body}<div class="error" role="alert" hidden></div></section>${label || extra.footer ? `<footer>${extra.footer || ''}${btn('close', '取消')}${label ? `<button type="submit" class="primary ${extra.danger ? 'danger' : ''}">${esc(label)}</button>` : ''}</footer>` : ''}</form>`
  const form = el.querySelector('form')
  form.onsubmit = async (e) => {
    e.preventDefault()
    const submitter = e.submitter,
      err = form.querySelector('.error')
    if (!submitter || !submit || submitter.disabled) return
    submitter.disabled = true
    err.hidden = true
    try {
      await submit(new FormData(form), form)
    } catch (e) {
      err.textContent = e.detail || explain(e)
      err.hidden = false
      err.scrollIntoView({ block: 'nearest' })
    } finally {
      submitter.disabled = false
    }
  }
  paint()
  if (!el.open) el.showModal()
  el.querySelector('section').scrollTop = 0
  el.querySelector('input:not([type=checkbox]),textarea,select')?.focus({ preventScroll: true })
  return form
}
function requireValue(ok, detail) {
  if (!ok) throw Object.assign(new Error('validation'), { detail })
}
const close = () => {
  const el = $('#modal')
  el.close()
  el.replaceChildren()
}
export function dialogs({
  ui,
  select: go,
  refresh,
  organization,
  user,
  dsh,
  targetName,
  owned,
  mine,
  mayManage,
  signedOut,
}) {
  const visible = (arr) => arr.filter((x) => x.org === ui.org)
  const stream = (id) => ui.state.streams.find((s) => s.id === id)
  const roleOptions = (current) =>
    Object.entries(roles)
      .filter(([k]) => k !== 'owner' && (k !== 'admin' || organization().role === 'owner'))
      .map(([k, v]) => opt(k, v, k === (current || 'member')))
      .join('')
  const recipients = () => [
    ...visible(ui.state.members)
      .filter((m) => m.uid !== ui.state.me.id)
      .map((m) => ['member:' + m.uid, '成员 · ' + m.name]),
    ...visible(ui.state.teams).map((t) => ['team:' + t.id, '团队 · ' + t.name]),
    ['organization:' + ui.org, '整个组织 · ' + organization().name],
  ]
  const target = (v) => ({ kind: v.split(':')[0], subject: v.split(':')[1] })
  const targets = () =>
    `<div><strong>披露给</strong><div class="scrollbox">${recipients()
      .map(([k, name]) => check('targets', k, name))
      .join('')}</div></div>`
  const done = async (msg, page, id, tab) => {
    close()
    await refresh()
    if (ui.state && page) go(page, id, tab)
    if (msg) toast(msg)
  }
  const modify = async (data, msg, page) => {
    await call(data)
    await done(msg, page)
  }
  const confirm = (title, description, yes, run) =>
    show(title, note(description), yes, run, { danger: true })
  const advance = () => (ui.incoming ? dispatch('publish') : undefined)
  async function dispatch(act, id, value) {
    const { me, devices, members, teams, rights, applications } = ui.state
    const org = ui.org,
      d = dsh(id),
      s = stream(id)
    const group = organization()
    if (act === 'close') return close()
    if (act === 'password')
      return show(
        '修改账号密码',
        field(
          '当前密码',
          '<input type="password" autocomplete="current-password" name="password" maxlength="512" required>',
        ) +
          field(
            '新密码',
            '<input type="password" autocomplete="new-password" name="newPassword" minlength="12" maxlength="128" required>',
          ) +
          field(
            '确认新密码',
            '<input type="password" autocomplete="new-password" name="repeat" minlength="12" maxlength="128" required>',
          ) +
          note('新密码至少 12 位。保存后，所有设备都需要重新登录摇光。'),
        '保存并退出',
        async (f) => {
          requireValue(f.get('newPassword') === f.get('repeat'), '两次输入的新密码不同。')
          const r = await fetch('/auth/password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              password: f.get('password'),
              newPassword: f.get('newPassword'),
            }),
          })
          requireValue(r.ok, '修改失败，请检查当前密码和新密码。')
          return signedOut()
        },
      )
    if (act === 'copy') {
      await navigator.clipboard.writeText(value)
      const button = [...document.querySelectorAll('[data-action="copy"]')].find(
        (b) => b.dataset.value === value,
      )
      if (button) {
        const original = button.innerHTML
        button.disabled = true
        button.innerHTML = button.classList.contains('id-copy') ? icon('check') : '已复制'
        paint()
        setTimeout(() => {
          button.innerHTML = original
          button.disabled = false
        }, 1500)
      }
      return
    }
    if (act === 'switch')
      return show(
        '切换组织',
        ui.state.orgs
          .map((o) =>
            btn('chooseOrg', o.name, o.id === org ? 'check' : 'building-2', 'choice', o.id),
          )
          .join('') +
          choice('createOrg', '创建组织', 'plus') +
          choice('join', '使用邀请码', 'mail'),
      )
    if (act === 'chooseOrg') {
      ui.org = id
      await done('', ui.incoming ? 'streams' : ui.page)
      return advance()
    }
    if (act === 'createOrg' || act === 'join') {
      const create = act === 'createOrg'
      return show(
        create ? '创建组织' : '加入组织',
        create ? input('name', '组织名称', '例如，研发中心') : input('code', '一次性邀请码'),
        create ? '创建' : '加入',
        async (f) => {
          const r = await call(
            create ? { op: act, name: f.get('name') } : { op: act, code: norm(f) },
          )
          ui.org = r.id
          await done('', ui.incoming ? 'streams' : 'orgs')
          return advance()
        },
      )
    }
    if (act === 'invite')
      return show(
        '邀请成员',
        select('加入后角色', 'role', roleOptions()) +
          note('生成一个有效期为 24 小时的一次性邀请码。请通过可信渠道交给指定成员。'),
        '生成邀请码',
        async (f) => {
          const r = await call({ op: 'invite', org, role: f.get('role') })
          show(
            '组织邀请码',
            displayCode(r.code) + meta('成员登录注册站后，打开顶部组织菜单并选择「使用邀请码」。'),
          )
        },
      )
    if (act === 'role')
      return show(
        '管理成员 · ' + user(id),
        select('组织角色', 'role', roleOptions(visible(members).find((m) => m.uid === id)?.role)),
        '保存',
        (f) => modify({ op: 'role', uid: id, role: f.get('role'), org }, '角色已更新'),
        { footer: btn('remove', '移出组织', '', 'danger', id) + '<span class="spacer"></span>' },
      )
    if (act === 'remove')
      return confirm(
        '移出组织',
        '该成员会失去此组织中的披露权限，其发起的披露将停止。',
        '确认移出',
        () => modify({ op: 'remove', uid: id, org }, '已移出组织'),
      )
    if (act === 'team')
      return show('新建团队', input('name', '团队名称'), '创建', (f) =>
        modify({ op: 'team', org, name: f.get('name') }, '团队已创建'),
      )
    if (act === 'seats') {
      const team = visible(teams).find((t) => t.id === id)
      return show(
        team.name + ' · 成员',
        note('加入团队后，该用户立即获得团队被授予的对话权限。') +
          `<div class="checks">${visible(members)
            .map((m) => check('users', m.uid, m.name, team.users.includes(m.uid)))
            .join('')}</div>`,
        '保存成员',
        async (f) => {
          const u = f.getAll('users')
          for (const m of visible(members))
            if (team.users.includes(m.uid) !== u.includes(m.uid))
              await call({ op: 'seat', org, uid: m.uid, team: id, active: u.includes(m.uid) })
          await done('团队成员已更新')
        },
        {
          footer: btn('deleteTeam', '删除团队', '', 'danger', id) + '<span class="spacer"></span>',
        },
      )
    }
    if (act === 'deleteTeam')
      return confirm('删除团队', '删除后，授予此团队的访问权限也将撤销。', '删除团队', () =>
        modify({ op: 'deleteTeam', org, team: id }, '团队已删除'),
      )
    if (act === 'bind') {
      if (ui.local.code) return dispatch('bindCode', ui.local.instance, ui.local.code)
      const local = ui.local.bound
        ? note('本机已绑定。可使用其他 DSH 生成的一次性绑定码添加另一台设备。')
        : choice('register', '绑定本机 DSH', 'monitor')
      return show(
        '绑定 DSH',
        local +
          choice('external', '使用其他设备的绑定码', 'key-round') +
          meta('每个实例独立授权。绑定不会上传任何会话。'),
      )
    }
    if (act === 'register')
      return show(
        '注册本机 DSH',
        input('name', '实例名称', '工作站', me.name + ' · 工作站') +
          check('answer', 'yes', '允许这台 DSH 回答独立分支的问题') +
          note('回答会使用此实例配置的模型，可能产生费用。向来源 DSH 提问还需要逐条披露开启。'),
        '生成绑定码',
        async (f) => {
          const r = await call(
            { op: 'register', name: f.get('name'), answer: f.has('answer') },
            true,
          )
          return dispatch('bindCode', r.instance, r.code)
        },
      )
    if (act === 'bindCode' || act === 'external') {
      const here = act === 'bindCode'
      return show(
        '确认绑定',
        here ? displayCode(value) + meta('本机实例编号 ' + id) : input('code', '一次性绑定码'),
        '确认绑定',
        async (f) => {
          await call({ op: 'bind', code: here ? value : norm(f) })
          await done('绑定成功，正在连接 DSH。', 'devices')
          if (here && ui.incoming) {
            const actor = me.id
            for (let i = 0; i < 10; i++) {
              if (
                !ui.incoming ||
                ui.state?.me.id !== actor ||
                $('#modal').open ||
                ui.page !== 'devices'
              )
                return
              if (ui.local.bound && ui.local.instance === id) return advance()
              await new Promise((resolve) => setTimeout(resolve, 750))
              await refresh()
            }
            return toast('正在等待本机 DSH 连接。连接后可从原会话再次打开披露。')
          }
          setTimeout(refresh, 3000)
        },
      )
    }
    if (act === 'card') {
      const self = mine(d),
        active = !(d.revoked || d.device_revoked)
      return show(
        d.card.name,
        meta('所属用户 ' + d.name) +
          meta('实例编号 ' + id) +
          meta('设备编号 ' + d.device) +
          note(
            d.card.harness +
              ' ' +
              d.card.version +
              ' · 协议 v1 · ' +
              (d.card.answer ? '同步、独立问答' : '仅同步'),
          ) +
          (self && active
            ? check('enabled', 'yes', '允许同组织成员向此实例申请访问', d.allow_requests) +
              `<div class="actions">${btn('revokeInstance', '撤销实例', '', 'danger', id)}${btn('revokeDevice', '撤销设备', '', 'danger', d.device)}</div>`
            : ''),
        self && active ? '保存' : null,
        (f) => modify({ op: 'requests', id, enabled: f.has('enabled') }, '申请设置已更新'),
      )
    }
    if (['revokeInstance', 'revokeDevice'].includes(act))
      return confirm(
        '确认撤销',
        act === 'revokeDevice'
          ? '设备上的所有实例和关联披露将停用。再次接入需要重新绑定。'
          : '该实例将断开连接，其关联的披露将终止。',
        '确认撤销',
        () => modify({ op: act, id }, '已撤销'),
      )
    if (act === 'publish') {
      if (!org) return dispatch('switch')
      if (!ui.local.bound) return dispatch('bind')
      const session = ui.incoming
      show('披露对话', meta('正在本地检查可见问答…'))
      const preview = await call({ op: 'preview', session }, true).catch((e) => {
        show('无法预览', note(explain(e)) + choice('publish', '重新预览', 'refresh-cw'))
        return null
      })
      if (!preview || !$('#modal').open) return
      const card = dsh(ui.local.instance)?.card
      const content =
        note(
          '首次上传下方未排除的历史，随后自动同步新问答。系统指令、工具记录、思考过程与本地文件默认不上传。',
        ) +
        input('title', '披露标题', '输入一个可公开给所选成员的标题', preview.title || '') +
        (preview.title ? check('follow', 'yes', '跟随原会话标题变化') : '') +
        `<div><strong>可见问答 · ${preview.items.length} 条</strong>${meta('排除消息后需另填披露标题。安全检查另已拦截 ' + preview.blocked + ' 条。')}
    <div class="scrollbox">${preview.items.map((m) => check('exclude', m.key, (m.role === 'user' ? '我' : 'DSH') + ' · ' + m.text)).join('') || '没有可披露的问答'}</div></div>` +
        targets() +
        expires() +
        cap() +
        (card?.answer ? check('answer', 'yes', '允许成员向来源 DSH 提问，使用本机模型') : '') +
        field(
          '手动添加文本附件（可选）',
          '<input type="file" name="files" multiple accept=".txt,.md,.json,.csv">',
        ) +
        meta('最多 4 个 UTF-8 文本文件，每个 96 KiB。只有单独授予下载权限的成员可以下载。') +
        check(
          'confirm',
          'yes',
          '确认已检查内容，向所选对象持续披露。撤回无法收回已被阅读、复制或下载的内容。',
          false,
          'required',
        )
      return show(
        '披露对话 · ' + group.name,
        content,
        '确认并开始同步',
        async (f) => {
          const dest = f.getAll('targets').map(target)
          requireValue(dest.length, '请明确选择至少一个成员、团队或组织。')
          const excluded = f.getAll('exclude').map(Number)
          requireValue(excluded.length < preview.items.length, '至少保留一条问答。')
          requireValue(
            !excluded.length || !preview.title || f.get('title').trim() !== preview.title,
            '原会话标题可能包含排除项。请先改写披露标题。',
          )
          requireValue(
            !f.has('follow') || (!excluded.length && f.get('title') === preview.title),
            '排除消息或修改标题后，请关闭标题跟随。',
          )
          const files = []
          for (const file of f.getAll('files').filter((x) => x.name)) {
            requireValue(file.size <= 96 * 1024 && files.length < 4, '附件超过数量或大小限制。')
            files.push({
              name: file.name,
              content: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
                await file.arrayBuffer(),
              ),
            })
          }
          requireValue(
            !caps(f).includes('attachment.download') || files.length,
            '请先添加附件，或取消附件下载权限。',
          )
          const result = await call(
            {
              op: 'publish',
              session,
              revision: preview.revision,
              title: f.get('title'),
              excluded,
              files,
              followTitle: f.has('follow'),
              policy: {
                org,
                targets: dest,
                caps: caps(f),
                expires: until(f),
                attachments: !!files.length,
                answer: f.has('answer'),
              },
            },
            true,
          )
          ui.incoming = null
          await done('已在本机登记，正在同步。', 'streams', result.id, 'out')
          setTimeout(refresh, 2700)
        },
        { wide: true },
      )
    }
    if (act === 'manage') {
      const list = rights.filter((x) => x.stream === s.id && !x.revoked)
      const events = ui.state.audit.filter((x) => x.object === s.id)
      return show(
        '管理披露',
        `<div class="between"><h3>${esc(s.title)}</h3>${status(s.phase)}</div>${meta('披露编号 ' + s.id)}
   <div class="actions">${btn('grant', '新增授权', 'user-plus', 'accent', id)}${s.phase === 'paused' ? btn('resume', '恢复披露', 'play', '', id) : btn('pause', '暂停披露', 'pause', '', id)}${btn('withdraw', '撤回披露', '', 'danger', id)}</div>
   <div><strong>现有授权</strong>${list.map((r) => item(targetName(r), r.caps.map((k) => capabilities[k]).join('、') + ' · 从 #' + r.first_seq + ' 起 · 至 ' + when(r.expires), btn('removeGrant', '撤销', '', 'mini danger', id, r.id))).join('')}</div>
   <div><strong>最近访问</strong>${
     events
       .filter((x) => x.action === 'disclosure.read')
       .slice(0, 5)
       .map((x) => meta(user(x.actor) + ' · ' + when(x.at)))
       .join('') || meta('还没有访问记录。')
   }</div>` +
          note(
            '暂停会停止同步和访问。撤回后停止新增事件，取消待处理的问答，冻结分支，正文及附件在 24 小时后清理。已阅读、复制或下载的内容无法收回。',
          ),
        null,
        null,
        { wide: true },
      )
    }
    if (act === 'grant')
      return show(
        '新增授权',
        select(
          '授权对象',
          'target',
          opt('', '选择对象') +
            recipients()
              .map(([k, n]) => opt(k, n))
              .join(''),
        ) +
          first(s) +
          cap(
            Object.keys(capabilities).filter((k) => k !== 'attachment.download' || s.attachments),
          ) +
          expires(s.expires),
        '保存授权',
        (f) =>
          modify(
            {
              op: 'grant',
              id,
              target: target(f.get('target')),
              first: +f.get('first'),
              caps: caps(f),
              expires: until(f),
            },
            '授权已保存',
          ),
      )
    if (['withdraw', 'removeGrant'].includes(act))
      return confirm(
        act === 'withdraw' ? '撤回披露' : '撤销这项授权',
        '最后一项授权撤销后，正文与附件在 24 小时后清理。成员通过其他授权仍可能拥有访问权。已读取或下载的内容无法收回。',
        '确认撤销',
        () => modify({ op: act, id, ...(value ? { grant: value } : {}) }, '已撤销'),
      )
    if (act === 'pause')
      return confirm(
        '暂停披露',
        '暂停期间停止同步和成员访问，已有独立分支将冻结。恢复时会补传期间新增的问答。',
        '确认暂停',
        () => modify({ op: 'pause', id }, '已暂停'),
      )
    if (act === 'resume') return modify({ op: 'resume', id }, '已恢复披露')
    if (['branch', 'ask'].includes(act)) {
      const own = value === 'own'
      const available = owned().filter((d) => d.card.answer)
      if (own && !available.length)
        return show(
          '交给我的 DSH',
          note('你还没有开启独立问答的 DSH 实例。') + choice('bind', '绑定 DSH', 'monitor'),
        )
      const target = own
        ? select(
            '接收上下文的 DSH',
            'target',
            available.map((d) => opt(d.id, d.card.name + (d.online ? '' : ' · 离线'))).join(''),
          )
        : ''
      return show(
        act === 'ask' ? '继续提问' : own ? '交给我的 DSH' : '询问来源 DSH',
        note(
          '只会把授权范围内的上下文交给所选 DSH 的模型。分支独立保存，不改变原会话。离线时会排队。',
        ) +
          target +
          area('question', '问题', '输入要继续讨论的问题'),
        '发送',
        async (f) => {
          const r = await call({
            op: act,
            id,
            question: f.get('question'),
            ...(act === 'branch'
              ? { mode: value, ...(own ? { target: f.get('target') } : {}) }
              : {}),
          })
          await done('已加入分支。', 'branches', r.id)
        },
        { sensitive: act === 'branch' ? id : '' },
      )
    }
    if (act === 'advance')
      return show(
        '更新分支快照',
        note('今后的提问将使用最新授权范围内的问答，保留已有的分支记录。'),
        '更新',
        () => modify({ op: 'advance', id }, '上下文已更新'),
      )
    if (act === 'request' || act === 'action') {
      const own = owned()
      if (!own.length)
        return show(
          '发起申请',
          note('需要先绑定自己的 DSH，供对方核实申请来源。') +
            choice('bind', '绑定 DSH', 'monitor'),
        )
      const targets = devices.filter(
        (x) => !mine(x) && x.allow_requests && visible(members).some((y) => y.uid === x.owner),
      )
      if (!targets.length) return show('发起申请', note('本组织还没有可接收申请的其他 DSH。'))
      const isAction = act === 'action'
      return show(
        isAction ? '申请动作' : '发起访问申请',
        select('申请方 DSH', 'dsh', own.map((x) => opt(x.id, x.card.name)).join('')) +
          (isAction
            ? note('此请求仅供所有者人工审核，不会触发任何执行。')
            : select(
                '来源 DSH',
                'target',
                targets.map((x) => opt(x.id, x.name + ' · ' + x.card.name, x.id === id)).join(''),
              ) +
              field(
                '披露编号（可选）',
                '<input name="hint" placeholder="如不知道编号，请在用途里说明范围">',
              ) +
              cap()) +
          area(
            'purpose',
            isAction ? '动作说明' : '申请用途和希望查看的范围',
            '请勿填写敏感信息',
            800,
          ) +
          expires(),
        '发送申请',
        async (f) => {
          const hint = isAction ? id : f.get('hint').trim()
          await modify(
            {
              op: 'request',
              org,
              dsh: f.get('dsh'),
              target: isAction ? s.instance : f.get('target'),
              ...(hint ? { stream: hint } : {}),
              action: isAction,
              caps: isAction ? ['conversation.read', 'action.request'] : caps(f),
              purpose: f.get('purpose'),
              expires: until(f),
            },
            '已提交申请',
          )
          go('applications', null, 'out')
        },
      )
    }
    if (act === 'application') {
      const a = applications.find((x) => x.id === id)
      const detail = `<div class="row wrap"><h3>${esc(user(a.issuer))}</h3>${status(a.status)}</div>${meta((dsh(a.dsh)?.card.name || '申请方') + ' → ' + (dsh(a.target)?.card.name || '来源 DSH'))}${a.hint ? meta('披露编号 ' + a.hint) : ''}
   <p class="verbatim">${esc(a.purpose || '用途已清理')}</p>${meta(a.caps.map((x) => capabilities[x]).join('、') + ' · 至 ' + when(a.expires))}`
      if (a.status !== 'pending') return show('申请详情', detail)
      if (!mine(a)) return show('申请详情', detail + btn('cancel', '取消申请', '', 'danger', id))
      const choices = visible(ui.state.streams).filter(
        (x) =>
          mine(x) &&
          x.phase === 'active' &&
          x.instance === a.target &&
          (!a.hint || a.hint === x.id),
      )
      if (!choices.length || !me.share)
        return show(
          '审批申请',
          detail +
            note('暂无可以授权的有效披露，不能批准。') +
            btn('deny', '拒绝申请', '', 'danger', id),
        )
      return show(
        '审批申请',
        detail +
          (a.action_only
            ? note('仅确认收到动作申请，不授予执行权限。')
            : select(
                '授权的披露',
                'stream',
                opt('', '选择要授权的对话') + choices.map((x) => opt(x.id, x.title)).join(''),
              ) +
              cap(a.caps, a.caps) +
              field(
                '起始事件序号',
                '<input type="number" name="first" min="1" value="1" required>',
              ) +
              expires(a.expires)),
        a.action_only ? '确认收到' : '批准并授权',
        (f) =>
          modify(
            {
              op: 'approve',
              id,
              stream: a.action_only ? a.hint : f.get('stream'),
              caps: a.action_only ? a.caps : caps(f),
              expires: a.action_only ? +new Date(a.expires) : until(f),
              first: a.action_only ? 1 : +f.get('first'),
            },
            '审批已保存',
          ),
        { footer: btn('deny', '拒绝申请', '', 'danger', id) + '<span class="spacer"></span>' },
      )
    }
    if (act === 'cancel' || act === 'deny')
      return modify({ op: act, id }, act === 'cancel' ? '申请已取消' : '申请已拒绝')
  }
  return dispatch
}
