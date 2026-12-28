import { build } from 'vite'
import { copyFile, cp } from 'node:fs/promises'
import react from '@vitejs/plugin-react'
const dir = process.argv.includes('--mobile') ? 'release/nova/android-ui' : 'release/nova/ui'
await build({
  configFile: false,
  publicDir: false,
  plugins: [react()],
  base: './',
  build: { outDir: dir, emptyOutDir: true, rollupOptions: { input: 'office.html' } },
})
await copyFile(dir + '/office.html', dir + '/index.html')
await copyFile('LICENSE', dir + '/LICENSE.txt')
await copyFile('THIRD_PARTY_NOTICES.md', dir + '/THIRD_PARTY_NOTICES.md')
await cp('licenses', dir + '/licenses', { recursive: true })
