import { Capacitor } from '@capacitor/core'

/** 返回 true 表示已处理；false 表示应交由默认（最小化） */
export type NativeBackHandler = () => boolean

let handler: NativeBackHandler | null = null
let listening = false

export function setNativeBackHandler(next: NativeBackHandler | null) {
  handler = next
}

/**
 * 全局只注册一次 backButton。
 * 注意：targetSdk 35/36 若开启 predictive back，事件到不了 Capacitor，
 * 需在 AndroidManifest 设 enableOnBackInvokedCallback=false（壳侧）。
 */
export async function ensureNativeBackListener(): Promise<void> {
  if (!Capacitor.isNativePlatform() || listening) return
  listening = true
  try {
    const { App } = await import('@capacitor/app')
    try {
      await App.toggleBackButtonHandler?.({ enabled: true })
    } catch {
      /* older plugin */
    }
    await App.addListener('backButton', () => {
      const handled = handler?.() ?? false
      if (!handled) {
        void App.minimizeApp()
      }
    })
  } catch {
    listening = false
  }
}
