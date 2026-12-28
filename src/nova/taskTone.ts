import type { Session } from './link'
export const colors = {
  thinking: '192,128,255',
  executing: '64,244,192',
  attention: '255,178,78',
  queued: '128,185,255',
  failed: '255,88,120',
  interrupted: '247,134,103',
  uncertain: '163,176,205',
  idle: '104,197,255',
  done: '92,230,223',
}
export const tone = (s: Session) => colors[s.phase || (s.running ? 'thinking' : 'idle')]
