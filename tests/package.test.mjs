import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const require = createRequire(import.meta.url)
const name = 'dsh-plugin-yaoguang-team'

test('the installable DSH Web entry loads without a vault or a second copy of React', async () => {
  const manifest = require(name + '/package.json')
  assert.equal(manifest.name, name)
  assert.equal(manifest.private, true)
  assert.equal(manifest.engines.dsh, '0.3.0-rc.2')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-workspace'))
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'))
  assert.equal(manifest.dependencies, undefined)
  assert.equal(typeof (await import(name)).apply, 'function')
  let registration
  runInNewContext(readFileSync(require.resolve(name + '/client'), 'utf8'), {
    window: {
      __ModuleLoader__: {
        load: (plugin) => {
          registration = plugin
        },
      },
    },
  })
  assert.equal(registration.id, name)
  const plugin = registration.factory((library) => {
    assert.equal(library, 'react')
    return {}
  })
  assert.equal(typeof plugin.apply, 'function')
  assert.ok(plugin.inject.includes('sessions'))
  assert.ok(plugin.inject.includes('uiWorkspace'))
  const patch = readFileSync(new URL('../examples/web.patch.yml', import.meta.url), 'utf8')
  assert.ok(patch.includes('name: ' + name + '\n'))
  assert.doesNotMatch(patch, /credentials|disabled|apiKey/i)
  assert.ok(require.resolve(name + '/credentials').endsWith('credentials.js'))
})
