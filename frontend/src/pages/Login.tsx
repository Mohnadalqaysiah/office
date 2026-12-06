import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { errText } from '../api'
import { useSession } from '../session'

export default function Login() {
  const s = useSession(), nav = useNavigate(), [q] = useSearchParams()
  const [email, setEmail] = useState(''), [pw, setPw] = useState(''), [e, setE] = useState(''), [busy, setBusy] = useState(false)
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault(); setBusy(true); setE('')
    try { await s.login(email.trim(), pw); nav(q.get('next') || '/app') } catch (x) { setE(errText(x)) } finally { setBusy(false) }
  }
  return (
    <div className="pub"><Link to="/" aria-label="إنجاز: الرئيسية" style={{ marginBottom: 18 }}><img src="/brand/injaz-logo.svg" alt="إنجاز Injaz" style={{ height: 48, display: "block" }} /></Link><form className="card authcard" onSubmit={submit}>
      <h1>تسجيل الدخول</h1><p className="mute">ادخل إلى مساحة عمل شركتك.</p>
      <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
        <label className="f"><span>البريد الإلكتروني</span><input type="email" autoComplete="email" className="ltr" value={email} onChange={x => setEmail(x.target.value)} required /></label>
        <label className="f"><span>كلمة المرور</span><input type="password" autoComplete="current-password" value={pw} onChange={x => setPw(x.target.value)} required /></label>
        {e && <div className="err">{e}</div>}
        <button className="btn p" disabled={busy}>{busy ? 'جارٍ الدخول…' : 'دخول'}</button>
        <div className="mute small">ليس لديك حساب؟ <Link to="/register">سجّل شركتك</Link> · <Link to="/">الحسابات التجريبية</Link></div>
      </div>
    </form></div>
  )
}
