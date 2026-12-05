import { useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { api, errText } from '../../api'
import { STATE_COLORS } from '../../engine/states'
import { useLive } from '../../live'
import { useSession } from '../../session'
import { useApi, fmtTime } from '../../components/ui'

export default function Overview() {
  const s = useSession()
  const [dept, setDept] = useState('')
  const sa = useApi(s.can('attendance.view') ? '/api/v1/attendance/alerts?days=1' : null)
  const nAlerts = sa.data ? sa.data.pending_devices.length + sa.data.pending_networks.length + sa.data.flagged_sessions.length : 0
  const m = useApi(s.can('reports.view') ? `/api/v1/dashboard/metrics${dept ? '?department_id=' + dept : ''}` : null, [dept])
  const depts = useApi('/api/v1/departments')
  const anns = useApi('/api/v1/announcements')
  const [title, setTitle] = useState(''), [body, setBody] = useState(''), [e, setE] = useState('')
  useLive(msg => { if (msg.type === 'presence.changed' || msg.type === 'membership.added') m.reload(); if (msg.type === 'announcement.created') anns.reload() }, s.can('reports.view'))
  if (!s.can('reports.view')) return <Navigate to="/app/me" replace />
  const d = m.data
  const tiles: [string, any, string][] = d ? [['إجمالي الموظفين', d.total, '#fff'], ['متصلون الآن', d.online, STATE_COLORS.CLOCKED_IN], ['يعملون', d.working, STATE_COLORS.WORKING], ['خاملون', d.idle, STATE_COLORS.IDLE],
    ['في استراحة', d.on_break, STATE_COLORS.ON_BREAK], ['في اجتماع', d.in_meeting, STATE_COLORS.IN_MEETING], ['بعيد', d.away, STATE_COLORS.AWAY], ['غائبون', d.absent, '#ff5d5d'],
    ['متأخرون', d.late, '#ff9d7a'], ['ساعات العمل اليوم', d.hours_today, '#fff'], ['جلسات نشطة', d.active_sessions, '#fff']] : []
  const o = s.ctx!.organization
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div className="top">
        <div><h1>{o.name}</h1><div className="mute">لوحة الشركة — بيانات مباشرة من نظام الحضور. مؤشرات النشاط ليست قياساً للإنتاجية.</div></div>
        <div className="row">
          <select value={dept} onChange={x => setDept(x.target.value)} style={{ width: 'auto' }} aria-label="القسم"><option value="">كل الأقسام</option>{depts.data?.items.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <Link className="btn p" to="/office">افتح المكتب ثلاثي الأبعاد</Link>
        </div>
      </div>
      {!o.onboarding_completed && s.ctx!.role === 'COMPANY_OWNER' && <div className="ok row" style={{ justifyContent: 'space-between' }}><span>أكمل إعداد شركتك: الأقسام، الدوام، السياسة، ودعوة الفريق.</span><Link className="btn s p" to="/app/onboarding">متابعة الإعداد</Link></div>}
      {m.error && <div className="err">{m.error}</div>}
      {nAlerts > 0 && <Link to="/app/security" className="card" style={{ borderColor: 'var(--amber)', display: 'block', color: 'inherit', textDecoration: 'none' }}>
        <b>⚠ يحتاج انتباهك:</b> <span className="mute">{[sa.data.pending_devices.length && `${sa.data.pending_devices.length} جهاز بانتظار الموافقة`, sa.data.pending_networks.length && `${sa.data.pending_networks.length} شبكة جديدة`, sa.data.flagged_sessions.length && `${sa.data.flagged_sessions.length} تنبيه حضور اليوم`].filter(Boolean).join(' · ')}</span> <span>←</span></Link>}
      <div className="metrics">{tiles.map(([l, v, c]) => <div className="metric" key={l}><b>{v}</b><span><i className="dot" style={{ background: c }} />{l}</span></div>)}</div>
      <div className="grid2">
        <div className="card">
          <h2>الأقسام</h2>
          <table><thead><tr><th>القسم</th><th>الموظفون</th></tr></thead><tbody>
            {depts.data?.items.map((x: any) => <tr key={x.id}><td><span className="dot" style={{ background: x.color, marginInlineEnd: 8 }} />{x.name}</td><td className="num">{x.employees}</td></tr>)}
          </tbody></table>
        </div>
        <div className="card">
          <h2>إعلانات الشركة</h2>
          {anns.data?.items.length === 0 && <div className="mute">لا توجد إعلانات بعد.</div>}
          {anns.data?.items.map((a: any) => <div key={a.id} style={{ borderBottom: '1px solid var(--line)', padding: '8px 0' }}><b>{a.title}</b> <span className="mute small">{fmtTime(a.created_at)}</span><div className="mute">{a.body}</div></div>)}
          {s.can('announcements.publish') && <form style={{ display: 'grid', gap: 8, marginTop: 10 }} onSubmit={async ev => { ev.preventDefault(); setE(''); try { await api('/api/v1/announcements', { body: { title, body } }); setTitle(''); setBody(''); anns.reload() } catch (x) { setE(errText(x)) } }}>
            <input placeholder="عنوان الإعلان" value={title} onChange={x => setTitle(x.target.value)} required maxLength={160} />
            <textarea placeholder="النص" value={body} onChange={x => setBody(x.target.value)} required rows={2} />
            {e && <div className="err">{e}</div>}<button className="btn s p">نشر الإعلان</button></form>}
        </div>
      </div>
    </div>
  )
}
