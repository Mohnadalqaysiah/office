import { useState } from 'react'
import { api, errText } from '../../api'
import { useSession } from '../../session'
import { StatePill, dur, fmtTime, useApi } from '../../components/ui'

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export default function Attendance() {
  const s = useSession()
  const [day, setDay] = useState(today()), [dept, setDept] = useState('')
  const [from, setFrom] = useState(today()), [to, setTo] = useState(today()), [e, setE] = useState('')
  const depts = useApi('/api/v1/departments')
  const sum = useApi(`/api/v1/attendance/summary?day=${day}${dept ? '&department_id=' + dept : ''}`, [day, dept])
  const items = sum.data?.items || []
  const exportCsv = async () => {
    setE('')
    try {
      const r: Response = await api(`/api/v1/attendance/export.csv?day_from=${from}&day_to=${to}${dept ? '&department_id=' + dept : ''}`, { raw: true })
      const blob = await r.blob(), url = URL.createObjectURL(blob), a = document.createElement('a')
      a.href = url; a.download = `attendance_${from}_${to}.csv`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000)
    } catch (x) { setE(errText(x)) }
  }
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="top"><div><h1>تقارير الحضور</h1><div className="mute">أول دخول وآخر خروج وساعات العمل والاستراحات لكل موظف ضمن نطاق صلاحيتك.</div></div></div>
      <div className="row">
        <label className="f" style={{ width: 170 }}><span>اليوم</span><input type="date" value={day} onChange={x => setDay(x.target.value)} /></label>
        <label className="f" style={{ width: 200 }}><span>القسم</span><select value={dept} onChange={x => setDept(x.target.value)}><option value="">كل الأقسام</option>{depts.data?.items.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      </div>
      <div className="metrics">
        <div className="metric"><b>{items.filter((i: any) => i.first_in).length}/{items.length}</b><span>حضروا</span></div>
        <div className="metric"><b>{items.filter((i: any) => i.late).length}</b><span>متأخرون</span></div>
        <div className="metric"><b>{(items.reduce((a: number, i: any) => a + i.worked_seconds, 0) / 3600).toFixed(1)}</b><span>إجمالي الساعات</span></div>
        <div className="metric"><b>{(items.reduce((a: number, i: any) => a + i.break_seconds, 0) / 3600).toFixed(1)}</b><span>ساعات الاستراحة</span></div>
      </div>
      <div className="card scroll" style={{ padding: 0 }}><table>
        <thead><tr><th>الموظف</th><th>القسم</th><th>أول دخول</th><th>آخر خروج</th><th>العمل</th><th>الاستراحات</th><th>الحالة الآن</th></tr></thead>
        <tbody>{items.map((i: any) => <tr key={i.employee_id}>
          <td>{i.name} {i.is_demo && <span className="demo-badge">تجريبي</span>}</td><td>{i.department || '—'}</td>
          <td className="num" style={i.late ? { color: '#ff9d7a' } : undefined}>{fmtTime(i.first_in)}{i.late ? ' · متأخر' : ''}</td><td className="num">{i.last_out ? fmtTime(i.last_out) : i.first_in ? 'لم يغادر' : '—'}</td>
          <td className="num">{dur(i.worked_seconds)}</td><td className="num">{dur(i.break_seconds)}</td><td><StatePill state={i.state} /></td></tr>)}
          {items.length === 0 && <tr><td colSpan={7} className="mute">لا توجد بيانات.</td></tr>}</tbody></table></div>
      {s.can('attendance.export') && <div className="card row">
        <b>تصدير CSV</b>
        <label className="f" style={{ width: 160 }}><span>من</span><input type="date" value={from} onChange={x => setFrom(x.target.value)} /></label>
        <label className="f" style={{ width: 160 }}><span>إلى</span><input type="date" value={to} onChange={x => setTo(x.target.value)} /></label>
        <button className="btn p" onClick={exportCsv} style={{ alignSelf: 'end' }}>تنزيل الملف</button>
        {e && <div className="err">{e}</div>}
      </div>}
    </div>
  )
}
