import { createServer } from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// One ephemeral mailbox per installation. The relay only routes opaque packets.
// A phone capability cannot answer a pending request or displace the owning host.
const digest = (x) => createHash('sha256').update(x).digest('hex')
const encrypted = (p) =>
  typeof p === 'string' && /^[\w-]{8,128}\.\.[\w-]{16}\.[\w-]+\.[\w-]{22}$/.test(p)
export function relay(hostDigest, { multi = false, limit = 128 } = {}) {
  if (!/^[a-f0-9]{64}$/.test(hostDigest)) throw Error('Missing host digest')
  const hosts = new Map(),
    phones = new Map()
  let inflight = 0,
    buffered = 0,
    queued = 0
  const admissions = new Map()
  function end(res, code, data = '') {
    if (!res.destroyed && !res.writableEnded) {
      res.writeHead(code)
      res.end(data)
    }
  }
  function drop(box) {
    hosts.delete(box.host)
    phones.delete(box.receiver)
    if (box.poll) end(box.poll, 204)
    for (const item of box.waiting.values()) end(item.res, 409)
    box.waiting.clear()
  }
  const sweep = setInterval(() => {
    for (const [ip, until] of admissions) if (until.expires <= Date.now()) admissions.delete(ip)
    for (const b of hosts.values()) if (Date.now() - b.seen > 90000) drop(b)
  }, 30000)
  sweep.unref()
  function dispatch(box) {
    if (!box.poll) return
    for (const [id, item] of box.waiting) {
      if (item.sent) continue
      item.sent = true
      const pending = box.poll
      box.poll = null
      end(pending, 200, JSON.stringify({ id, packet: item.packet }))
      return
    }
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    const url = req.url
    if (url === '/health' && req.method === 'GET') return end(res, 200, 'nova-ready')
    const phone = url === '/exchange'
    if (phone && req.headers.origin === 'https://localhost') {
      res.setHeader('Access-Control-Allow-Origin', 'https://localhost')
      res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type')
      res.setHeader('Access-Control-Allow-Methods', 'POST')
      if (req.method === 'OPTIONS') return end(res, 204)
    }
    if (req.method !== 'POST' || (!phone && url !== '/listen' && url !== '/answer')) return end(res, 404)
    const token = req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1]
    if (!token) return end(res, 401)
    const key = digest(token)
    let box = phone ? phones.get(key) : hosts.get(key)
    const legacy = key === hostDigest
    const listener = url === '/listen'
    if (!phone && !legacy && (!multi || req.headers['x-nova-mailbox'] !== '2')) return end(res, 401)
    if (!listener && !box) return end(res, 401)
    if (phone && (Date.now() - box.seen > 45000 || box.waiting.size >= 5)) return end(res, 503)
    if (url === '/answer' && !box.waiting.size) return end(res, 404)
    const max = phone ? 96000 : listener ? 64 : 8 * 1024 * 1024
    if (+req.headers['content-length'] > max) return end(res, 413)
    let size = 0
    try {
      const pieces = []
      for await (const chunk of req) {
        size += chunk.length
        inflight += chunk.length
        if (size > max) return end(res, 413)
        if (inflight + buffered > 14 * 1024 * 1024) return end(res, 503)
        pieces.push(chunk)
      }
      const body = Buffer.concat(pieces).toString('latin1')
      if (listener) {
        if (!/^[a-f0-9]{64}$/.test(body)) return end(res, 400)
        box = hosts.get(key)
        if (phones.has(body) && phones.get(body) !== box) return end(res, 409)
        if (!box || box.receiver !== body) {
          if (!box && !legacy) {
            if (hosts.size >= limit) return end(res, 503)
            const ip =
              req.headers['x-forwarded-for']?.split(',').at(-1).trim() || req.socket.remoteAddress
            const now = Date.now()
            let rate = admissions.get(ip)
            if (!rate || rate.expires < now) {
              rate = { count: 0, expires: now + 60000 }
              admissions.set(ip, rate)
            }
            if (++rate.count > 12) return end(res, 429)
          }
          if (box) drop(box)
          box = { host: key, receiver: body, seen: Date.now(), waiting: new Map(), poll: null }
          hosts.set(key, box)
          phones.set(body, box)
          return end(res, 204)
        }
        if (box.poll) end(box.poll, 204)
        box.seen = Date.now()
        box.poll = res
        const timer = setTimeout(() => end(res, 204), 18000)
        res.once('close', () => {
          clearTimeout(timer)
          if (box.poll === res) box.poll = null
        })
        dispatch(box)
      } else if (phone) {
        if (box !== phones.get(key)) return end(res, 401)
        if (!encrypted(body)) return end(res, 400)
        if (box.waiting.size >= 5 || queued + size > 6 * 1024 * 1024) return end(res, 429)
        queued += size
        const id = randomUUID()
        const timer = setTimeout(() => end(res, 504), 36000)
        res.once('close', () => {
          clearTimeout(timer)
          queued -= size
          box.waiting.delete(id)
        })
        box.waiting.set(id, { packet: body, res, sent: false })
        dispatch(box)
      } else {
        const { id, packet } = JSON.parse(body)
        const item = box.waiting.get(id)
        if (hosts.get(key) !== box || !item?.sent || (packet !== '' && !encrypted(packet)))
          return end(res, 404)
        box.waiting.delete(id)
        buffered += size
        item.res.once('close', () => {
          buffered -= size
        })
        end(item.res, packet ? 200 : 400, packet)
        end(res, 204)
      }
    } catch {
      end(res, 400)
    } finally {
      inflight -= size
    }
  })
  server.once('close', () => clearInterval(sweep))
  server.requestTimeout = 15000
  server.headersTimeout = 10000
  server.maxConnections = multi ? 480 : 40
  return server
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  relay(readFileSync(process.env.NOVA_HOST_DIGEST_FILE || 'host.sha256', 'utf8').trim(), { multi: false }).listen(8798, '127.0.0.1')
}
