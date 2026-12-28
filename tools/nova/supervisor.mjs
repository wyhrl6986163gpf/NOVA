import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

// Never copy stderr, messages, paths or credentials into the diagnostic log.
function record(event) {
  try {
    const dir = join(process.env.LOCALAPPDATA, 'NovaCommunity', 'Nova')
    mkdirSync(dir, { recursive: true })
    const log = join(dir, 'service.log')
    const write = statSync(log, { throwIfNoEntry: false })?.size > 65536 ? writeFileSync : appendFileSync
    write(log, new Date().toISOString() + ' ' + event + '\n')
  } catch {
    // Logging must not prevent startup.
  }
}

function launch() {
  return new Promise((resolve) => {
    const args = [fileURLToPath(new URL('./remote.mjs', import.meta.url))]
    if (process.argv[2] === '--installed') args.push('--installed')
    const child = spawn(process.execPath, args, {
      windowsHide: true,
      stdio: 'ignore',
    })
    child.once('error', () => resolve('launch-failed'))
    child.once('exit', (code, signal) => resolve(signal || code))
  })
}

export async function supervise(run = launch, wait = delay, log = record) {
  let failures = 0
  const delays = [2000, 5000, 15000, 30000, 60000]
  for (;;) {
    const started = Date.now()
    log('starting')
    const code = await run()
    log('exit ' + code)
    // The dashboard stop button and a second launch both result in normal exit.
    if (code === 0 || code === 'SIGINT' || code === 'SIGTERM' || code === 0xc000013a) return
    if (Date.now() - started >= 300000) failures = 0
    if (failures >= delays.length) {
      log('retry limit reached')
      return
    }
    await wait(delays[failures++])
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await supervise()
