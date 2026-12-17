// Native ctx.credentials provider, loaded only inside the user's DSH process.
import {
  CredentialProvider,
  credentialRef,
  parseCredentialKey,
} from '/app/node_modules/@deepseek-ai/dsh-credentials/lib/index.js'
import { parseCredentialsDocument } from '/app/node_modules/@deepseek-ai/dsh-credentials-local/lib/index.js'
import { launchEnvironmentOf } from '/app/node_modules/@deepseek-ai/dsh-launch-environment/lib/index.js'
import { read, update, confirmActive } from '/web/vault-boot.mjs'

const lookup = (obj, name) => (Object.hasOwn(obj, name) ? obj[name] : undefined)

export default class EncryptedCredentials extends CredentialProvider {
  constructor(ctx) {
    super(ctx)
    confirmActive()
  }

  async resolve(ref) {
    const value = lookup(read().refs, credentialRef(ref))
    if (value !== undefined) return { value, source: 'file' }
    const environment = launchEnvironmentOf(this.ctx)
    for (const layer of ['process', 'project-env', 'user-env']) {
      const fallback = environment.getFrom(ref, [layer])
      if (fallback?.value)
        return { value: fallback.value, source: layer === 'process' ? 'env' : layer }
    }
  }

  async describe(ref) {
    const found = await this.resolve(ref)
    if (!found) return { configured: false, writable: true }
    const result = { configured: true, writable: true, source: found.source }
    if (found.source === 'file')
      result.masked = '••••••••' + (found.value.length >= 16 ? found.value.slice(-4) : '')
    return result
  }

  async set(ref, value) {
    credentialRef(ref)
    if (typeof value !== 'string' || !value) throw Error('Empty credential')
    await update((doc) => {
      doc.refs = { ...doc.refs, [ref]: value }
      return { changed: true }
    })
    this.notifyUpdated(ref)
  }

  async unset(ref) {
    credentialRef(ref)
    const result = await update((doc) => {
      const changed = Object.hasOwn(doc.refs, ref)
      delete doc.refs[ref]
      return { changed }
    })
    if (result.changed) this.notifyUpdated(ref)
  }

  async readRecord(key) {
    return lookup(read().records, parseCredentialKey(key))
  }

  async describeRecord(key) {
    const record = await this.readRecord(key)
    return record
      ? { configured: true, kind: record.kind, writable: true }
      : { configured: false, writable: true }
  }

  async listRecords() {
    return Object.entries(read().records).map(([key, { kind }]) => ({
      key: parseCredentialKey(key),
      kind,
    }))
  }

  async modifyRecord(key, mutate) {
    parseCredentialKey(key)
    const result = await update(async (doc) => {
      const current = lookup(doc.records, key)
      const value = await mutate(current)
      if (value === undefined) return { value: current, changed: false }
      doc.records[key] = value
      // Use upstream's schema validation for grant and api-key records.
      parseCredentialsDocument(JSON.stringify(doc), 'encrypted store')
      return { value, changed: true }
    })
    if (result.changed) this.notifyRecordUpdated(key)
    return result.value
  }

  async deleteRecord(key) {
    parseCredentialKey(key)
    const result = await update((doc) => {
      const changed = Object.hasOwn(doc.records, key)
      delete doc.records[key]
      return { changed }
    })
    if (result.changed) this.notifyRecordUpdated(key)
  }
}
