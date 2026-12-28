import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isAbsolute } from 'node:path'
export function credential() {
  return execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-File',
      fileURLToPath(new URL('./remote-key.ps1', import.meta.url)),
      '-Initialize',
    ],
    { encoding: 'utf8', windowsHide: true },
  ).trim()
}
function binding(action, input) {
  try {
    return execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-File',
        fileURLToPath(new URL('./binding.ps1', import.meta.url)),
        action,
      ],
      { input, encoding: 'ascii', windowsHide: true, timeout: 10000, stdio: ['pipe', 'pipe', 'pipe'] },
    ).trim()
  } catch {
    throw Error('无法读写本机的 NOVA 设备绑定，请检查 Windows 用户账户与文件权限')
  }
}
export function loadBinding(root, installed = false) {
  const encoded = binding('load')
  if (!encoded) return { root, ids: [], device: null }
  const data = JSON.parse(Buffer.from(encoded, 'base64').toString())
  if (
    typeof data.root !== 'string' ||
    !isAbsolute(data.root) ||
    (!installed && data.root !== root) ||
    !Array.isArray(data.ids) ||
    data.ids.length > 10 ||
    data.ids.some((id) => !/^[0-9a-f-]{36}$/.test(id))
  )
    throw Error('共享项目不匹配，请从原目录启动 NOVA')
  return data
}
export function saveBinding(data) {
  binding('save', Buffer.from(JSON.stringify(data)).toString('base64'))
}
