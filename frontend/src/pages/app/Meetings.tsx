import { useState } from 'react'
import { api, errText } from '../../api'
import { useApi } from '../../components/ui'
import { useComm } from '../../comm/CommProvider'
import { Face } from '../../comm/CommUI'

export default function Meetings() {
  const c = useComm()
  const r = useApi('/api/v1/comm/rooms'), deps = useApi(c.can('comm.meeting.host') ? '/api/v1/departments' : null)
  const [name, setName] = useState(''), [dept, setDept] = useState(''), [e, setE] = useState('')
  const rooms = r.data?.items || []
  const inRoom = c.meeting.roomId
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="top"><div><h1>الاجتماعات الصوتية</h1><div className="mute">ادخل غرفة وتحدّث مع فريقك مباشرة. حتى {r.data?.max_participants || 8} أشخاص في الغرفة، والصوت يبقى معك أثناء التنقل بين الصفحات.</div></div></div>
      {inRoom && <div className="card meeting-live">
        <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>🎧 أنت في: {c.meeting.name}</h2>
          <div className="row"><button className={'btn' + (c.meeting.muted ? ' d' : '')} onClick={c.toggleMute}>{c.meeting.muted ? '🔇 الميكروفون مغلق' : '🎙️ الميكروفون مفتوح'}</button>
            <button className="btn d" onClick={c.leave}>مغادرة</button></div></div>
        <div className="people-grid">
          <div className="person"><Face name="أنا" size={64} ring={c.meeting.myLevel} muted={c.meeting.muted} /><span>أنت</span></div>
          {c.meeting.peers.map(p => <div key={p.id} className="person"><Face name={p.name} size={64} ring={p.level} muted={p.muted} /><span>{p.name}</span></div>)}
        </div>
        {!c.meeting.peers.length && <div className="mute small">بانتظار انضمام الآخرين…</div>}
      </div>}
      <div className="rooms-grid">
        {rooms.map((x: any) => { const ps = c.rooms[x.id] || x.participants || []; const here = inRoom === x.id
          return <div key={x.id} className={'card room' + (here ? ' here' : '')}>
            <div className="row" style={{ justifyContent: 'space-between' }}><b>{x.name}</b>{x.department && <span className="small mute"># {x.department}</span>}</div>
            <div className="row" style={{ gap: 4, minHeight: 36 }}>{ps.length ? ps.map((p: any) => <span key={p.member_id} title={p.name}><Face name={p.name} size={32} muted={p.muted} /></span>) : <span className="mute small">الغرفة فارغة</span>}</div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="small mute">{ps.length}/{r.data?.max_participants || 8}</span>
              {here ? <button className="btn s d" onClick={c.leave}>مغادرة</button>
                : <button className="btn s p" disabled={ps.length >= (r.data?.max_participants || 8)} onClick={() => c.join(x.id, x.name)}>انضمام</button>}
            </div>
            {r.data?.can_host && !ps.length && <button className="link small" style={{ justifySelf: 'start' }} onClick={async () => { if (confirm('أرشفة هذه الغرفة؟')) { await api(`/api/v1/comm/rooms/${x.id}`, { method: 'DELETE' }); r.reload() } }}>أرشفة الغرفة</button>}
          </div> })}
      </div>
      {r.data?.can_host && <div className="card" style={{ display: 'grid', gap: 10, maxWidth: 560 }}><h2>غرفة جديدة</h2>
        <div className="grid2"><label className="f"><span>اسم الغرفة</span><input value={name} maxLength={80} onChange={x => setName(x.target.value)} placeholder="مثلاً: اجتماع الصباح" /></label>
          <label className="f"><span>متاحة لـ</span><select value={dept} onChange={x => setDept(x.target.value)}><option value="">الشركة كلها</option>
            {(deps.data?.items || []).map((d: any) => <option key={d.id} value={d.id}>قسم {d.name} فقط</option>)}</select></label></div>
        {e && <div className="err">{e}</div>}
        <button className="btn p" style={{ justifySelf: 'start' }} disabled={!name.trim()} onClick={async () => { setE(''); try { await api('/api/v1/comm/rooms', { body: { name, department_id: dept || null } }); setName(''); r.reload() } catch (x) { setE(errText(x)) } }}>إنشاء الغرفة</button></div>}
      <div className="mute small">الصوت يمر مباشرة بين الأجهزة (مشفّر)، ولا يُسجَّل أو يُحفظ على الخادم.</div>
    </div>
  )
}
