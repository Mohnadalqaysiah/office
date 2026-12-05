import { useEffect, useRef } from 'react'
import { attend } from './device'

// Browser attendance while the employee is clocked in and the site (or the installed app window) is open:
// * heartbeat every 30 s, signed by this computer's device key; the timer runs in a Worker so background
//   tabs are not throttled below the server's 90 s expiry
// * idle / active:
//   - system-wide when the employee allowed "idle detection" (Chrome / Edge Idle Detection API): any keyboard or
//     mouse use on the computer counts, and a locked screen counts as idle. Only active/idle is known, never content.
//   - otherwise: keyboard / mouse inside this tab only
// Closing the window stops heartbeats; the SERVER then marks the employee AWAY after its expiry window.
const PRESENT = new Set(['CLOCKED_IN', 'WORKING', 'IDLE', 'IN_MEETING', 'ON_BREAK', 'AWAY'])

export const idleApi = () => 'IdleDetector' in window
export async function idlePermission(): Promise<string> {
  if (!idleApi()) return 'unsupported'
  try { return (await (navigator as any).permissions.query({ name: 'idle-detection' })).state } catch { return 'prompt' }
}
/** must be called from a click (browser rule) */
export async function askIdlePermission(): Promise<string> {
  if (!idleApi()) return 'unsupported'
  try { return await (window as any).IdleDetector.requestPermission() } catch { return 'denied' }
}

function tickWorker(ms: number, fn: () => void) {
  try {
    const src = `setInterval(() => postMessage(0), ${ms})`
    const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })))
    w.onmessage = fn
    return () => w.terminate()
  } catch { const t = setInterval(fn, ms); return () => clearInterval(t) }
}

export function useWebAgent(state: string | null, idleMinutes = 5, onState?: (s: string) => void) {
  const last = useRef(Date.now()), cur = useRef(state), sys = useRef<'active' | 'idle' | null>(null)
  cur.current = state
  useEffect(() => {
    const send = async (action: string, body: any = {}) => { try { const r = await attend(action, body); if (r?.state) onState?.(r.state) } catch { /* offline / not allowed: server decides */ } }
    const bump = () => {
      last.current = Date.now()
      if (sys.current === null && cur.current === 'IDLE') send('active')
    }
    const evs = ['pointermove', 'keydown', 'pointerdown', 'wheel', 'touchstart']
    evs.forEach(e => addEventListener(e, bump, { passive: true }))
    // system-wide idle detection (only if the employee granted it)
    let abort: AbortController | null = null
    ;(async () => {
      if ((await idlePermission()) !== 'granted') return
      try {
        abort = new AbortController()
        const d = new (window as any).IdleDetector()
        d.addEventListener('change', () => {
          const idle = d.userState === 'idle' || d.screenState === 'locked'
          sys.current = idle ? 'idle' : 'active'
          const s = cur.current
          if (idle && s === 'WORKING') send('idle')
          if (!idle && s === 'IDLE') send('active')
        })
        await d.start({ threshold: Math.max(60, idleMinutes * 60) * 1000, signal: abort.signal })
        sys.current = 'active'
      } catch { sys.current = null }
    })()
    const stop = tickWorker(30_000, async () => {
      const s = cur.current
      if (!s || !PRESENT.has(s)) return
      const active = sys.current ? sys.current === 'active' : Date.now() - last.current < 60_000
      if (sys.current === null && s === 'WORKING' && Date.now() - last.current > idleMinutes * 60_000) { send('idle'); return }
      send('heartbeat', { input_active: active })
    })
    return () => { evs.forEach(e => removeEventListener(e, bump)); stop(); abort?.abort() }
  }, [idleMinutes])
}
