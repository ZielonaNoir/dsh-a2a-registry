import { createPublicKey, verify } from 'node:crypto'
import { WebSocketServer, WebSocket } from 'ws'
import {
  check,
  proofBytes,
  proofSchema,
  safe,
  token,
  eq,
  parse,
  frame,
  Fault,
} from './protocol.mjs'
import { limiter, socketPath, input } from './bridge.mjs'
import { instance, upload } from './store.mjs'
import { deliver } from './broker.mjs'

async function prove(db, challenge, p) {
  const key = createPublicKey({ key: Buffer.from(p.pub, 'base64url'), type: 'spki', format: 'der' })
  check(
    key.asymmetricKeyType === 'ed25519' &&
      verify(null, proofBytes(challenge, p), key, Buffer.from(p.signature, 'base64url')),
  )
  safe(p.card.name)
  return db.tx(null, async (t) => {
    const lookup = () =>
      t.one(
        'SELECT d.owner,d.pub,d.revoked,i.revoked AS disabled,i.device,i.card,u.blocked FROM instances i JOIN devices d ON i.device=d.id JOIN people u ON u.id=d.owner WHERE i.id=$1',
        p.instance,
      )
    const authorize = (r) => {
      check(r.device === p.device && eq(r.pub, p.pub) && (!p.expected || r.owner === p.expected))
      check(!r.revoked && !r.disabled, 'revoked', 410)
      check(!r.blocked, 'inactive')
      check(!p.card.answer || r.card.answer)
      return { owner: r.owner, id: p.instance }
    }
    const current = await lookup()
    if (current) return authorize(current)
    check(p.pair, 'revoked', 410)
    const d = await t.one('SELECT * FROM devices WHERE id=$1', p.device)
    if (d) check(!d.revoked && eq(d.pub, p.pub) && d.owner === p.expected, 'revoked', 410)
    const created = await t.one(
      "INSERT INTO pending(digest,device,instance,pub,expected,card,expires) VALUES($1,$2,$3,$4,$5,$6,now()+interval '5 minutes') ON CONFLICT(instance) DO UPDATE SET digest=excluded.digest,card=excluded.card,expires=CASE WHEN pending.digest=excluded.digest THEN pending.expires ELSE excluded.expires END WHERE pending.device=excluded.device AND pending.pub=excluded.pub AND pending.expected IS NOT DISTINCT FROM excluded.expected RETURNING expires",
      p.pair,
      p.device,
      p.instance,
      p.pub,
      p.expected,
      p.card,
    )
    check(created, 'conflict', 409)
    // A bind can commit while this upsert waits on its DELETE. Recheck while we
    // own the pending row so a reconnect cannot revive the one-time code.
    const bound = await lookup()
    if (bound) {
      await t.q('DELETE FROM pending WHERE instance=$1', p.instance)
      return authorize(bound)
    }
    return { expires: created.expires }
  })
}
export function devices(server, db, access) {
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 1024 * 1024,
    perMessageDeflate: false,
  })
  const connected = new Map(),
    rate = limiter()
  server.on('upgrade', (req, client, head) => {
    if (req.url !== socketPath || req.headers.origin || req.headers.cookie) return client.destroy()
    sockets.handleUpgrade(req, client, head, (socket) => {
      const challenge = token()
      let who,
        bearer,
        seq = 0,
        working = false,
        deadline = Date.now() + 10000
      const send = (value) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value))
      }
      send({ v: 1, type: 'challenge', challenge })
      const timeout = setInterval(() => {
        if (Date.now() > deadline) socket.close(4001, 'expired')
      }, 3000).unref()
      socket.on('error', () => socket.terminate())
      socket.on('close', () => {
        clearInterval(timeout)
        if (!who || connected.get(who.id) !== socket) return
        connected.delete(who.id)
        db.tx(who.owner, (t) => t.q('UPDATE instances SET online=false WHERE id=$1', who.id)).catch(
          () => {},
        )
      })
      socket.on('message', async (data, binary) => {
        if (binary || working || Date.now() > deadline) return socket.close(4000)
        working = true
        try {
          if (!who) {
            const p = parse(proofSchema, input(data))
            const auth = await prove(db, challenge, p)
            if (!auth.id) {
              send({ v: 1, type: 'pending', expires: auth.expires })
              return socket.close(1000)
            }
            access(auth.owner)
            who = auth
            bearer = token()
            await db.tx(who.owner, (t) =>
              t.q('UPDATE instances SET last_seen=now(),online=true WHERE id=$1', who.id),
            )
            if (socket.readyState !== WebSocket.OPEN) return
            connected.get(who.id)?.close(4002)
            connected.set(who.id, socket)
            deadline = Date.now() + 15 * 60000
            send({ v: 1, type: 'ready', token: bearer, expires: deadline, owner: who.owner })
            return
          }
          const f = parse(frame, input(data))
          check(eq(f.token, bearer) && f.seq === seq + 1 && connected.get(who.id) === socket)
          seq++
          rate(who.id, 480)
          const share = access(who.owner)
          const b = f.body
          const value =
            b.type === 'receive' || b.type === 'result'
              ? await deliver(db, who, b)
              : await db.tx(who.owner, async (t) => {
                  if (b.type === 'heartbeat') {
                    await instance(t, who.id)
                    await t.q(
                      'UPDATE instances SET last_seen=now(),online=true WHERE id=$1',
                      who.id,
                    )
                    return { share }
                  }
                  check(share, 'inactive')
                  return upload(t, who.id, b)
                })
          send({ v: 1, type: 'ack', seq, value })
        } catch (e) {
          const error =
            e instanceof Fault ? e.message : e.code === '23505' ? 'conflict' : 'unavailable'
          if (!(e instanceof Fault))
            console.error('device operation', String(e.code || e.name).slice(0, 20))
          send({ v: 1, type: 'error', seq, error })
          if (!who || ['invalid', 'denied', 'inactive', 'revoked', 'limited'].includes(error))
            socket.close(4003)
        } finally {
          working = false
        }
      })
    })
  })
  const monitor = setInterval(async () => {
    if (!connected.size) return
    try {
      const active = await db.tx(null, (t) =>
        t.q(
          "SELECT i.id,d.owner FROM devices d JOIN instances i ON d.id=i.device WHERE d.revoked IS NULL AND i.revoked IS NULL AND i.id=ANY($1::uuid[]) AND i.last_seen>now()-interval '45 seconds'",
          [...connected.keys()],
        ),
      )
      for (const [id, s] of connected) {
        try {
          access(check(active.find((r) => r.id === id)).owner)
        } catch {
          s.close(4003)
        }
      }
    } catch {
      for (const s of connected.values()) s.close(4003)
    }
  }, 5000).unref()
  return () => {
    clearInterval(monitor)
    for (const c of sockets.clients) c.terminate()
    sockets.close()
  }
}
