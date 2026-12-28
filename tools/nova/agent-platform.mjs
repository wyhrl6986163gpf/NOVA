import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
export const ids = Object.freeze(['codex', 'cursor', 'workbuddy'])
const script = fileURLToPath(new URL('./agents.ps1', import.meta.url))
async function windows(action) {
  const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const result = await promisify(execFile)(
    shell,
    ['-NoProfile', '-NonInteractive', '-File', script, action],
    {
      windowsHide: true,
      timeout: action.startsWith('install-') ? 600000 : 20000,
      encoding: 'utf8',
      // Never resolve PS7 or user-installed aliases when probing from the Windows PowerShell host.
      env: { ...process.env, PSModulePath: join(shell, '..', 'Modules') },
    },
  )
  return JSON.parse(result.stdout.trim())
}

// App discovery, launch and acquisition live behind the same boundary. A macOS
// host can supply its own signed-app launcher without invoking PowerShell.
export function platformAdapter(os = process.platform, native) {
  const run = os === 'win32' ? windows : os === 'darwin' ? native?.run : null
  return {
    os,
    supportsInstall: os === 'win32' || (os === 'darwin' && !!native?.install),
    async run(action) {
      if (action !== 'status' && action!=='doubao' && !ids.includes(action)) throw Error('不支持的应用')
      if (!run) throw Error('当前平台尚未接入桌面应用管理')
      return run(action)
    },
    async install(id) {
      if (!ids.includes(id)) throw Error('不支持的安装目标')
      if (os === 'win32') return windows('install-' + id)
      if (os === 'darwin' && native?.install) return native.install(id)
      throw Error('当前平台尚未接入应用安装')
    },
  }
}
