import { useState } from 'react'
import { api, errText } from '../../api'
import { useSession } from '../../session'
import { useApi } from '../../components/ui'

const ENT: [string, string][] = [['max_employees', 'الموظفون'], ['max_departments', 'الأقسام'], ['max_floors', 'الطوابق'], ['retention.activity_days', 'حفظ سجل النشاط (يوم)'], ['monitoring.app_metadata', 'اسم التطبيق النشط'], ['avatars.custom_collections', 'أزياء الشركة المخصصة']]
const v = (x: any) => x === -1 ? 'غير محدود' : x === true ? '✓' : x === false ? '—' : x

export default function Subscription() {
  const s = useSession()
  const sub = useApi('/api/v1/subscription')
  const [e, setE] = useState(''), [ok, setOk] = useState('')
  const d = sub.data
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="top"><div><h1>الاشتراك</h1><div className="mute">الحدود تُفرض على الخادم. بوابة الدفع مرحلة لاحقة — تغيير الباقة الآن يُسجَّل بانتظار إعداد الدفع.</div></div></div>
      {d && <div className="metrics">
        <div className="metric"><b>{d.plan_name}</b><span>الباقة الحالية · {d.status}</span></div>
        <div className="metric"><b className="num">{d.seats.active}/{v(d.entitlements.max_employees)}</b><span>المقاعد المستخدمة</span></div>
        <div className="metric"><b className="num">{d.seats.pending}</b><span>دعوات معلّقة (تحجز مقاعد)</span></div>
        {d.trial_ends_at && <div className="metric"><b className="num">{new Date(d.trial_ends_at).toLocaleDateString('ar-JO-u-nu-latn')}</b><span>نهاية التجربة</span></div>}
      </div>}
      {e && <div className="err">{e}</div>}{ok && <div className="ok">{ok}</div>}
      <div className="grid3">{d?.plans.filter((p: any) => p.key !== 'FREE_TRIAL').map((p: any) => (
        <div className="card" key={p.key} style={{ borderColor: p.key === d.plan ? 'var(--teal)' : undefined, display: 'grid', gap: 8 }}>
          <h2 style={{ margin: 0 }}>{p.name_ar}</h2>
          <div><b style={{ fontSize: 22 }}>{p.price_monthly != null ? `${p.price_monthly} ${p.currency}` : 'حسب الاتفاق'}</b> <span className="mute small">{p.price_monthly != null ? '/ موظف / شهر' : ''}</span></div>
          <table><tbody>{ENT.map(([k, l]) => <tr key={k}><td className="mute small">{l}</td><td className="num">{v(p.entitlements[k])}</td></tr>)}</tbody></table>
          {p.key === d.plan ? <span className="pill" style={{ background: 'var(--teal)', justifySelf: 'start' }}>باقتك الحالية</span>
            : s.can('billing.manage') && <button className="btn" onClick={async () => { setE(''); setOk(''); try { await api('/api/v1/subscription/change-plan', { body: { plan_key: p.key } }); setOk('تم تغيير الباقة'); sub.reload() } catch (x) { setE(errText(x)) } }}>التحويل لهذه الباقة</button>}
        </div>))}</div>
    </div>
  )
}
