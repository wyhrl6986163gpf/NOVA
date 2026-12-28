import { Capacitor, registerPlugin } from '@capacitor/core'
interface AssistantNativePlugin {
  openNotificationSettings(): Promise<void>
  openAppSettings(): Promise<void>
  openWithChooser(opts: { base64: string; mime?: string; name?: string }): Promise<void>
  saveAttachment(opts: { base64: string; mime: string; name: string }): Promise<{saved?: boolean} | undefined>
  pickAlbumImages(opts?: { limit?: number }): Promise<{
    images: Array<{ base64: string; mime: string; name: string }>
  }>
  isSystemDark(): Promise<{ dark: boolean }>
  getSafeArea(): Promise<{ top: number; bottom: number; left: number; right: number }>

}

const AssistantNative = registerPlugin<AssistantNativePlugin>('AssistantNative')

export { AssistantNative }

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform()
  } catch {
    return false
  }
}

export async function openAppSettings(): Promise<boolean> {
  if (!isNativeApp()) return false
  try {
    await AssistantNative.openAppSettings()
    return true
  } catch {
    return false
  }
}

export async function openAppNotificationSettings(): Promise<'opened' | 'fallback'> {
  if (isNativeApp()) {
    try {
      await AssistantNative.openNotificationSettings()
      return 'opened'
    } catch {
      /* fall through */
    }
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
    try {
      await Notification.requestPermission()
      return 'opened'
    } catch {
      /* ignore */
    }
  }
  return 'fallback'
}

export async function readSystemIsDark(): Promise<boolean | null> {
  if (isNativeApp()) {
    try {
      const r = await AssistantNative.isSystemDark()
      return Boolean(r.dark)
    } catch {
      /* fall through */
    }
  }
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  }
  return null
}

export async function applyNativeSafeArea(theme: 'light' | 'dark' = 'light'): Promise<void> {
  if (!isNativeApp()) return
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar')
    await StatusBar.setOverlaysWebView({ overlay: true })
    await StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light })
  } catch {
    /* optional */
  }
  try {
    const inset = await AssistantNative.getSafeArea()
    const root = document.documentElement
    root.style.setProperty('--as-safe-top', `${Math.max(inset.top, 0)}px`)
    root.style.setProperty('--as-safe-bottom', `${Math.max(inset.bottom, 0)}px`)
    root.style.setProperty('--as-safe-left', `${Math.max(inset.left, 0)}px`)
    root.style.setProperty('--as-safe-right', `${Math.max(inset.right, 0)}px`)
  } catch {
    /* ignore */
  }
}

export async function syncStatusBarStyle(theme: 'light' | 'dark') {
  if (!isNativeApp()) return
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar')
    await StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light })
  } catch {
    /* ignore */
  }
}

function base64ToFile(base64: string, name: string, mime: string): File {
  const raw = base64.includes(',') ? base64.split(',')[1] : base64
  const bin = atob(raw || '')
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new File([bytes], name, { type: mime })
}

/**
 * 系统相册：走 Android 原生 AssistantNative.pickAlbumImages
 *（ACTION_PICK_IMAGES / ACTION_PICK），不是 Documents「最近」，也不依赖 Camera JS API。
 */
export async function pickFromAlbum(limit = 8): Promise<File[]> {
  if (!isNativeApp()) return []
  const result = await AssistantNative.pickAlbumImages({ limit: Math.max(1, limit) })
  const files: File[] = []
  for (const img of result.images || []) {
    if (!img?.base64) continue
    files.push(base64ToFile(img.base64, img.name || `album_${Date.now()}.jpg`, img.mime || 'image/jpeg'))
  }
  return files
}

/** 用系统「打开方式」选择其他 App（需原生壳） */
export async function saveAttachment(blob: Blob, name: string) {
  const reader = new FileReader()
  const base64 = await new Promise<string>((resolve, reject) => {
    reader.onerror = () => reject(Error('无法读取附件'))
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
    reader.readAsDataURL(blob)
  })
  return (await AssistantNative.saveAttachment({base64,name,mime:blob.type || 'application/octet-stream'}))?.saved
}

export async function openBlobWithChooser(blob: Blob, name: string, mime?: string): Promise<boolean> {
  if (!isNativeApp()) return false
  try {
    const buf = await blob.arrayBuffer()
    const bytes = new Uint8Array(buf)
    let binary = ''
    const chunk = 0x8000
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
    }
    const base64 = btoa(binary)
    await AssistantNative.openWithChooser({
      base64,
      mime: mime || blob.type || 'application/octet-stream',
      name,
    })
    return true
  } catch {
    return false
  }
}
