import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams, Link } from 'react-router-dom'
import { api, errText } from '../api'
import { useSession } from '../session'

export default function AcceptInvite() {
  const [q] = useSearchParams(), t = q.get('t') || '', s = useSession(), nav = useNavigate()
  const [info, setInfo] = useState<any>(null), [e, setE] = useState(''), [name, setName] = useState(''), [pw, setPw] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { api('/api/v1/invitations/preview', { body: { token: t }, org: false }).then(i => { setInfo(i); setName(i.full_name || '') }).catch(x => setE(errText(x))) }, [t])
  const sameUser = s.user && info && s.user.email === info.email
  const accept = async (ev: React.FormEvent) => {
    ev.preventDefault(); setBusy(true); setE('')
    try {
      const body: any = { token: t }
      if (!sameUser) { body.password = pw; if (!info.has_account) body.full_name = name }
      const r = await api('/api/v1/invitations/accept', { body, org: false })
      await s.adopt(r.access_token, r.organization_id); nav('/app/me')
    } catch (x) { setE(errText(x)) } finally { setBusy(false) }
  }
  return (
    <div className="pub"><Link to="/" aria-label="إنجاز: الرئيسية" style={{ marginBottom: 18 }}><img src="/brand/injaz-logo.svg" alt="إنجاز Injaz" style={{ height: 48, display: "block" }} /></Link><form className="card authcard" onSubmit={accept}>
      {!info && !e && <div className="mute">جارٍ التحقق من الدعوة…</div>}
      {e && !info && <><h1>الدعوة غير صالحة</h1><div className="err">{e}</div></>}
      {info && <>
        <div className="row">{info.organization.logo && <img src={info.organization.logo} alt="" style={{ width: 44, height: 44, borderRadius: 10 }} />}<div><h1 style={{ margin: 0 }}>{info.organization.name}</h1><div className="mute small">دعوة للانضمام بدور: {info.role}</div></div></div>
        <p className="mute">الدعوة مرسلة إلى <b className="ltr">{info.email_masked}</b>.</p>
        {s.user && !sameUser && <div className="err">أنت مسجّل الدخول بحساب آخر. سجّل الخروج أولاً لقبول هذه الدعوة.</div>}
        {sameUser ? <p>سيتم إضافة هذه الشركة إلى حسابك الحالي.</p> : info.has_account
          ? <label className="f"><span>كلمة مرور حسابك الحالي</span><input type="password" value={pw} onChange={x => setPw(x.target.value)} required /></label>
          : <div style={{ display: 'grid', gap: 10 }}>
            <label className="f"><span>اسمك الكامل</span><input value={name} onChange={x => setName(x.target.value)} required minLength={2} /></label>
            <label className="f"><span>أنشئ كلمة مرور (10 أحرف على الأقل)</span><input type="password" autoComplete="new-password" value={pw} onChange={x => setPw(x.target.value)} required minLength={10} /></label></div>}
        {e && <div className="err" style={{ marginTop: 10 }}>{e}</div>}
        <button className="btn p" style={{ marginTop: 14, width: '100%' }} disabled={busy || (s.user && !sameUser)}>{busy ? 'جارٍ القبول…' : 'قبول الدعوة'}</button>
      </>}
    </form></div>
  )
}
