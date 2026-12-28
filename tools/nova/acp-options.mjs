// Only controls the connected agent actually advertised may be changed.
function text(value, max = 160) {
  return typeof value === 'string' && value.length <= max && !/[\u0000-\u001f]/u.test(value) ? value : ''
}
export function controls(reply) {
  const out = []
  for (const o of Array.isArray(reply?.configOptions) ? reply.configOptions : []) {
    if (o.type !== 'select' || !text(o.id) || !Array.isArray(o.options)) continue
    const key =
      o.category === 'model' || o.id === 'model'
        ? 'model'
        : o.category === 'thought_level' ||
            ['reasoning_effort', 'reasoning-effort', 'reasoningEffort', 'thinking'].includes(o.id)
          ? 'effort'
          : null
    if (!key || out.some((x) => x.key === key)) continue
    const options = o.options
      .flatMap((x) => (Array.isArray(x.options) ? x.options : [x]))
      .filter((x) => text(x.value, 300))
      .slice(0, 150)
      .map((x) => ({ id: x.value, name: text(x.name) || x.value }))
    if (options.length && text(o.currentValue, 300))
      out.push({ key, configId: o.id, current: o.currentValue, options })
  }
  const m = reply?.models
  if (
    !out.some((x) => x.key === 'model') &&
    text(m?.currentModelId, 300) &&
    Array.isArray(m.availableModels)
  ) {
    const options = m.availableModels
      .filter((x) => text(x.modelId, 300))
      .slice(0, 150)
      .map((x) => ({ id: x.modelId, name: text(x.name) || x.modelId }))
    if (options.length) out.unshift({ key: 'model', current: m.currentModelId, options })
  }
  return out
}
export async function changeControl(live, rpc, body, valid) {
  const o = live.controls?.find((x) => x.key === body.key)
  if (!o || body.before !== o.current || !o.options.some((x) => x.id === body.value))
    throw Error('模型选项已变化，请刷新会话')
  if (live.running) throw Error('任务进行中，请结束后再切换')
  if (!valid()) throw Error('授权已失效')
  if (o.configId) {
    const reply = await rpc.call('session/set_config_option', {
      sessionId: live.id,
      configId: o.configId,
      value: body.value,
    })
    if (!valid()) throw Error('授权已失效')
    if (reply?.configOptions) live.controls = controls(reply)
  } else {
    await rpc.call('session/set_model', { sessionId: live.id, modelId: body.value })
    if (!valid()) throw Error('授权已失效')
    o.current = body.value
  }
  if (live.controls.find((x) => x.key === body.key)?.current !== body.value)
    throw Error('智能体未确认切换，请重新打开会话')
}
