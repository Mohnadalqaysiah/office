import { useState } from 'react'
import { api, errText } from '../../api'
import { useApi, fmtTime, fmtDate } from '../../components/ui'
import { useSession } from '../../session'
import ComputerSetup, { useComputer } from '../../components/ComputerSetup'
import { isMobile } from '../../device'

// Desktop app builds are published by the GitHub workflow (.github/workflows/desktop-app.yml) as release assets.
const DL = (import.meta.env.VITE_DESKTOP_DOWNLOADS as string) || 'https://github.com/Mohnadalqaysiah/office/releases/latest/download/'
const STATUS: Record<string, [string, string]> = { ACTIVE: ['معتمد', 'var(--teal)'], PENDING: ['بانتظار موافقة المدير', 'var(--amber)'], REVOKED: ['ملغى', '#888'] }

export default function Devices() {
  const s = useSession()
  const d = useApi('/api/v1/me/devices')
  const comp = useComputer()
  const [code, setCode] = useState<any>(null), [e, setE] = useState('')
  const required = s.ctx!.organization.settings?.device_mode === 'registered'
  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 860 }}>
      <div className="top"><div><h1>أجهزتي وتطبيق الحضور</h1><div className="mute">سجّل حضورك من كمبيوتر العمل بإحدى طريقتين. كل ما يُرسل يظهر لك في صفحة "حضوري وعملي".</div></div></div>

      <div className="card" style={{ display: 'grid', gap: 10 }}>
        <h2>الطريقة 1: من المتصفح على هذا الكمبيوتر (بدون تثبيت)</h2>
        <div className="mute">الأسهل: اعتمد هذا الكمبيوتر مرة واحدة من Chrome أو Edge، ثم سجّل حضورك من صفحة "حضوري وعملي" واترك الصفحة مفتوحة أثناء الدوام.</div>
      </div>
      <ComputerSetup comp={comp} required={required} />

      <div className="card" style={{ display: 'grid', gap: 12 }}>
        <h2>الطريقة 2: تطبيق الحضور للكمبيوتر</h2>
        <div className="mute">يعمل في الخلفية بجانب الساعة ويبدأ مع تشغيل الكمبيوتر، فلا تحتاج لإبقاء المتصفح مفتوحاً.</div>
        {isMobile() ? <div className="mute small">افتح هذه الصفحة من الكمبيوتر لتحميل التطبيق.</div> : <>
          <ol style={{ margin: 0, paddingInlineStart: 20, display: 'grid', gap: 8 }}>
            <li>حمّل التطبيق:
              <div className="row" style={{ marginTop: 6 }}><a className="btn" href={DL + 'VirtualOffice-Windows.zip'}>ويندوز</a><a className="btn" href={DL + 'VirtualOffice-macOS.zip'}>ماك</a></div>
              <div className="mute small" style={{ marginTop: 4 }}>ويندوز: فك الضغط وافتح الملف. إذا ظهرت رسالة "Windows protected your PC" اضغط More info ثم Run anyway. ماك: كليك يمين على التطبيق ثم "فتح".</div></li>
            <li>اضغط الزر لإنشاء رمز الربط، وانسخه في التطبيق:
              <div className="row" style={{ marginTop: 6 }}><button className="btn p" onClick={async () => { setE(''); try { setCode(await api('/api/v1/me/devices/enrollment-code', { method: 'POST' })) } catch (x) { setE(errText(x)) } }}>إنشاء رمز ربط</button></div>
              {code && <div className="ok" style={{ marginTop: 8, display: 'grid', gap: 4, textAlign: 'center' }}>
                <span className="ltr" style={{ fontSize: 28, letterSpacing: 4, fontWeight: 700 }}>{code.code}</span>
                <span className="small">صالح 10 دقائق ولمرة واحدة.{code.needs_approval ? ' بعد الربط يحتاج الجهاز موافقة مديرك.' : ''}</span>
                <span className="small ltr mute">{location.origin}</span></div>}</li>
            <li>اضغط "بدء العمل" من التطبيق عند بداية الدوام.</li>
          </ol>
          {e && <div className="err">{e}</div>}</>}
      </div>

      <div className="card"><h2>أجهزتي</h2><div className="scroll"><table><thead><tr><th>الجهاز</th><th>النوع</th><th>التسجيل</th><th>آخر اتصال</th><th>الحالة</th><th></th></tr></thead><tbody>
        {d.data?.items.map((x: any) => <tr key={x.id}><td>{x.name}<div className="mute small">{x.os}</div></td><td className="small">{x.kind === 'BROWSER' ? 'متصفح' : 'تطبيق'}</td><td className="small">{fmtDate(x.enrolled_at)}</td>
          <td className="small">{x.last_seen_at ? fmtDate(x.last_seen_at) + ' ' + fmtTime(x.last_seen_at) : '—'}</td>
          <td><span className="pill" style={{ background: STATUS[x.status]?.[1] }}>{STATUS[x.status]?.[0] || x.status}</span></td>
          <td>{x.status !== 'REVOKED' && <button className="btn s d" onClick={async () => { await api(`/api/v1/me/devices/${x.id}/revoke`, { method: 'POST' }); d.reload(); comp.reload() }}>إزالة</button>}</td></tr>)}
        {d.data?.items.length === 0 && <tr><td colSpan={6} className="mute">لا توجد أجهزة معتمدة بعد.</td></tr>}</tbody></table></div></div>
    </div>
  )
}
