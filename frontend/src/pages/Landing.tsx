import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../api'
import { useSession } from '../session'

export default function Landing() {
  const s = useSession(), nav = useNavigate()
  const [demo, setDemo] = useState<any>(null)
  useEffect(() => { api('/api/v1/demo/accounts', { org: false }).then(setDemo).catch(() => {}) }, [])
  return (
    <div className="pub" style={{ alignItems: 'start' }}>
      <div style={{ width: 'min(1100px,100%)', paddingTop: 'clamp(10px,6vh,70px)' }}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 40 }}>
          <div className="row"><div style={{ width: 38, height: 38, borderRadius: 10, background: 'var(--teal)', display: 'grid', placeItems: 'center', color: 'var(--teal-ink)', fontWeight: 700 }}>VC</div><b style={{ fontSize: 18 }}>الشركة الافتراضية</b></div>
          <div className="row">
            {s.user ? <button className="btn p" onClick={() => nav('/app')}>الدخول إلى مساحة العمل</button>
              : <><Link className="btn" to="/login">تسجيل الدخول</Link><Link className="btn p" to="/register">سجّل شركتك</Link></>}
          </div>
        </div>
        <div className="grid2" style={{ alignItems: 'center', gap: 32 }}>
          <div>
            <h1 style={{ fontSize: 'clamp(30px,4.5vw,48px)', lineHeight: 1.1 }}>مكتب حقيقي لفريقك البعيد — بثلاثة أبعاد</h1>
            <p className="mute" style={{ fontSize: 17, maxWidth: 560 }}>كل شركة تحصل على مكتبها الافتراضي الخاص: موظفون بشخصيات قابلة للتخصيص بملابس عربية ورسمية، يدخلون المكتب عند تسجيل الحضور، يجلسون على مكاتبهم، ويغادرون عند انتهاء الدوام — بحالات مباشرة من نظام حضور شفاف.</p>
            <div className="row" style={{ marginTop: 18 }}>
              <Link className="btn p" to="/register">ابدأ تجربة مجانية</Link>
              <Link className="btn" to="/login">لدي حساب</Link>
              <Link className="btn ghost" to="/platform">إدارة المنصة</Link>
            </div>
          </div>
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <svg viewBox="0 0 520 320" style={{ display: 'block', width: '100%', height: 'auto', background: '#12181e' }} aria-label="مخطط مكتب افتراضي">
              <defs><linearGradient id="fl" x1="0" x2="1"><stop offset="0" stopColor="#3b2f25" /><stop offset="1" stopColor="#5a4636" /></linearGradient></defs>
              <polygon points="60,250 260,310 470,230 270,175" fill="url(#fl)" />
              <polygon points="60,250 270,175 270,60 60,130" fill="#1e262e" /><polygon points="270,175 470,230 470,110 270,60" fill="#26303a" />
              {[0, 1, 2, 3].map(i => <rect key={i} x={295 + i * 42} y={88 + i * 12} width="30" height="70" fill="#7fa6c8" opacity=".55" transform={`skewY(15)`} />)}
              {[[150, 220], [205, 236], [260, 252], [210, 200], [265, 216], [320, 232]].map(([x, y], i) => (
                <g key={i}><polygon points={`${x - 26},${y} ${x},${y + 8} ${x + 26},${y - 2} ${x},${y - 10}`} fill="#e9e6df" /><rect x={x - 6} y={y - 26} width="12" height="14" fill="#111" />
                  <circle cx={x + 10} cy={y - 16} r="7" fill={['#2ec4a6', '#2ec4a6', '#f08a3c', '#2ec4a6', '#9b7bff', '#e6c34a'][i]} /><rect x={x + 5} y={y - 9} width="10" height="16" rx="4" fill={i % 2 ? '#f6f5f1' : '#1f2633'} /></g>))}
              <rect x="372" y="250" width="60" height="18" rx="9" fill="#2ec4a6" /><text x="402" y="263" fill="#05241e" fontSize="11" textAnchor="middle">مباشر</text>
            </svg>
          </div>
        </div>
        <div className="grid3" style={{ marginTop: 40 }}>
          {[['شركات مستقلة', 'كل شركة معزولة تماماً: مكتبها، موظفوها، بياناتها واشتراكها.'], ['شخصيات بهويتك', 'ثوب وغترة وشماغ وعقال وبشت، عباية وحجاب، وملابس رسمية وعصرية.'], ['حضور شفاف', 'دخول، خروج، استراحات وحالات لحظية — بلا تسجيل لضغطات المفاتيح ولا مراقبة مخفية.']].map(([t, d]) => (
            <div className="card" key={t}><h2 style={{ margin: '0 0 6px' }}>{t}</h2><div className="mute">{d}</div></div>))}
        </div>
        {demo?.accounts?.length > 0 && (
          <div className="card" style={{ marginTop: 28 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>حسابات تجريبية جاهزة</h2><span className="demo-badge">بيانات تجريبية معلنة</span></div>
            <p className="mute small">كلمة المرور لجميع الحسابات التجريبية: <b className="ltr">{demo.password_hint}</b> — هذه شركات وهمية لأغراض العرض فقط.</p>
            <div className="scroll"><table><thead><tr><th>الشركة</th><th>الدور</th><th>الاسم</th><th>البريد</th></tr></thead><tbody>
              {demo.accounts.map((a: any) => <tr key={a.email + a.company}><td>{a.company}</td><td>{a.role}</td><td>{a.name}</td><td className="ltr">{a.email}</td></tr>)}
            </tbody></table></div>
          </div>)}
      </div>
    </div>
  )
}
