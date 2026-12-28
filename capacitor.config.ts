import type { CapacitorConfig } from '@capacitor/cli'

// Only the bundled NOVA UI can use the local device bridge.
const config: CapacitorConfig = {
  appId: 'org.novacommunity.mobile',
  appName: 'NOVA Community',
  webDir: 'release/nova/android-ui',
  loggingBehavior: 'none',
  android: { allowMixedContent: false, backgroundColor: '#060913' },
  plugins: { StatusBar: { overlaysWebView: true, style: 'DARK' } },
}
export default config
