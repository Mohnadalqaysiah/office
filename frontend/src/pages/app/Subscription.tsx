import { useState } from 'react'
import { api, errText } from '../../api'
import { useSession } from '../../session'
import { useApi } from '../../components/ui'

const ENT: [string, string][] = [['max_employees', 'الموظفون'], ['max_departments', 'الأقسام'], ['max_floors', 'الطوابق'], ['retention.activity_days', 'حفظ سجل النشاط (يوم)'], ['monitoring.app_metadata', 'اسم التطبيق النشط'], ['avatars.custom_collections', 'أزياء الشركة المخصصة']]
const STATUS: Record<string, string> = { TRIALING: 'فترة تجربة', ACTIVE: 'فعّالة', EXPIRED: 'انتهت التجربة', PAST_DUE: 'متأخرة الدفع', GRACE: 'فترة سماح', CANCELED: 'ملغاة' }
const v = (x: any) => x === -1 ? 'غير محدود' : x === true ? '✓' : x === false ? '—' : x

export default function Subscription() {
  const s = useSession()
  const sub = useApi('/api/v1/subscription')
  const [e, setE] = useState(''), [ok, setOk] = useState(''), [note, setNote] = useState('')
  const d = sub.data
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="top"><div><h1>الاشتراك</h1><div className="mute">اختر الباقة وأرسل طلباً لإدارة المنصة. تتفعّل الباقة بعد موافقة الإدارة والتواصل معك بخصوص الدفع.</div></div></div>
      {d && <div className="metrics">
        <div className="metric"><b>{d.plan_name}</b><span>الباقة الحالية · {STATUS[d.status] || d.status}</span></div>
        <div className="metric"><b className="num">{d.seats.active}/{v(d.entitlements.max_employees)}</b><span>المقاعد المستخدمة</span></div>
        <div className="metric"><b className="num">{d.seats.pending}</b><span>دعوات معلّقة (تحجز مقاعد)</span></div>
        {d.trial_ends_at && ['TRIALING', 'EXPIRED'].includes(d.status) && <div className="metric"><b className="num">{new Date(d.trial_ends_at).toLocaleDateString('ar-JO-u-nu-latn')}</b><span>نهاية التجربة</span></div>}
      </div>}
      {d?.status === 'EXPIRED' && !d.requested_plan && <div className="err">انتهت الفترة التجريبية. اطلب باقة لتتمكن من إضافة موظفين جدد. بياناتك محفوظة.</div>}
      {d?.requested_plan && <div className="card" style={{ borderColor: 'var(--amber)', display: 'grid', gap: 8 }}>
        <b>طلبك لباقة «{d.requested_plan_name}» قيد المراجعة لدى إدارة المنصة</b>
        <span className="mute small">أُرسل في {new Date(d.requested_at).toLocaleString('ar-JO-u-nu-latn')}{d.request_note ? ` · ملاحظتك: ${d.request_note}` : ''}. ستتواصل معك الإدارة وتتفعّل الباقة بعد الموافقة.</span>
        {s.can('billing.manage') && <button className="btn s" style={{ justifySelf: 'start' }} onClick={async () => { setE(''); setOk(''); try { await api('/api/v1/subscription/plan-request', { method: 'DELETE' }); setOk('تم إلغاء الطلب'); sub.reload() } catch (x) { setE(errText(x)) } }}>إلغاء الطلب</button>}
      </div>}
      {e && <div className="err">{e}</div>}{ok && <div className="ok">{ok}</div>}
      {s.can('billing.manage') && !d?.requested_plan && <label className="f" style={{ maxWidth: 420 }}><span>ملاحظة للإدارة مع الطلب (اختياري): عدد الموظفين، طريقة الدفع المفضلة، رقم التواصل…</span><input value={note} maxLength={300} onChange={x => setNote(x.target.value)} /></label>}
      <div className="grid3">{d?.plans.filter((p: any) => p.key !== 'FREE_TRIAL').map((p: any) => (
        <div className="card" key={p.key} style={{ borderColor: p.key === d.plan ? 'var(--teal)' : undefined, display: 'grid', gap: 8 }}>
          <h2 style={{ margin: 0 }}>{p.name_ar}</h2>
          <div><b style={{ fontSize: 22 }}>{p.price_monthly != null ? `${p.price_monthly} ${p.currency}` : 'حسب الاتفاق'}</b> <span className="mute small">{p.price_monthly != null ? '/ موظف / شهر' : ''}</span></div>
          <table><tbody>{ENT.map(([k, l]) => <tr key={k}><td className="mute small">{l}</td><td className="num">{v(p.entitlements[k])}</td></tr>)}</tbody></table>
          {p.key === d.plan && d.status === 'ACTIVE' ? <span className="pill" style={{ background: 'var(--teal)', justifySelf: 'start' }}>باقتك الحالية</span>
            : p.key === d.requested_plan ? <span className="pill" style={{ background: 'var(--amber)', justifySelf: 'start' }}>بانتظار الموافقة</span>
            : s.can('billing.manage') && !d.requested_plan && <button className="btn" onClick={async () => { setE(''); setOk(''); try { await api('/api/v1/subscription/change-plan', { body: { plan_key: p.key, note: note || undefined } }); setOk('تم إرسال طلبك لإدارة المنصة'); setNote(''); sub.reload() } catch (x) { setE(errText(x)) } }}>طلب هذه الباقة</button>}
        </div>))}</div>
    </div>
  )
}
