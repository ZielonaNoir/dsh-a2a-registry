import { createPrivateKey, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { WebSocket } from 'ws'
import { check, Fault, nonce, parse, proofBytes, randomCode, sha, uuid } from '../lib/protocol.mjs'

export function enrollment(owner, workspace, name, answer, version = '0.3.0-rc.2') {
  const keys = generateKeyPairSync('ed25519')
  return {
    device: randomUUID(),
    instance: randomUUID(),
    owner,
    workspace,
    secret: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    pub: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
    card: { name, protocol: 1, version, harness: 'DeepSeek Harness', answer },
    pair: randomCode(),
    deadline: Date.now() + 295000,
    streams: [],
  }
}
export function dial(url, device) {
  const secret = createPrivateKey(device.secret)
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, {
      perMessageDeflate: false,
      maxPayload: 1024 * 1024,
      handshakeTimeout: 7000,
    })
    let bearer,
      seq = 0,
      waiting,
      handshake = false
    const timeout = setTimeout(() => socket.terminate(), 13000)
    function end() {
      clearTimeout(timeout)
      const err = new Fault('offline', 503)
      if (waiting) {
        clearTimeout(waiting.timer)
        waiting.reject(err)
        waiting = null
      }
      reject(err)
    }
    const channel = (body) =>
      new Promise((resolve, reject) => {
        check(!waiting && bearer && socket.readyState === WebSocket.OPEN, 'offline', 503)
        waiting = { resolve, reject, timer: setTimeout(() => socket.terminate(), 16000) }
        socket.send(JSON.stringify({ v: 1, seq: ++seq, token: bearer, body }))
      })
    channel.active = () => socket.readyState === WebSocket.OPEN
    channel.close = () => socket.close()
    socket.on('close', end)
    socket.on('error', end)
    socket.on('message', (b, binary) => {
      try {
        check(!binary)
        const f = JSON.parse(b)
        check(f.v === 1)
        if (!handshake) {
          check(f.type === 'challenge')
          const p = {
            type: 'prove',
            v: 1,
            device: device.device,
            instance: device.instance,
            card: device.card,
            pub: device.pub,
            expected: device.owner || null,
            pair: device.pair ? sha(device.pair) : null,
          }
          socket.send(
            JSON.stringify({
              ...p,
              signature: sign(null, proofBytes(parse(nonce, f.challenge), p), secret).toString(
                'base64url',
              ),
            }),
          )
          handshake = true
          return
        }
        if (!bearer) {
          clearTimeout(timeout)
          if (f.type === 'pending') {
            resolve(null)
            socket.close()
            return
          }
          if (f.type === 'error') {
            reject(new Fault(f.error, 403))
            socket.close()
            return
          }
          check(f.type === 'ready' && (!device.owner || device.owner === f.owner))
          channel.owner = parse(uuid, f.owner)
          channel.expires = f.expires
          bearer = parse(nonce, f.token)
          resolve(channel)
          return
        }
        check(waiting && f.seq === seq && ['ack', 'error'].includes(f.type))
        clearTimeout(waiting.timer)
        if (f.type === 'ack') waiting.resolve(f.value)
        else waiting.reject(new Fault(f.error, 409))
        waiting = null
      } catch {
        socket.terminate()
      }
    })
  })
}
