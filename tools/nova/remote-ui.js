const $ = (id) => document.getElementById(id)
let token,
  stopped = false
async function post(path) {
  const response = await fetch('/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Control': token || '' },
    body: '{}',
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.error || '请求失败')
  return result
}
function hide(text, detail) {
  $('qr').hidden = true
  $('qr').removeAttribute('src')
  $('message').hidden = false
  $('message').textContent = text
  $('status').textContent = detail
}

async function poll() {
  try {
    const s = await post('status')
    if (stopped) return
    token = s.token
    if (s.starting) {
      $('title').textContent = 'NOVA 正在准备连接'
      hide('等待连接', s.message)
      for (const name of ['codex', 'renew', 'end']) $(name).hidden = true
      $('codexHint').textContent = '服务会自动重试。'
      setTimeout(poll, 2000)
      return
    }
    $('title').textContent = s.restoring
      ? '正在恢复会话…'
      : s.standby
        ? '准备就绪 · 绑定后自动重连'
        : s.online
          ? s.lastPhoneRequest
            ? '电脑在线 · 手机上次请求 ' + new Date(s.lastPhoneRequest).toLocaleTimeString()
            : '电脑在线 · 等待手机连接'
          : '正在连接中转服务…'
    $('renew').hidden = s.paired || !!s.qr || s.restoring
    $('end').hidden = !s.paired
    if (!$('download').src) $('download').src = s.downloadQR
    if (s.paired) {
      const alerts = s.alerts
      const detail =
        alerts?.test === 'acknowledged'
          ? '手机应用已接收测试消息，请查看锁屏通知'
          : alerts?.test === 'pending'
            ? '测试消息已发出，等待手机接收'
            : alerts?.subscribed
              ? '后台任务通知已连接'
              : '请在手机「设置 → 任务提醒」开启后台任务通知'
      hide('✓ 设备已绑定', detail)
    } else if (s.standby) hide('等待绑定手机', '生成绑定码将切换到新版，旧版连接会断开')
    else if (!s.online) hide('正在连接…', '连接恢复后自动更新')
    else if (s.qr) {
      $('qr').hidden = false
      $('message').hidden = true
      if ($('qr').src !== s.qr) $('qr').src = s.qr
      $('status').textContent =
        '一次性绑定码 · ' + Math.max(0, Math.ceil((s.expires - Date.now()) / 1000)) + ' 秒有效'
    } else hide(s.expires ? '绑定码已过期' : '等待首次绑定', '手机安装完成后，点击下方按钮')
    const ref = s.disconnectRefs?.codex
    $('codex').hidden = !s.paired
    $('codex').disabled = s.restoring || (!ref && !s.codexReady)
    $('codex').textContent = ref ? '断开 Codex' : '授权使用 Codex'
    $('codexHint').textContent = ref
      ? 'Codex 已授权。断开不会删除电脑上的历史记录。'
      : '绑定后可授权电脑上的 Codex。'
    $('codex').onclick = async () => {
      if (
        !confirm(
          ref
            ? '撤销手机对 Codex 会话的访问？正在处理的任务可能中断。'
            : '允许手机访问全部未归档会话、浏览电脑文件夹、新建和管理项目与会话、发送附件、接管任务并审批命令及文件权限？',
        )
      )
        return
      try {
        await post(ref ? 'disconnect/codex/' + ref : 'codex/enable/' + s.codexConsent)
      } catch (e) {
        alert(e.message)
      }
    }
  } catch {
    hide('等待电脑服务', '启动后自动连接')
    $('title').textContent = '正在等待 NOVA…'
    $('renew').hidden = $('end').hidden = true
  }
  if (!stopped) setTimeout(poll, 1200)
}
$('renew').onclick = async () => {
  $('renew').disabled = true
  try {
    await post('renew')
  } catch (e) {
    alert(e.message)
  } finally {
    $('renew').disabled = false
  }
}
$('end').onclick = () => {
  if (confirm('解除这台手机的绑定？以后需要重新扫码。')) post('revoke').catch((e) => alert(e.message))
}
$('stop').onclick = async () => {
  if (confirm('停止服务并保留绑定？再次启动或下次登录后可恢复连接。')) {
    await post('stop')
    stopped = true
    hide('已停止', '')
    $('title').textContent = '已停止服务'
    for (const el of document.querySelectorAll('button,details')) el.hidden = true
  }
}
poll()
