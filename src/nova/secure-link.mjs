import { EncryptJWT, jwtDecrypt, base64url } from 'jose'
export const endpoint = typeof window==='undefined' ? process.env.NOVA_COMMUNITY_RELAY || 'https://relay.invalid' : 'https://relay.invalid'
export const secret = () => base64url.encode(crypto.getRandomValues(new Uint8Array(32)))
export const valid = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)

export async function seal(key, audience, id, body) {
  return new EncryptJWT({ body })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: 'JWT' })
    .setIssuedAt()
    .setExpirationTime('90s')
    .setAudience(audience)
    .setJti(id)
    .encrypt(base64url.decode(key))
}
export async function open(key, audience, packet) {
  const { payload } = await jwtDecrypt(packet, base64url.decode(key), {
    keyManagementAlgorithms: ['dir'],
    contentEncryptionAlgorithms: ['A256GCM'],
    audience,
    requiredClaims: ['exp', 'iat', 'jti'],
    maxTokenAge: '90s',
    clockTolerance: 10,
  })
  if (
    typeof payload.jti !== 'string' ||
    payload.jti.length !== 36 ||
    !payload.body ||
    typeof payload.body !== 'object'
  )
    throw Error('Invalid message')
  return { id: payload.jti, body: payload.body }
}
export async function exchange({ access, key, relay }, body, base = relay || endpoint) {
  const id = crypto.randomUUID()
  const packet = await seal(key, 'nova-computer', id, body)
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 40000)
  try {
    const response = await fetch(base + '/exchange', {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'text/plain' },
      body: packet,
      signal: abort.signal,
    })
    if ([401, 409].includes(response.status)) throw Error('请在电脑上确认绑定状态，正在自动重试')
    if (response.status === 400) throw Error('消息验证失败，请检查手机和电脑时间')
    if (!response.ok) throw Error('电脑暂时离线，请检查 NOVA 外网连接')
    const reply = await open(key, 'nova-phone', await response.text())
    if (reply.id !== id) throw Error('回复与请求不匹配')
    return reply.body
  } catch (e) {
    if (e.name === 'TypeError' || e.name === 'AbortError')
      throw Error('外网连接中断，请检查网络和电脑端 NOVA')
    throw e
  } finally {
    clearTimeout(timer)
  }
}
