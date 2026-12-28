import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { useEffect, useRef, useState } from 'react'
import { Bell, BellOff } from 'lucide-react'
import { openAppNotificationSettings } from '../assistant/native'
import { native, remote, watchCredentials } from './link'

const Alerts = registerPlugin<{
  enable: (device: { key: string; access: string; relay:string }) => Promise<void>
  disable: () => Promise<void>
  takeTarget: () => Promise<{ id?: string }>
  addListener: (event: 'taskOpened', fn: () => void) => Promise<PluginListenerHandle>
}>('NovaAlerts')
const preference = 'nova.alerts.v1'
export function useAlerts(available: boolean) {
  const [enabled, setEnabled] = useState(() => localStorage.getItem(preference) === 'on')
  const [error, fail] = useState('')
  const [pending, setPending] = useState(false)
  const [target, setTarget] = useState('')
  const attempted = useRef(false)
  async function disable() {
    localStorage.removeItem(preference)
    setEnabled(false)
    fail('')
    attempted.current = false
    if (native) await Alerts.disable().catch(() => {})
  }
  async function enable() {
    if (!available || !remote() || pending) return
    attempted.current = true
    setPending(true)
    fail('')
    try {
      const { access, key,relay } = watchCredentials()
      await Alerts.enable({ access, key,relay })
      localStorage.setItem(preference, 'on')
      setEnabled(true)
    } catch (e) {
      fail(e instanceof Error ? e.message : '请检查通知权限')
      setEnabled(false)
      localStorage.removeItem(preference)
    } finally {
      setPending(false)
    }
  }
  useEffect(() => {
    if (!native) return
    let handle: PluginListenerHandle | undefined
    let disposed = false
    const task = async () => {
      const result = await Alerts.takeTarget().catch(() => null)
      if (!disposed && result?.id) setTarget(result.id)
    }
    void Alerts.addListener('taskOpened', task)
      .then((h) => {
        if (disposed) void h.remove()
        else handle = h
      })
      .catch(() => {})
    void task()
    return () => {
      disposed = true
      void handle?.remove()
    }
  }, [])
  const credential = remote() ? watchCredentials()?.access : ''
  useEffect(() => {
    attempted.current = false
    if (native && enabled && !credential) void disable()
  }, [credential])
  useEffect(() => {
    if (available && enabled && !attempted.current) void enable()
  }, [available, enabled, credential])
  return {
    target,
    clear: () => setTarget(''),
    disable,
    enabled,
    panel: (
      <>
        <h4>任务提醒</h4>
        <div className="group">
          <button
            role="switch"
            aria-checked={enabled}
            disabled={pending || (!available && !enabled)}
            onClick={enabled ? disable : enable}
          >
            {enabled ? <Bell /> : <BellOff />}后台任务通知
            <span>{pending ? '连接中…' : enabled ? '已开启' : '开启'}</span>
          </button>
          {error && <button onClick={() => void openAppNotificationSettings()}>系统通知权限</button>}
        </div>
        <p>
          {error ||
            (!available && !enabled
              ? '连接已绑定的电脑后可开启。'
              : '任务完成、失败、中断或需要确认时提醒。点击通知可进入会话。')}
        </p>
      </>
    ),
  }
}
