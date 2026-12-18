import { chromium } from 'playwright'
import { lab } from './lab.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join, basename, dirname, resolve } from 'node:path'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { journal } from '../device/journal.mjs'
// A disposable native DSH install, a synthetic DSH v4 test session and a local
// proxy only. Never point this fixture at a personal profile or a running DSH.
const bin = process.env.DSH_FIXTURE
const archive = process.env.SYNTHETIC_ARCHIVE
if (process.env.DSH_SCREENSHOTS) fs.mkdirSync(process.env.DSH_SCREENSHOTS, { recursive: true })
const proxy = await import(pathToFileURL(process.env.TEST_PROXY))
const sid = basename(dirname(archive)),
  bytes = fs.readFileSync(archive)
const view = journal(bytes, sid)
assert.equal(view.items[0].text, '原会话历史测试')
const root = fs.mkdtempSync(join(bin, 'disclosure-test-'))
const plugin = join(root, 'node_modules', 'dsh-plugin-yaoguang-team')
fs.mkdirSync(plugin, { recursive: true })
for (const f of ['client.js', 'credentials.js', 'index.js', 'package.json'])
  fs.copyFileSync(join(import.meta.dirname, '../..', f), join(plugin, f))
const patch = join(root, 'patch.yml')
fs.writeFileSync(
  patch,
  '- insert:\n    - id: yaoguang-team\n      name: dsh-plugin-yaoguang-team\n',
)
const dir = join(root, '.dsh', 'sessions', basename(dirname(dirname(archive))), sid)
fs.mkdirSync(dir, { recursive: true })
fs.copyFileSync(archive, join(dir, basename(archive)))
const native = 'http://127.0.0.1:19648',
  base = 'http://127.0.0.1:19649'
const h = await lab(19577)
const [a] = h.users
await h.group()
await h.bind(a)
h.files[a.key + sid] = () => bytes
const dsh = spawn(
  join(bin, 'node_modules/node-win-x64/bin/node.exe'),
  [
    join(bin, 'node_modules/@deepseek-ai/dsh/lib/bin.js'),
    'web',
    '--patch',
    patch,
    '--host',
    '127.0.0.1',
    '--port',
    '19648',
    '--no-open',
    '--public-url',
    base + '/lianyin/',
    '--trusted-host',
    '127.0.0.1:19649',
  ],
  {
    cwd: root,
    windowsHide: true,
    env: {
      SystemRoot: process.env.SystemRoot,
      Path: process.env.Path,
      TEMP: process.env.TEMP,
      USERPROFILE: root,
      HOME: root,
      DSH_HOME: join(root, '.dsh'),
      DSH_TELEMETRY_DISABLED: '1',
    },
  },
)
let cookie, web, p
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('DSH fixture did not start')), 18000)
    dsh.once('exit', () => {
      clearTimeout(timer)
      reject(Error('DSH exited'))
    })
    for (const stream of [dsh.stdout, dsh.stderr])
      stream.on('data', async (b) => {
        const t = String(b).match(/[?&]token=([\w.-]+)/)?.[1]
        if (!t) return
        const r = await fetch(native + '/?token=' + t, { redirect: 'manual' })
        cookie = r.headers
          .getSetCookie()
          .find((x) => x.startsWith('dsh-auth-'))
          ?.split(';')[0]
        clearTimeout(timer)
        resolve()
      })
  })
  assert.ok(cookie)
  web = proxy.gateway((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(
        '<body style="margin:0"><iframe src="/lianyin/" width="100%" height="100%" style="border:none"></iframe><script>window.onmessage=e=>{if(e.origin===location.origin&&e.data.type==="yg-plugin-ready")e.source.postMessage({type:"yg-inbox",share:true,enabled:true,models:false,rooms:[]},location.origin)}</script>',
      )
      return
    }
    if (req.url.startsWith('/dsh-registry/')) {
      if (req.headers.origin) req.headers.origin = h.origin
      if (req.headers['x-dsh-registry'])
        return {
          port: 19577,
          headers: { cookie: 'test=alice', 'x-dsh-registry': '1', host: '127.0.0.1:19577' },
        }
      return { port: 19577, headers: { cookie: 'test=alice', host: '127.0.0.1:19577' } }
    }
    if (!req.url.startsWith('/lianyin/')) return 404
    const host = '127.0.0.1:19648'
    if (req.headers.origin) req.headers.origin = native
    return { port: 19648, path: req.url.slice(8), headers: { cookie, host } }
  })
  web.listen(19649, '127.0.0.1')
  await once(web, 'listening')
  p = await browser.newPage({ viewport: { width: 1512, height: 968 }, locale: 'zh-CN' })
  const errs = []
  p.on('pageerror', (e) => errs.push(e.message.slice(0, 100)))
  p.setDefaultTimeout(9000)
  await p.goto(base)
  const frame = p.frameLocator('iframe').first()
  // Each fixture has a fresh profile. Wait for first-run loading before dismissing the preview.
  await frame.getByText('预览版说明', { exact: true }).first().waitFor({ timeout: 18000 })
  await frame.getByText('继续', { exact: true }).first().click()
  await frame
    .getByText('开始使用', { exact: true })
    .first()
    .click({ timeout: 5000 })
    .catch(() => {})
  await p.keyboard.press('Escape')
  await frame
    .getByText('选择工作区', { exact: true })
    .first()
    .click({ timeout: 3000 })
    .catch(() => {})
  await p.keyboard.press('Escape')
  await frame.getByText('DSH 注册站', { exact: true }).first().waitFor()
  const row = frame.locator('[data-row-key="session:' + sid + '"]')
  await row.hover()
  await row.locator('button.yg-disclose:visible').waitFor()
  const capture = async (name) => {
    if (process.env.DSH_SCREENSHOTS)
      await p.screenshot({ path: join(process.env.DSH_SCREENSHOTS, name + '.png') })
  }
  await capture('native')
  assert.equal((await h.api(a)).streams.length, 0)
  await row.locator('button.yg-disclose:visible').first().click()
  const panel = frame.frameLocator('iframe[title="DSH 注册站"]')
  await panel
    .locator('dialog[open]')
    .getByText('原会话历史测试', { exact: false })
    .first()
    .waitFor()
  await capture('native-modal')
  assert.equal((await h.api(a)).streams.length, 0)
  assert.deepEqual(errs, [])
  console.log('PASS native DSH private row → registry preview, no publication on preview')
} catch (e) {
  if (p) {
    console.log(
      'Native frame states',
      await Promise.all(
        p.frames().map(async (f) =>
          (
            await f
              .locator('body')
              .innerText({ timeout: 800 })
              .catch(() => '-')
          ).slice(0, 280),
        ),
      ),
    )
  }
  if (process.env.DSH_SCREENSHOTS && p)
    await p.screenshot({ path: join(process.env.DSH_SCREENSHOTS, 'native-failed.png') })
  throw e
} finally {
  await browser.close()
  web?.close()
  dsh.kill()
  await h.close()
}
