import { chromium } from 'playwright'
import { lab, sample, eventually } from './lab.mjs'
import { mkdirSync } from 'node:fs'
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
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  return p
}
const click = (p, name) => p.getByRole('button', { name, exact: true }).first().click()
const capture = async (p, name) => {
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  if (folder) {
    mkdirSync(folder, { recursive: true })
    await p.screenshot({ path: join(folder, name + '.png') })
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
  await capture(p, 'members')
  await p.getByLabel('搜索成员').fill(b.name)
  assert.equal(await p.locator('.member-grid:not(.table-head)').count(), 1)
  await p.getByLabel('搜索成员').fill('')
  await p.getByLabel('筛选角色').selectOption('admin')
  assert.equal(await p.locator('.member-grid:not(.table-head)').count(), 1)
  await click(p, '邀请成员')
  await click(p, '生成邀请码')
  await p.locator('.pair-code').waitFor()
  await click(p, '关闭')
  step = 'settings'
  await p.locator('#sidebar [data-id=settings]').click()
  await p.locator('#org-name').fill('研发中心 · 上海')
  await click(p, '保存')
  await p.locator('#org-select').getByText('研发中心 · 上海').waitFor()
  await p.mouse.move(1030, 830)
  await capture(p, 'settings')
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
  await p.locator('#sidebar [data-id=streams]').click()
  await click(p, '我的披露')
  await click(p, '管理披露')
  await click(p, '撤回披露')
  await click(p, '确认撤销')
  await bp.getByText('还没有收到披露').waitFor()
  await h.api(b, { op: 'view', id: shared.id }, 403)
  assert.equal(await bp.locator('article').getByText(msgs[0]).count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'PASS browser: organization, account, permissions, signed binding, preview, exclusions, source branch, increment, revoke, 390/1440',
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
