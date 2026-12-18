import { chromium } from 'playwright'
import { lab, sample, eventually } from './lab.mjs'
import { mkdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const folder = process.env.DSH_SCREENSHOTS
const h = await lab()
const browser = await chromium
  .launch({
    channel:
      process.env.CHROME_CHANNEL === 'bundled' ? undefined : process.env.CHROME_CHANNEL || 'chrome',
    headless: true,
  })
  .catch(async (e) => {
    await h.close()
    throw e
  })
const errors = []
const page = async (u) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 920 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Hong_Kong',
  })
  await context.addCookies([{ name: 'test', value: u.user, url: h.origin }])
  const p = await context.newPage()
  p.setDefaultTimeout(10500)
  p.on('pageerror', (err) => errors.push(err.message))
  p.on('console', (msg) => {
    if (['error', 'warning'].includes(msg.type()))
      errors.push(msg.type() + ' ' + msg.text() + ' ' + msg.location().url)
  })
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  return p
}
const click = (p, name) => p.getByRole('button', { name, exact: true }).first().click()
const capture = async (p, name) => {
  assert.equal(p.url(), h.endpoint)
  assert.equal(await p.title(), 'DSH 注册站 · 摇光')
  assert(await p.locator('main').isVisible())
  assert.equal(await p.locator('vite-error-overlay').count(), 0)
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  if (folder) {
    mkdirSync(folder, { recursive: true })
    await p.screenshot({ path: join(folder, name + '.png'), animations: 'disabled' })
  }
}
let step = 'setup'
let p, bp
try {
  const [a, b, c, d] = h.users
  const org = await h.group(h.users)
  await h.api(a, { op: 'team', org, name: '算法研究组' })
  const team = (await h.api(a)).teams[0]
  for (const member of [a, b])
    await h.api(a, { op: 'seat', org, team: team.id, uid: member.id, active: true })
  await h.api(a, { op: 'role', org, uid: c.id, role: 'admin' })
  await h.api(a, { op: 'role', org, uid: d.id, role: 'guest' })
  p = await page(a)
  bp = await page(b)
  await p.goto(h.endpoint)
  step = 'members'
  await click(p, '组织与团队')
  await p.locator('.member-grid').first().waitFor()
  await p.mouse.move(1150, 690)
  await eventually(async () => (await p.locator('#sidebar').boundingBox()).width === 58)
  await capture(p, 'members')
  await p.locator('#sidebar').hover()
  await eventually(async () => (await p.locator('#sidebar').boundingBox()).width === 230)
  await capture(p, 'navigation')
  await p.mouse.move(1150, 690)
  await p.getByLabel('搜索成员').fill(b.name)
  assert.equal(await p.locator('.member-grid:not(.table-head)').count(), 1)
  await p.getByLabel('搜索成员').fill('')
  await p.getByLabel('筛选角色').selectOption('admin')
  assert.equal(await p.locator('.member-grid:not(.table-head)').count(), 1)
  await click(p, '邀请成员')
  await click(p, '生成邀请码')
  await p.locator('.pair-code').waitFor()
  await click(p, '关闭')
  step = 'concurrent team edits'
  await click(p, '团队')
  await click(p, '管理成员')
  const checkbox = (user) => p.getByRole('dialog').getByRole('checkbox', { name: user.name })
  await checkbox(c).check()
  await h.api(a, { op: 'seat', org, team: team.id, uid: d.id, active: true })
  await eventually(() => checkbox(d).isChecked())
  assert(await checkbox(c).isChecked())
  await click(p, '保存成员')
  await p.locator('dialog').waitFor({ state: 'detached' })
  assert.deepEqual(new Set((await h.api(a)).teams[0].users), new Set(h.users.map((u) => u.id)))
  step = 'settings'
  await p.locator('#sidebar [data-id=settings]').click()
  await p.locator('#org-name').fill('研发中心 · 上海')
  await h.api(a, { op: 'team', org, name: '产品组' })
  await p.getByText('4 位成员 · 2 个团队').waitFor()
  assert.equal(await p.locator('#org-name').inputValue(), '研发中心 · 上海')
  assert.equal(await p.evaluate(() => document.activeElement.id), 'org-name')
  await click(p, '保存')
  await p.locator('#org-select').getByText('研发中心 · 上海').waitFor()
  await p.mouse.move(1030, 830)
  await capture(p, 'settings')
  await click(p, '固定导航')
  await p.setViewportSize({ width: 1024, height: 768 })
  await p.mouse.move(812, 620)
  await capture(p, 'settings-tablet')
  await p.setViewportSize({ width: 1440, height: 920 })
  await click(p, '取消固定')
  await p.mouse.move(1050, 735)
  await click(p, '账号菜单')
  await click(p, '账号设置')
  await p.getByRole('switch', { name: '紧凑列表' }).click()
  await p.getByRole('switch', { name: '紧凑列表', checked: true }).waitFor()
  await capture(p, 'account')
  await p.locator('#org-select').click()
  await p.getByLabel('搜索组织').fill('上海')
  await capture(p, 'organization')
  await p.keyboard.press('Escape')
  await p.keyboard.press('Control+k')
  await p.locator('#query').fill('审计')
  await capture(p, 'command')
  await p.keyboard.press('Enter')
  await p.locator('h1').getByText('审计记录').waitFor()
  step = 'local binding'
  await click(p, '我的 DSH')
  await click(p, '绑定 DSH')
  await click(p, '绑定本机 DSH')
  await p.locator('[name=answer]').check()
  await click(p, '生成绑定码')
  await click(p, '确认绑定')
  await eventually(async () => (await h.device(a, { op: 'status' })).bound)
  await h.bind(b)
  step = 'publish'
  const session = 'session-' + randomUUID()
  const msgs = [
    '今天的配送路线有哪些需要改进的地方？',
    '整体准时率为 98.4%。周五晚高峰时段出现了两次延迟，建议提前准备备用路线。',
    '不要披露这句话',
    '我不会在分支看见前一条。',
    '应该何时复查？',
    '建议明天上午 10 点核对调整结果。',
  ]
  h.files[a.key + session] = () => sample(session, msgs)
  await p.goto('about:blank')
  await p.goto(h.endpoint + '#disclose=' + session)
  await p.locator('[name=exclude]').first().waitFor()
  await p.locator('[name=exclude]').nth(2).check()
  await p.locator('[name=title]').fill('小组周会 · 披露记录')
  await p.locator('[name=targets]').first().waitFor()
  await p.locator('[value="member:' + b.id + '"]').check()
  const attachment = '复查项目清单\r\n1. 晚高峰路线\r\n'
  await p.locator('[name=files]').setInputFiles({
    name: 'schedule.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(attachment),
  })
  await p.locator('[value="attachment.download"]').check()
  await p.locator('[name=answer]').check()
  await p.locator('[name=confirm]').check()
  await capture(p, 'publish')
  await click(p, '确认并开始同步')
  await eventually(async () => (await h.api(b)).streams.length)
  const shared = (await h.api(b)).streams[0]
  await bp.goto(h.endpoint)
  await bp.locator('article').getByText(msgs[0]).waitFor()
  assert.equal(await bp.getByText(msgs[2]).count(), 0)
  await capture(bp, 'transcript')
  const downloading = bp.waitForEvent('download')
  await click(bp, '下载')
  const file = await downloading
  assert.equal(file.suggestedFilename(), 'schedule.txt')
  assert.equal(readFileSync(await file.path(), 'utf8'), attachment)
  step = 'branch'
  await click(bp, '询问来源 DSH')
  await bp.locator('[name=question]').fill('请核实复查时间。')
  await click(bp, '发送')
  await bp.locator('article').getByText('分支已收到历史。建议在 10 时复核。').waitFor()
  await capture(bp, 'branch')
  await click(bp, '披露对话')
  msgs.push('新的增量问答', '已收到')
  await bp.locator('article').getByText('新的增量问答').waitFor()
  assert.equal(h.calls.length, 1)
  assert(!JSON.stringify(h.calls).includes(msgs[2]))
  step = 'snapshot and own DSH'
  await click(bp, 'A2A 分支')
  await click(bp, '更新到最新授权上下文')
  await click(bp, '更新')
  await bp.locator('dialog').waitFor({ state: 'detached' })
  await bp.locator('article summary').click()
  await bp.locator('article').getByText('新的增量问答').waitFor()
  await click(bp, '披露对话')
  await click(bp, '交给我的 DSH')
  await bp.locator('[name=question]').fill('请用自己的 DSH 复核。')
  await click(bp, '发送')
  await bp.locator('article').getByText('请用自己的 DSH 复核。').waitFor()
  await bp.locator('article').getByText('分支已收到历史。建议在 10 时复核。').waitFor()
  assert.equal(h.calls.length, 2)
  assert(!JSON.stringify(h.calls).includes(msgs[2]))
  await click(bp, '披露对话')
  await bp.locator('article').getByText('已收到', { exact: true }).waitFor()
  step = 'mobile'
  await bp.setViewportSize({ width: 390, height: 844 })
  await bp.locator('#rows button').first().click()
  await bp.locator('article').getByText('已收到').waitFor()
  await capture(bp, 'mobile')
  await click(bp, '返回列表')
  await click(bp, '切换菜单')
  await click(bp, '组织与团队')
  await bp.mouse.move(360, 680)
  await capture(bp, 'mobile-members')
  await bp.setViewportSize({ width: 1440, height: 920 })
  await click(bp, '披露对话')
  await bp.locator('article').getByText('已收到').waitFor()
  step = 'revoke'
  // Hold an already authorized response across revocation. The open dialog
  // must be destroyed and releasing the old response cannot repaint history.
  await click(bp, '询问来源 DSH')
  await bp.locator('[name=question]').fill('此问题不能再发送')
  const release = Promise.withResolvers()
  let held = false,
    completed = false
  await bp.route('**/api/command', async (route) => {
    if (route.request().postDataJSON().op !== 'view') return route.continue()
    const response = await route.fetch()
    held = response.ok()
    await release.promise
    try {
      await route.fulfill({ response })
    } catch {
      // Fetch was aborted by unmounting the transcript.
    } finally {
      completed = true
    }
  })
  msgs.push('撤权前的延迟消息', '不可在撤权后显示')
  await eventually(() => held)
  await p.locator('#sidebar [data-id=streams]').click()
  await click(p, '我的披露')
  await click(p, '管理披露')
  await click(p, '撤回披露')
  await click(p, '确认撤销')
  await bp.getByText('还没有收到披露').waitFor()
  await bp.locator('dialog').waitFor({ state: 'detached' })
  release.resolve()
  await eventually(() => completed)
  await h.api(b, { op: 'view', id: shared.id }, 403)
  assert((await h.api(b)).branches.every((branch) => branch.frozen))
  assert.equal(await bp.locator('article').getByText(msgs[0]).count(), 0)
  assert.equal(await bp.getByText('不可在撤权后显示').count(), 0)
  await capture(bp, 'revoked')
  step = 'lost membership during an invitation'
  const other = await h.api(b, { op: 'createOrg', name: '独立组织' })
  await h.api(a, { op: 'role', org, uid: b.id, role: 'admin' })
  await click(bp, '组织与团队')
  await click(bp, '邀请成员')
  await bp.getByRole('dialog').waitFor()
  await h.api(a, { op: 'remove', org, uid: b.id })
  await bp.locator('#org-select').getByText('独立组织').waitFor()
  await bp.locator('dialog').waitFor({ state: 'detached' })
  assert.deepEqual(
    (await h.api(b)).orgs.map((o) => o.id),
    [other.id],
  )
  assert.deepEqual(errors, [])
  console.log(
    'PASS browser: members, live edits, account, shortcuts, binding, preview, exclusions, attachment, both branch modes, snapshot, sync, delayed revoke, org removal, 390/1024/1440, no console warnings or errors',
  )
} catch (e) {
  console.error('browser failed:', step, errors.slice(0, 4))
  for (const [i, current] of [p, bp].entries())
    if (current) {
      console.error(i, (await current.locator('body').innerText()).slice(-300))
      if (folder) await current.screenshot({ path: join(folder, 'failed-' + i + '.png') })
    }
  throw e
} finally {
  await browser.close()
  await h.close()
}
