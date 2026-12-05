import { useEffect, useRef } from 'react'
import { api } from './api'

// Browser "agent": while the employee is clocked in and this tab is open, it sends a heartbeat every 30 s.
// It only knows whether there was mouse/keyboard input IN THIS TAB (never what was typed).
// Idle after N minutes without input in the tab -> idle event; input again -> active.
// Closing the tab stops heartbeats; the SERVER then marks the employee AWAY after its expiry window.
const PRESENT = new Set(['CLOCKED_IN', 'WORKING', 'IDLE', 'IN_MEETING', 'ON_BREAK', 'AWAY'])

export function useWebAgent(state: string | null, idleMinutes = 5, onState?: (s: string) => void) {
  const last = useRef(Date.now()), cur = useRef(state)
  cur.current = state
  useEffect(() => {
    const bump = () => {
      last.current = Date.now()
      if (cur.current === 'IDLE') api('/api/v1/me/attendance/active', { method: 'POST', body: {} }).then(r => onState?.(r.state)).catch(() => {})
    }
    const evs = ['pointermove', 'keydown', 'pointerdown', 'wheel', 'touchstart']
    evs.forEach(e => addEventListener(e, bump, { passive: true }))
    const hb = setInterval(async () => {
      const s = cur.current
      if (!s || !PRESENT.has(s)) return
      const active = Date.now() - last.current < 60_000
      try {
        if (s === 'WORKING' && Date.now() - last.current > idleMinutes * 60_000) { const r = await api('/api/v1/me/attendance/idle', { method: 'POST' }); onState?.(r.state); return }
        const r = await api('/api/v1/me/attendance/heartbeat', { method: 'POST', body: { input_active: active } }); if (r.state && r.state !== s) onState?.(r.state)
      } catch { /* offline: the server will mark AWAY after expiry */ }
    }, 30_000)
    return () => { evs.forEach(e => removeEventListener(e, bump)); clearInterval(hb) }
  }, [idleMinutes])
}
