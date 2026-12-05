import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api, errText } from '../api'
import { STATE_AR, STATE_COLORS } from '../engine/states'

export function useApi<T = any>(path: string | null, deps: any[] = []) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(!!path)
  const load = useCallback(async () => {
    if (!path) return
    setLoading(true)
    try { setData(await api(path)); setError('') } catch (e) { setError(errText(e)) } finally { setLoading(false) }
  }, [path, ...deps])
  useEffect(() => { load() }, [load])
  return { data, error, loading, reload: load, setData }
}

export function StatePill({ state }: { state: string }) {
  return <span className="pill" style={{ background: STATE_COLORS[state] || '#888' }}>{STATE_AR[state] || state}</span>
}

export function Modal({ title, onClose, children, wide }: { title: string, onClose: () => void, children: ReactNode, wide?: boolean }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [onClose])
  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={wide ? { width: 'min(820px,100%)' } : undefined} role="dialog" aria-label={title}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}><h2 style={{ margin: 0 }}>{title}</h2><button className="xbtn" onClick={onClose} aria-label="إغلاق">×</button></div>
        {children}
      </div>
    </div>
  )
}

export const fmtTime = (iso?: string | null) => iso ? new Date(iso).toLocaleTimeString('ar-JO-u-nu-latn', { hour: '2-digit', minute: '2-digit', hour12: false }) : '—'
export const fmtDate = (iso?: string | null) => iso ? new Date(iso).toLocaleDateString('ar-JO-u-nu-latn', { weekday: 'short', day: 'numeric', month: 'numeric' }) : '—'
export const dur = (s: number) => { s = Math.max(0, s | 0); const h = (s / 3600) | 0, m = ((s % 3600) / 60) | 0; return h ? `${h}س ${m}د` : `${m}د` }
export const initials = (n: string) => n.split(' ').slice(0, 2).map(w => w[0]).join(' ')

export function Timeline({ segs, dayStart }: { segs: { state: string, from: string, to: string | null }[], dayStart?: string }) {
  const base = dayStart ? new Date(dayStart) : new Date(new Date().setHours(0, 0, 0, 0))
  const t0 = base.getTime() + 7 * 3600e3, t1 = base.getTime() + 19 * 3600e3, span = t1 - t0
  return (<>
    <div className="tl">{segs.map((s, i) => { const a = Math.max(t0, +new Date(s.from)), b = Math.min(t1, s.to ? +new Date(s.to) : Date.now()); if (b <= a) return null
      return <i key={i} title={STATE_AR[s.state]} style={{ left: ((a - t0) / span * 100) + '%', width: ((b - a) / span * 100) + '%', background: STATE_COLORS[s.state] }} /> })}
      <i style={{ left: ((Date.now() - t0) / span * 100) + '%', width: 2, background: '#fff' }} /></div>
    <div className="tlx"><span>07:00</span><span>10:00</span><span>13:00</span><span>16:00</span><span>19:00</span></div>
  </>)
}
