import { useState } from 'react'
import { api, errText } from '../../api'
import { useApi, fmtTime, fmtDate } from '../../components/ui'

export default function Devices() {
  const d = useApi('/api/v1/me/devices')
  const [code, setCode] = useState<string | null>(null), [e, setE] = useState('')
  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 820 }}>
      <div className="top"><div><h1>أجهزتي وتطبيق الحضور</h1><div className="mute">تطبيق الحضور يرسل أحداثاً موقّعة من جهازك. يمكنك رؤية كل ما يرسله في صفحة "حضوري وعملي".</div></div></div>
      <div className="card" style={{ display: 'grid', gap: 10 }}>
        <h2>1. تحميل تطبيق الحضور (نسخة تجريبية)</h2>
        <div className="mute">نسخة MVP مكتوبة بـ Python تعمل على Windows وmacOS وLinux: تسجيل جهاز آمن بمفتاح Ed25519، نبضات، كشف خمول على مستوى النظام (دون تسجيل محتوى)، وتخزين مؤقت عند انقطاع الإنترنت. تطبيق Tauri النهائي مرحلة لاحقة.</div>
        <div className="row"><a className="btn" href="/downloads/vc_agent.py" download>تحميل vc_agent.py</a><a className="btn ghost" href="/downloads/AGENT_README.md" download>تعليمات التشغيل</a></div>
      </div>
      <div className="card" style={{ display: 'grid', gap: 10 }}>
        <h2>2. ربط جهاز جديد</h2>
        <div className="mute">أنشئ رمز ربط (صالح 10 دقائق ولمرة واحدة) ثم أدخله في التطبيق: <code className="ltr">python vc_agent.py enroll {location.origin} CODE</code></div>
        <button className="btn p" style={{ justifySelf: 'start' }} onClick={async () => { setE(''); try { setCode((await api('/api/v1/me/devices/enrollment-code', { method: 'POST' })).code) } catch (x) { setE(errText(x)) } }}>إنشاء رمز ربط</button>
        {code && <div className="ok" style={{ fontSize: 22, letterSpacing: 3, textAlign: 'center' }}><span className="ltr">{code}</span></div>}
        {e && <div className="err">{e}</div>}
      </div>
      <div className="card"><h2>أجهزتي</h2><table><thead><tr><th>الجهاز</th><th>النظام</th><th>التسجيل</th><th>آخر اتصال</th><th>الحالة</th><th></th></tr></thead><tbody>
        {d.data?.items.map((x: any) => <tr key={x.id}><td>{x.name}</td><td>{x.os}</td><td>{fmtDate(x.enrolled_at)}</td><td>{x.last_seen_at ? fmtDate(x.last_seen_at) + ' ' + fmtTime(x.last_seen_at) : '—'}</td><td>{x.status === 'ACTIVE' ? 'نشط' : 'ملغى'}</td>
          <td>{x.status === 'ACTIVE' && <button className="btn s d" onClick={async () => { await api(`/api/v1/me/devices/${x.id}/revoke`, { method: 'POST' }); d.reload() }}>إلغاء الربط</button>}</td></tr>)}
        {d.data?.items.length === 0 && <tr><td colSpan={6} className="mute">لا توجد أجهزة مرتبطة.</td></tr>}</tbody></table></div>
    </div>
  )
}
