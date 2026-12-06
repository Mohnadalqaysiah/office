import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, errText } from '../api'
import { useSession } from '../session'

const COUNTRIES = [['JO', 'الأردن'], ['SA', 'السعودية'], ['AE', 'الإمارات'], ['KW', 'الكويت'], ['QA', 'قطر'], ['BH', 'البحرين'], ['OM', 'عُمان'], ['EG', 'مصر'], ['PS', 'فلسطين'], ['US', 'الولايات المتحدة'], ['GB', 'المملكة المتحدة']]
const INDUSTRIES = [['technology', 'تقنية'], ['marketing', 'تسويق'], ['retail', 'تجارة'], ['finance', 'مالية'], ['healthcare', 'صحة'], ['education', 'تعليم'], ['consulting', 'استشارات'], ['other', 'أخرى']]
const SIZES = ['1-10', '11-50', '51-200', '201-1000', '1000+']

export default function Register() {
  const s = useSession(), nav = useNavigate()
  const [f, setF] = useState({ company_name: '', company_email: '', country: 'JO', industry: 'technology', company_size: '11-50', owner_name: '', email: '', password: '', owner_gender: 'MALE', accept_terms: false })
  const [e, setE] = useState(''), [busy, setBusy] = useState(false)
  const up = (k: string) => (x: any) => setF({ ...f, [k]: x.target.type === 'checkbox' ? x.target.checked : x.target.value })
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault(); setBusy(true); setE('')
    try { const r = await api('/api/v1/auth/register-organization', { body: f, org: false }); await s.adopt(r.access_token, r.organization_id); nav('/app/onboarding') }
    catch (x) { setE(errText(x)) } finally { setBusy(false) }
  }
  return (
    <div className="pub"><Link to="/" aria-label="إنجاز: الرئيسية" style={{ marginBottom: 18 }}><img src="/brand/injaz-logo.svg" alt="إنجاز Injaz" style={{ height: 48, display: "block" }} /></Link><form className="card" style={{ width: 'min(680px,100%)' }} onSubmit={submit}>
      <h1>سجّل شركتك</h1><p className="mute">ننشئ لك مساحة عمل مستقلة ومكتباً افتراضياً جاهزاً مع تجربة مجانية 14 يوماً.</p>
      <h3 style={{ marginTop: 14 }}>بيانات الشركة</h3>
      <div className="grid2">
        <label className="f"><span>اسم الشركة</span><input value={f.company_name} onChange={up('company_name')} required minLength={2} /></label>
        <label className="f"><span>بريد الشركة</span><input type="email" className="ltr" value={f.company_email} onChange={up('company_email')} required /></label>
        <label className="f"><span>الدولة</span><select value={f.country} onChange={up('country')}>{COUNTRIES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="f"><span>القطاع</span><select value={f.industry} onChange={up('industry')}>{INDUSTRIES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="f"><span>حجم الشركة</span><select value={f.company_size} onChange={up('company_size')}>{SIZES.map(x => <option key={x} value={x}>{x} موظف</option>)}</select></label>
      </div>
      <h3 style={{ marginTop: 16 }}>حساب المالك</h3>
      <div className="grid2">
        <label className="f"><span>الاسم الكامل</span><input value={f.owner_name} onChange={up('owner_name')} required minLength={2} /></label>
        <label className="f"><span>شخصيتك في المكتب</span><select value={f.owner_gender} onChange={up('owner_gender')}><option value="MALE">رجل</option><option value="FEMALE">امرأة</option></select></label>
        <label className="f"><span>بريدك الإلكتروني (للدخول)</span><input type="email" className="ltr" autoComplete="email" value={f.email} onChange={up('email')} required /></label>
        <label className="f"><span>كلمة المرور (10 أحرف على الأقل)</span><input type="password" autoComplete="new-password" value={f.password} onChange={up('password')} required minLength={10} /></label>
      </div>
      <label className="row" style={{ marginTop: 14, fontSize: 14 }}><input type="checkbox" style={{ width: 20, minHeight: 20 }} checked={f.accept_terms} onChange={up('accept_terms')} required /> أوافق على الشروط وسياسة الخصوصية، وأتعهد بإبلاغ الموظفين بسياسة الحضور.</label>
      {e && <div className="err" style={{ marginTop: 12 }}>{e}</div>}
      <div className="row" style={{ marginTop: 16 }}><button className="btn p" disabled={busy}>{busy ? 'جارٍ تجهيز مساحة العمل…' : 'إنشاء الشركة'}</button><Link to="/login" className="mute small">لدي حساب بالفعل</Link></div>
    </form></div>
  )
}
