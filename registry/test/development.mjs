// Local synthetic workspace. The production gateway and bundle do not load this file.
import { createServer } from 'vite'
import { lab } from './lab.mjs'
import { base } from '../lib/bridge.mjs'
import assert from 'node:assert/strict'

export async function development(smoke) {
  const h = await lab()
  const [alice, bob] = h.users
  let vite
  let browser
  try {
    const org = await h.group(h.users)
    await h.api(alice, { op: 'team', org, name: '算法研究组' })
    await h.bind(alice)
    await h.bind(bob)
    await h.publish(
      bob,
      org,
      [{ kind: 'member', subject: alice.id }],
      ['什么时候复核配送路线？', '建议在明天上午 10 时复核。'],
    )
    vite = await createServer({
      envFile: false,
      server: { host: '127.0.0.1', cors: false, port: smoke ? 0 : 5173 },
      plugins: [
        {
          name: 'isolated-registry',
          configureServer(server) {
            server.middlewares.use((req, res, next) => {
              if (!['api/', 'local/'].some((prefix) => req.url.startsWith(base + prefix)))
                return next()
              const host = '127.0.0.1:' + req.socket.localPort
              if (
                req.headers.host !== host ||
                (req.headers.origin && req.headers.origin !== 'http://' + host)
              )
                return res.writeHead(403).end()
              if (req.headers.origin) req.headers.origin = h.origin
              req.headers.cookie = 'test=' + alice.user
              h.gw.web.emit('request', req, res)
            })
          },
        },
      ],
    })
    await vite.listen()
    const url = 'http://127.0.0.1:' + vite.httpServer.address().port + base
    if (!smoke) {
      console.log('临时 DSH 注册站 · 虚构账号和模拟模型\n' + url + '\nCtrl+C 退出并回收数据库。')
      await new Promise((resolve) => vite.httpServer.once('close', resolve))
      return
    }
    const { chromium } = await import('playwright')
    browser = await chromium.launch({
      channel:
        process.env.CHROME_CHANNEL === 'bundled'
          ? undefined
          : process.env.CHROME_CHANNEL || 'chrome',
    })
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (msg) => {
      if (['warning', 'error'].includes(msg.type())) errors.push(msg.text())
    })
    await page.goto(url)
    await page.locator('article').getByText('建议在明天上午 10 时复核。').waitFor()
    assert.equal(await page.locator('vite-error-overlay').count(), 0)
    assert.equal(
      (await fetch(url + 'api/state', { headers: { origin: 'https://cross-site.invalid' } }))
        .status,
      403,
    )
    assert.deepEqual(errors, [])
    console.log(
      'PASS Vite dev: isolated loopback gateway, typed React entry, live history and cross-origin denial',
    )
  } finally {
    await browser?.close()
    await vite?.close()
    await h.close()
  }
}
