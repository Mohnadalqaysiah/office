import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, errText } from '../../api'
import { useSession } from '../../session'
import { useApi } from '../../components/ui'

const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']

export default function Onboarding() {
  const s = useSession(), nav = useNavigate(), o = s.ctx!.organization
  const [step, setStep] = useState(0), [e, setE] = useState('')
  const depts = useApi('/api/v1/departments')
  const [dn, setDn] = useState(''), [st, setSt] = useState(o.settings)
  const [emails, setEmails] = useState(''), [links, setLinks] = useState<any[]>([])
  const go = async (fn: () => Promise<any>) => { setE(''); try { await fn(); return true } catch (x) { setE(errText(x)); return false } }
  const steps = ['الشعار', 'الأقسام', 'الدوام', 'دعوة الفريق', 'المكتب']
  return (
    <div style={{ maxWidth: 760, display: 'grid', gap: 16 }}>
      <div><h1>إعداد {o.name}</h1><div className="mute">مساحة عملك جاهزة ومعزولة، مع مكتب افتراضي جاهز من القالب. كل خطوة يمكن تخطيها وتعديلها لاحقاً.</div></div>
      <div className="row">{steps.map((x, i) => <button key={x} className={'chip' + (i === step ? ' on' : '')} onClick={() => setStep(i)}>{i + 1}. {x}</button>)}</div>
      {e && <div className="err">{e}</div>}
      <div className="card" style={{ display: 'grid', gap: 12 }}>
        {step === 0 && <>
          <h2>شعار الشركة</h2><div className="mute">يظهر في القائمة وعلى جدار الاستقبال في المكتب.</div>
          {o.logo && <img src={o.logo} alt="" style={{ width: 72, height: 72, borderRadius: 12, background: '#fff' }} />}
          <input type="file" accept="image/png,image/jpeg" onChange={x => { const f = x.target.files?.[0]; if (!f) return; const fd = new FormData(); fd.append('file', f); go(() => api('/api/v1/organization/logo', { form: fd, method: 'POST' }).then(() => s.reload())) }} />
        </>}
        {step === 1 && <>
          <h2>الأقسام</h2>
          <div className="row">{depts.data?.items.map((d: any) => <span key={d.id} className="chip"><span className="dot" style={{ background: d.color, marginInlineEnd: 6 }} />{d.name}</span>)}</div>
          <form className="row" onSubmit={async ev => { ev.preventDefault(); if (await go(() => api('/api/v1/departments', { body: { name: dn } }))) { setDn(''); depts.reload() } }}>
            <input placeholder="قسم جديد" value={dn} onChange={x => setDn(x.target.value)} required style={{ maxWidth: 260 }} /><button className="btn">إضافة</button></form>
        </>}
        {step === 2 && <>
          <h2>أيام وساعات العمل</h2>
          <div className="row">{DAYS.map((d, i) => <label key={i} className="row" style={{ gap: 4 }}><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={st.working_days?.includes(i)} onChange={x => setSt({ ...st, working_days: x.target.checked ? [...st.working_days, i] : st.working_days.filter((y: number) => y !== i) })} />{d}</label>)}</div>
          <div className="grid3"><label className="f"><span>من</span><input type="time" value={st.work_start} onChange={x => setSt({ ...st, work_start: x.target.value })} /></label>
            <label className="f"><span>إلى</span><input type="time" value={st.work_end} onChange={x => setSt({ ...st, work_end: x.target.value })} /></label>
            <label className="f"><span>سماحية التأخير</span><input type="number" value={st.grace_minutes} onChange={x => setSt({ ...st, grace_minutes: +x.target.value })} /></label></div>
          <button className="btn p" style={{ justifySelf: 'start' }} onClick={() => go(() => api('/api/v1/organization', { method: 'PATCH', body: { settings: { working_days: st.working_days, work_start: st.work_start, work_end: st.work_end, grace_minutes: st.grace_minutes } } }).then(() => s.reload()))}>حفظ</button>
          <div className="mute small">سياسة المراقبة الافتراضية: "الحضور فقط" (حضور، نبضات، كشف خمول). يمكن تعديلها من صفحة السياسات.</div>
        </>}
        {step === 3 && <>
          <h2>دعوة الفريق</h2>
          <textarea className="ltr" rows={4} placeholder="name@company.com" value={emails} onChange={x => setEmails(x.target.value)} />
          <button className="btn p" style={{ justifySelf: 'start' }} onClick={() => go(async () => { const r = await api('/api/v1/invitations/bulk', { body: { emails: emails.split(/[\s,;]+/).filter(Boolean) } }); setLinks(r.results) })}>إرسال الدعوات</button>
          {links.length > 0 && <table><tbody>{links.map((l, i) => <tr key={i}><td className="ltr">{l.email}</td><td>{l.result === 'ok' ? '✓' : l.result}</td><td>{l.accept_url && <input readOnly className="ltr" value={l.accept_url} onFocus={x => x.target.select()} style={{ fontSize: 12, minHeight: 32 }} />}</td></tr>)}</tbody></table>}
          <div className="mute small">بدون إعداد البريد على الخادم، انسخ روابط القبول وأرسلها للموظفين. للمزيد: <Link to="/app/employees">الموظفون</Link> (يشمل استيراد CSV).</div>
        </>}
        {step === 4 && <>
          <h2>مكتبك الافتراضي جاهز</h2><div className="mute">تم إنشاء مكتب من القالب الافتراضي بمكاتب مرقّمة. كل موظف يقبل الدعوة يُخصَّص له مكتب تلقائياً، ويمكنك تغيير التوزيع من صفحة الموظفين.</div>
          <div className="row"><button className="btn p" onClick={async () => { await go(() => api('/api/v1/organization', { method: 'PATCH', body: { onboarding_completed: true } })); await s.reload(); nav('/office') }}>إنهاء الإعداد وفتح المكتب</button>
            <Link className="btn" to="/app/avatar">تصميم شخصيتي أولاً</Link></div>
        </>}
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <button className="btn ghost" disabled={step === 0} onClick={() => setStep(step - 1)}>السابق</button>
          {step < 4 && <button className="btn" onClick={() => setStep(step + 1)}>التالي</button>}
        </div>
      </div>
    </div>
  )
}
