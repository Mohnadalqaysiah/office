import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { SiteLayout } from './public/Site'
import { AttendanceScene, ChatScene, HeroScene, PrivacyScene, ReportsScene } from './public/Scenes'

const money = (p: any) => p.price_monthly == null ? 'حسب الطلب' : `${p.price_monthly}`

export default function Landing() {
  const [plans, setPlans] = useState<any[]>([]), [demo, setDemo] = useState<any>(null)
  useEffect(() => {
    api('/api/v1/plans/public', { org: false }).then(d => setPlans(d.items)).catch(() => {})
    api('/api/v1/demo/accounts', { org: false }).then(setDemo).catch(() => {})
  }, [])
  return (
    <SiteLayout>
      {/* ---------- hero ---------- */}
      <section className="hero"><div className="wrap">
        <div>
          <span className="eyebrow rv"><i />منصة عربية لفرق العمل عن بُعد</span>
          <h1 className="display rv d1">فريقك حاضر.<br />و<em>إنجازك</em> واضح.</h1>
          <p className="lead rv d2">إنجاز تجمع الحضور الذكي، ومكتباً افتراضياً ثلاثي الأبعاد، والمحادثات والاجتماعات الصوتية في مكان واحد. تعرف من يعمل الآن، دون كاميرات ودون مراقبة مخفية.</p>
          <div className="row rv d3" style={{ marginTop: 26, gap: 12 }}>
            <Link className="btn p xl" to="/register">ابدأ تجربتك المجانية</Link>
            <a className="btn xl" href="#features">شاهد المزايا</a>
          </div>
          <div className="trust rv d3"><span>14 يوماً مجاناً</span><span>بدون بطاقة دفع</span><span>بالعربية بالكامل</span></div>
        </div>
        <div className="rv d2"><HeroScene /></div>
      </div></section>

      {/* ---------- facts ---------- */}
      <section className="facts"><div className="wrap">
        {[['30 ثانية', 'نبضة حضور من الجهاز المعتمد'], ['8', 'أشخاص في الغرفة الصوتية'], ['0', 'كاميرات أو لقطات شاشة'], ['3D', 'مكتب حيّ لكل شركة']].map(([b, s], i) =>
          <div key={i} className={'rv d' + i}><b>{b}</b><span>{s}</span></div>)}
      </div></section>

      {/* ---------- features ---------- */}
      <section className="section" id="features"><div className="wrap">
        <span className="eyebrow rv"><i />المزايا</span>
        <h2 className="sec-title rv d1">كل ما يحتاجه فريق يعمل عن بُعد،<br />دون أن يشعر أنه <em>مراقَب</em>.</h2>

        <div className="feat">
          <div className="rv"><h3 style={{ color: 'var(--red)', margin: 0 }}>الحضور الذكي</h3>
            <h2 className="sec-title" style={{ fontSize: 'clamp(26px,3vw,36px)' }}>حضور من جهاز العمل فقط</h2>
            <p className="lead">يسجّل الموظف حضوره بضغطة من كمبيوتر معتمد: متصفح موثّق أو تطبيق إنجاز لويندوز وماك. المدير يوافق على الأجهزة، والموبايل لمن تمنحه الإذن فقط.</p>
            <ul><li>كشف الخمول على مستوى الجهاز، بإذن الموظف</li><li>تنبيه عند تسجيل الحضور من شبكة أو دولة غير معتادة</li><li>استراحات واجتماعات وانصراف بضغطة</li></ul></div>
          <div className="feat-art rv d1"><AttendanceScene /></div>
        </div>

        <div className="feat flip">
          <div className="rv"><h3 style={{ color: 'var(--red)', margin: 0 }}>المكتب الافتراضي</h3>
            <h2 className="sec-title" style={{ fontSize: 'clamp(26px,3vw,36px)' }}>مكتب ثلاثي الأبعاد يعيش مع فريقك</h2>
            <p className="lead">كل شركة لها مكتبها: أقسام ومكاتب وغرف اجتماعات. الموظف يظهر على مكتبه حين يعمل، وينتقل لغرفة الاجتماع حين يجتمع، بشخصيات واقعية بملابس رسمية وعربية.</p>
            <ul><li>20 شخصية واقعية: بدلة، ثوب وشماغ، عباية وحجاب</li><li>تراسل أو اتصل بزميلك من مكتبه مباشرة</li><li>يعمل على الكمبيوتر والموبايل</li></ul></div>
          <div className="feat-art navy rv d1"><img className="shot" src="/brand/office-preview.jpg" alt="لقطة من المكتب الافتراضي ثلاثي الأبعاد" loading="lazy" /></div>
        </div>

        <div className="feat">
          <div className="rv"><h3 style={{ color: 'var(--red)', margin: 0 }}>التواصل</h3>
            <h2 className="sec-title" style={{ fontSize: 'clamp(26px,3vw,36px)' }}>محادثات ومكالمات واجتماعات صوتية</h2>
            <p className="lead">رسائل فورية بين الزملاء، وقناة لكل قسم، ومكالمة صوتية بضغطة، وغرف اجتماعات صوتية تبقى معك وأنت تتنقل في المنصة.</p>
            <ul><li>الصوت مباشر بين الأجهزة ومشفّر، ولا يُسجَّل</li><li>الإدارة تمنح كل ميزة لمن تريد: قادة الفرق أو أي شخص</li><li>المدير لا يقرأ الرسائل الخاصة بين الموظفين</li></ul></div>
          <div className="feat-art rv d1"><ChatScene /></div>
        </div>

        <div className="feat flip">
          <div className="rv"><h3 style={{ color: 'var(--red)', margin: 0 }}>الخصوصية أولاً</h3>
            <h2 className="sec-title" style={{ fontSize: 'clamp(26px,3vw,36px)' }}>ثقة الفريق جزء من الإنجاز</h2>
            <p className="lead">إنجاز تعرف إن كان الجهاز قيد الاستخدام، لا ماذا تفعل عليه. كل ما يُرسل عن الموظف يظهر له في صفحته، وسياسة كل شركة معلنة لموظفيها.</p></div>
          <div className="feat-art navy rv d1"><PrivacyScene /></div>
        </div>

        <div className="feat">
          <div className="rv"><h3 style={{ color: 'var(--red)', margin: 0 }}>التقارير</h3>
            <h2 className="sec-title" style={{ fontSize: 'clamp(26px,3vw,36px)' }}>أرقام واضحة لا تحتاج تفسيراً</h2>
            <p className="lead">ساعات العمل والتأخير والاستراحات والاجتماعات لكل موظف وقسم، مع تصدير CSV، وسجل تدقيق كامل لكل إجراء إداري.</p></div>
          <div className="feat-art rv d1"><ReportsScene /></div>
        </div>
      </div></section>

      {/* ---------- how ---------- */}
      <section className="section" id="how" style={{ background: '#E8DECE' }}><div className="wrap">
        <span className="eyebrow rv"><i />كيف تعمل</span>
        <h2 className="sec-title rv d1">من التسجيل إلى أول يوم عمل في <em>دقائق</em>.</h2>
        <div className="steps">
          {[['سجّل شركتك', 'أنشئ حساب الشركة واختر أوقات الدوام. تبدأ تجربتك المجانية مباشرة.'],
            ['ادعُ فريقك', 'أرسل روابط الدعوة، وحدد الأقسام والأدوار والصلاحيات لكل شخص.'],
            ['تابع وتواصل', 'الفريق يعتمد أجهزته ويسجل حضوره، وأنت ترى المكتب حياً وتجتمع معهم بالصوت.']].map(([t, d], i) =>
            <div key={i} className={'step rv d' + (i + 1)}><div className="n">{i + 1}</div><h2 style={{ marginBottom: 6 }}>{t}</h2><p className="mute" style={{ margin: 0, lineHeight: 1.8 }}>{d}</p></div>)}
        </div>
      </div></section>

      {/* ---------- pricing ---------- */}
      <section className="section" id="pricing"><div className="wrap">
        <span className="eyebrow rv"><i />الأسعار</span>
        <h2 className="sec-title rv d1">ادفع حسب حجم فريقك.</h2>
        <p className="lead rv d2">ابدأ بتجربة مجانية 14 يوماً. اطلب الباقة المناسبة من داخل المنصة ونتواصل معك لتفعيلها.</p>
        <div className="plans">
          {plans.filter(p => p.key !== 'FREE_TRIAL').map((p, i) => {
            const e = p.entitlements || {}, hot = p.key === 'BUSINESS'
            return <div key={p.key} className={'plan rv d' + (i % 4) + (hot ? ' hot' : '')}>
              {hot && <span className="pill" style={{ background: 'var(--red)', justifySelf: 'start' }}>الأكثر طلباً</span>}
              <h2 style={{ margin: 0 }}>{p.name_ar}</h2>
              <div className="price">{money(p)}{p.price_monthly != null && <small> {p.currency || 'USD'} / موظف شهرياً</small>}</div>
              <div className="mute small">{e.max_employees === -1 ? 'موظفون بلا حد' : `حتى ${e.max_employees} موظف`} · {e.max_departments === -1 ? 'أقسام بلا حد' : `${e.max_departments} أقسام`}</div>
              <div className="mute small">حفظ سجل النشاط {e['retention.activity_days']} يوماً</div>
              <Link className={'btn ' + (hot ? 'p' : '')} to="/register" style={{ marginTop: 10 }}>{p.price_monthly == null ? 'تواصل معنا' : 'ابدأ مجاناً'}</Link>
            </div>
          })}
        </div>
      </div></section>

      {/* ---------- faq ---------- */}
      <section className="section" style={{ paddingTop: 0 }}><div className="wrap">
        <span className="eyebrow rv"><i />أسئلة شائعة</span>
        <div className="faq">
          {[['هل تستخدم إنجاز الكاميرا أو تلتقط الشاشة؟', 'لا. إنجاز لا تستخدم الكاميرا أو الميكروفون للمراقبة، ولا تلتقط الشاشة، ولا تسجّل ما يكتبه الموظف. تعرف فقط إذا كان جهاز العمل المعتمد قيد الاستخدام أم لا.'],
            ['كيف أعرف أن الموظف فعلاً على جهازه؟', 'الحضور يُسجَّل من جهاز وافقت عليه الإدارة (متصفح موثّق أو تطبيق إنجاز)، مع نبضة كل 30 ثانية وكشف خمول على مستوى الجهاز. وتصلك تنبيهات عند التسجيل من شبكة أو دولة غير معتادة.'],
            ['هل يستطيع الموظف تسجيل الحضور من الموبايل؟', 'فقط إذا منحته الإدارة هذه الصلاحية، وعندها تسأله المنصة دورياً "هل ما زلت تعمل؟".'],
            ['هل المكالمات والاجتماعات مسجّلة؟', 'لا. الصوت يمر مباشرة بين أجهزة المشاركين ومشفّر، ولا يُحفظ على خوادمنا.'],
            ['هل بيانات شركتي معزولة عن الشركات الأخرى؟', 'نعم. كل شركة معزولة على مستوى قاعدة البيانات، ولا يمكن لأي مستخدم رؤية بيانات شركة أخرى.']].map(([q, a], i) =>
            <details key={i} className="rv"><summary>{q}</summary><p>{a}</p></details>)}
        </div>
      </div></section>

      {/* ---------- demo accounts (only when the server is configured to show them) ---------- */}
      {demo?.accounts?.length > 0 && <section style={{ paddingBottom: 40 }}><div className="wrap"><div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>حسابات تجريبية</h2><span className="demo-badge">بيانات وهمية للعرض</span></div>
        <p className="mute small">كلمة المرور لجميع الحسابات: <b className="ltr">{demo.password_hint}</b></p>
        <div className="scroll"><table><thead><tr><th>الشركة</th><th>الدور</th><th>الاسم</th><th>البريد</th></tr></thead><tbody>
          {demo.accounts.map((a: any) => <tr key={a.email + a.company}><td>{a.company}</td><td>{a.role}</td><td>{a.name}</td><td className="ltr">{a.email}</td></tr>)}</tbody></table></div>
      </div></div></section>}

      {/* ---------- CTA ---------- */}
      <section><div className="wrap"><div className="band rv">
        <div><h2>جاهز تشوف فريقك حاضراً؟</h2><p style={{ margin: '10px 0 0', opacity: .9 }}>ابدأ الآن، وأول 14 يوماً علينا.</p></div>
        <Link className="btn xl" to="/register">سجّل شركتك مجاناً</Link>
        <svg viewBox="0 0 100 120" style={{ position: 'absolute', insetInlineStart: -20, bottom: -40, width: 180, opacity: .14 }} aria-hidden="true"><path d="M0 120V50A50 50 0 0 1 100 50V120Z" fill="#fff" /></svg>
      </div></div></section>
    </SiteLayout>
  )
}
