import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

// Exercise the real optional entry without mounting an account or its vault.
test('managed credentials activate only on demand, mask secrets and never list record payloads', async () => {
  const host = new URL(import.meta.url)
  host.pathname = host.pathname.replace(/\/tests\/credentials.test.mjs$/, '/credentials.js')
  const fixture =
    'data:text/javascript,' +
    encodeURIComponent(`
    export const doc = { refs: {}, records: {} }
    export let active = false
    export const read = () => doc
    export const confirmActive = () => { active = true }
    export const update = change => change(doc)
    export const credentialRef = key => key
    export const parseCredentialKey = key => key
    export const parseCredentialsDocument = JSON.parse
    export const launchEnvironmentOf = () => ({ getFrom() {} })
    export class CredentialProvider {
      notifyUpdated() {}
      notifyRecordUpdated() {}
    }
  `)
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (
        context.parentURL === host.href &&
        (specifier.startsWith('/app/node_modules/@deepseek-ai/') ||
          specifier === '/web/vault-boot.mjs')
      )
        return { url: fixture, shortCircuit: true }
      return next(specifier, context)
    },
  })
  try {
    const { default: Provider } = await import('dsh-plugin-yaoguang-team/credentials')
    const vault = await import(fixture)
    assert.equal(vault.active, false)
    const provider = new Provider({})
    assert.equal(vault.active, true)
    const key = 'example'
    assert.equal((await provider.describe(key)).configured, false)
    await assert.rejects(provider.set(key, ''))
    await provider.set(key, 'synthetic-value-1234')
    assert.equal((await provider.describe(key)).masked, '••••••••1234')
    await provider.unset(key)
    assert.equal(await provider.resolve(key), undefined)
    await provider.modifyRecord(key, () => ({ kind: 'grant', payload: { example: 'private' } }))
    assert.deepEqual(await provider.listRecords(), [{ key, kind: 'grant' }])
    await provider.deleteRecord(key)
    assert.deepEqual(await provider.listRecords(), [])
  } finally {
    hooks.deregister()
  }
})
