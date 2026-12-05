import { useState } from 'react'
import { api, errText } from '../../api'
import { useSession } from '../../session'

export default function Settings() {
  const s = useSession(), o = s.ctx!.organization
  const [f, setF] = useState({ name: o.name, name_en: o.name_en || '', timezone: o.timezone })
  const [msg, setMsg] = useState<[string, string] | null>(null)
  const go = async (fn: () => Promise<any>, m = 'تم الحفظ') => { setMsg(null); try { await fn(); await s.reload(); setMsg(['ok', m]) } catch (x) { setMsg(['err', errText(x)]) } }
  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 760 }}>
      <div className="top"><div><h1>إعدادات الشركة</h1><div className="mute">المعرّف: <span className="ltr">{o.slug}</span> · الدولة: {o.country} · الحالة: {o.status}</div></div></div>
      {msg && <div className={msg[0]}>{msg[1]}</div>}
      <div className="card" style={{ display: 'grid', gap: 12 }}>
        <h2>الملف التعريفي</h2>
        <div className="grid2">
          <label className="f"><span>اسم الشركة</span><input value={f.name} onChange={x => setF({ ...f, name: x.target.value })} /></label>
          <label className="f"><span>Company name (EN)</span><input className="ltr" value={f.name_en} onChange={x => setF({ ...f, name_en: x.target.value })} /></label>
          <label className="f"><span>المنطقة الزمنية</span><input className="ltr" value={f.timezone} onChange={x => setF({ ...f, timezone: x.target.value })} /></label>
        </div>
        <button className="btn p" style={{ justifySelf: 'start' }} onClick={() => go(() => api('/api/v1/organization', { method: 'PATCH', body: { name: f.name, name_en: f.name_en || null, timezone: f.timezone } }))}>حفظ</button>
      </div>
      <div className="card" style={{ display: 'grid', gap: 12 }}>
        <h2>الشعار</h2>
        <div className="row">{o.logo && <img src={o.logo} alt="الشعار الحالي" style={{ width: 64, height: 64, borderRadius: 12, background: '#fff' }} />}
          <input type="file" accept="image/png,image/jpeg" onChange={x => { const file = x.target.files?.[0]; if (!file) return; const fd = new FormData(); fd.append('file', file); go(() => api('/api/v1/organization/logo', { form: fd, method: 'POST' }), 'تم تحديث الشعار') }} style={{ maxWidth: 320 }} /></div>
        <div className="mute small">PNG أو JPG حتى 2MB — يُعاد ترميزه على الخادم.</div>
      </div>
      {o.settings?.demo && <div className="card" style={{ display: 'grid', gap: 10 }}>
        <h2>محاكاة الموظفين التجريبيين <span className="demo-badge">شركة تجريبية</span></h2>
        <div className="mute">عند التفعيل، يرسل الخادم أحداث حضور تجريبية للموظفين المعلّمين كتجريبيين فقط (دخول، عمل، خمول، استراحة، اجتماع، انقطاع، مغادرة) عبر نفس محرك التحقق المستخدم للأحداث الحقيقية.</div>
        <label className="row"><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={!!o.settings.demo_simulation} onChange={x => go(() => api('/api/v1/organization', { method: 'PATCH', body: { settings: { demo_simulation: x.target.checked } } }))} />تشغيل المحاكاة</label>
      </div>}
    </div>
  )
}
