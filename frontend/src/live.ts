import { useEffect, useRef, useState } from 'react'
import { api, auth } from './api'

// ONE tenant-scoped live channel for the whole app (office, pages, chat, calls):
// single-use ticket -> WebSocket; reconnects with a fresh ticket; closes when nobody listens or the company changes.
type Listener = (m: any) => void
const listeners = new Set<Listener>()
const statusListeners = new Set<(s: Status) => void>()
type Status = 'connecting' | 'live' | 'down'
let ws: WebSocket | null = null, status: Status = 'down', org: string | null = null, retry = 0, ping: any = null, timer: any = null, gen = 0

function setStatus(s: Status) { status = s; statusListeners.forEach(f => f(s)) }

async function open() {
  const my = ++gen
  clearTimeout(timer)
  if (!listeners.size || !auth.org) return
  org = auth.org
  setStatus('connecting')
  try {
    const { ticket } = await api('/api/v1/ws/ticket', { method: 'POST' })
    if (my !== gen) return
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const s = new WebSocket(`${proto}://${location.host}/ws?ticket=${encodeURIComponent(ticket)}`)
    ws = s
    s.onopen = () => { retry = 0; setStatus('live'); clearInterval(ping); ping = setInterval(() => s.readyState === 1 && s.send('{"type":"ping"}'), 25000) }
    s.onmessage = ev => { try { const m = JSON.parse(ev.data); if (m.type !== 'pong') listeners.forEach(f => f(m)) } catch { /* ignore */ } }
    s.onclose = ev => {
      if (ws !== s) return
      ws = null; clearInterval(ping); setStatus('down')
      if (listeners.size && ev.code !== 4423 && ev.code !== 4403 && auth.org === org) timer = setTimeout(open, Math.min(15000, 1000 * 2 ** retry++))
    }
  } catch { setStatus('down'); if (my === gen && listeners.size) timer = setTimeout(open, Math.min(15000, 1000 * 2 ** retry++)) }
}

function close() { gen++; clearTimeout(timer); clearInterval(ping); const s = ws; ws = null; s?.close(); setStatus('down') }

/** Send a message on the live channel (calls / meetings signaling). Returns false when not connected. */
export function liveSend(m: any): boolean {
  if (!ws || ws.readyState !== 1) return false
  ws.send(JSON.stringify(m)); return true
}

export function useLive(onMessage: (m: any) => void, enabled = true) {
  const cb = useRef(onMessage); cb.current = onMessage
  const [st, setSt] = useState<Status>(status)
  useEffect(() => {
    if (!enabled) return
    const l: Listener = m => cb.current(m)
    listeners.add(l); statusListeners.add(setSt); setSt(status)
    if (org !== auth.org) close()
    if (!ws && status !== 'connecting') open()
    return () => { listeners.delete(l); statusListeners.delete(setSt); if (!listeners.size) close() }
  }, [enabled, auth.org])
  return st
}
