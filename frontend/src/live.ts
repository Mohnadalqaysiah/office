import { useEffect, useRef, useState } from 'react'
import { api, auth } from './api'

// Tenant-scoped live channel: single-use ticket -> WebSocket; reconnects with a fresh ticket.
export function useLive(onMessage: (m: any) => void, enabled = true) {
  const cb = useRef(onMessage); cb.current = onMessage
  const [status, setStatus] = useState<'connecting' | 'live' | 'down'>('connecting')
  useEffect(() => {
    if (!enabled) return
    let ws: WebSocket | null = null, stop = false, retry = 0, ping: any
    const org = auth.org
    const open = async () => {
      if (stop) return
      setStatus('connecting')
      try {
        const { ticket } = await api('/api/v1/ws/ticket', { method: 'POST' })
        const proto = location.protocol === 'https:' ? 'wss' : 'ws'
        ws = new WebSocket(`${proto}://${location.host}/ws?ticket=${encodeURIComponent(ticket)}`)
        ws.onopen = () => { retry = 0; setStatus('live'); ping = setInterval(() => ws?.readyState === 1 && ws.send(JSON.stringify({ type: 'ping' })), 25000) }
        ws.onmessage = ev => { try { const m = JSON.parse(ev.data); if (m.type !== 'pong') cb.current(m) } catch { /* ignore */ } }
        ws.onclose = ev => { clearInterval(ping); setStatus('down'); if (!stop && ev.code !== 4423 && ev.code !== 4403 && auth.org === org) setTimeout(open, Math.min(15000, 1000 * 2 ** retry++)) }
      } catch { setStatus('down'); if (!stop) setTimeout(open, Math.min(15000, 1000 * 2 ** retry++)) }
    }
    open()
    return () => { stop = true; clearInterval(ping); ws?.close() }
  }, [enabled])
  return status
}
