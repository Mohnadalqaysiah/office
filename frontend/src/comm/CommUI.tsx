import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useComm } from './CommProvider'
import { api } from '../api'
import { attend, isMobile } from '../device'
import { useSession } from '../session'
import { useWebAgent } from '../webagent'
import { useLive } from '../live'

export const initials = (n?: string) => (n || '؟').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('')
export function Face({ name, size = 36, ring, muted }: { name?: string, size?: number, ring?: number, muted?: boolean }) {
  const r = Math.min(1, (ring || 0) * 6)
  return <span className="face" style={{ width: size, height: size, fontSize: size * 0.38, boxShadow: r > 0.08 ? `0 0 0 ${2 + r * 4}px rgba(46,196,166,${0.35 + r * 0.5})` : undefined }}>
    {initials(name)}{muted && <i className="face-mute" aria-label="صامت">🔇</i>}</span>
}
const clock = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }

/** Incoming call, ongoing call bar, meeting dock: shown on every page. */
export function CommOverlay() {
  const c = useComm(), nav = useNavigate()
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t) }, [])
  const [err, setErr] = useState('')
  useEffect(() => { const e = c?.call.error || c?.meeting.error; if (e) { setErr(e); const t = setTimeout(() => setErr(''), 5000); return () => clearTimeout(t) } }, [c?.call.error, c?.meeting.error])
  if (!c) return null
  const { call, meeting } = c
  return <>
    {call.phase === 'incoming' && <div className="overlay" style={{ zIndex: 90 }}><div className="modal call-modal">
      <div className="pulse"><Face name={call.peer?.name} size={84} /></div>
      <b style={{ fontSize: 20 }}>{call.peer?.name}</b><span className="mute">مكالمة صوتية واردة…</span>
      <div className="row" style={{ justifyContent: 'center', gap: 18, marginTop: 8 }}>
        <button className="round red" onClick={c.reject} aria-label="رفض">✕</button>
        <button className="round green" onClick={c.accept} aria-label="رد">📞</button></div></div></div>}
    {['outgoing', 'connecting', 'active'].includes(call.phase) && <div className="comm-bar">
      <Face name={call.peer?.name} size={34} />
      <div style={{ flex: 1, lineHeight: 1.2 }}><b>{call.peer?.name}</b><div className="small mute">
        {call.phase === 'outgoing' ? 'جارٍ الاتصال…' : call.phase === 'connecting' ? 'جارٍ الربط…' : clock(Date.now() - (call.started || Date.now()))}</div></div>
      <button className={'round sm' + (call.muted ? ' on' : '')} onClick={c.toggleCallMute} aria-label="كتم">{call.muted ? '🔇' : '🎙️'}</button>
      <button className="round sm red" onClick={c.hangup} aria-label="إنهاء">✕</button></div>}
    {meeting.roomId && <div className="comm-bar" style={{ bottom: call.phase !== 'idle' && call.phase !== 'incoming' ? 84 : 16 }}>
      <button className="btn s ghost" onClick={() => nav('/app/meetings')} style={{ padding: 0, minHeight: 0, border: 0 }}><b>🎧 {meeting.name || 'اجتماع'}</b></button>
      <div className="row" style={{ gap: 4, flex: 1, flexWrap: 'nowrap', overflow: 'hidden' }}>
        <Face name="أنا" size={28} ring={meeting.myLevel} muted={meeting.muted} />
        {meeting.peers.slice(0, 6).map(p => <span key={p.id} title={p.name}><Face name={p.name} size={28} ring={p.level} muted={p.muted} /></span>)}
        {meeting.peers.length > 6 && <span className="small mute">+{meeting.peers.length - 6}</span>}</div>
      <button className={'round sm' + (meeting.muted ? ' on' : '')} onClick={c.toggleMute} aria-label="كتم">{meeting.muted ? '🔇' : '🎙️'}</button>
      <button className="round sm red" onClick={c.leave} aria-label="مغادرة">⏻</button></div>}
    {err && <div className="comm-toast" role="status">{err}</div>}
    <MobilePresence />
  </>
}

/** People allowed to be present from their phone: keep the session alive while the app is open, and ask
 *  "still working?" every N minutes (the server marks them idle if they do not answer). */
function MobilePresence() {
  const s = useSession()
  const on = isMobile() && s.can('presence.mobile') && s.can('self.attendance')
  const [st, setSt] = useState<string | null>(null), [mins, setMins] = useState(30), [ask, setAsk] = useState(false), [last, setLast] = useState(Date.now())
  const me = s.ctx?.employee_id
  useEffect(() => { if (on) api('/api/v1/me/attendance/today').then(d => { setSt(d.state); setMins(d.security?.mobile_check_minutes || 30) }).catch(() => {}) }, [on])
  useLive(m => { if (m.type === 'presence.changed' && m.employee_id === me) setSt(m.state) }, on)
  useWebAgent(on && st && ['WORKING', 'IDLE', 'CLOCKED_IN', 'AWAY'].includes(st) ? st : null, 30, setSt)
  useEffect(() => {
    if (!on || !st || !['WORKING', 'IDLE'].includes(st)) return
    const t = setInterval(() => { if (Date.now() - last > mins * 60000) setAsk(true) }, 15000)
    return () => clearInterval(t)
  }, [on, st, last, mins])
  if (!on || !ask) return null
  return <div className="overlay" style={{ zIndex: 95 }}><div className="modal" style={{ display: 'grid', gap: 12, textAlign: 'center' }}>
    <b style={{ fontSize: 19 }}>هل ما زلت تعمل؟</b>
    <span className="mute">أنت مسجّل حضور من الموبايل. أكّد أنك ما زلت تعمل حتى لا تظهر "خامل".</span>
    <button className="btn p" onClick={async () => { try { const r = await attend('active'); setSt(r.state) } catch { /* */ } setLast(Date.now()); setAsk(false) }}>نعم، أنا أعمل</button>
  </div></div>
}
