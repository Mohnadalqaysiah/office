import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errText } from '../../api'
import { CONTACT, Logo, PageHero, SiteLayout } from './Site'

const UPDATED = '6 كانون الأول 2026'

export function About() {
  return <SiteLayout>
    <PageHero eyebrow="من نحن" title={<>نبني أدوات تجعل العمل عن بُعد <em>إنجازاً</em> واضحاً.</>}
      lead="إنجاز منصة عربية صُممت لفرق العمل الموزّعة في الأردن والخليج والعالم العربي: حضور موثوق، ومكتب يجمع الفريق، وتواصل لحظي، مع احترام كامل لخصوصية الموظف." />
    <section className="section" style={{ paddingTop: 10 }}><div className="wrap">
      <div className="feat" style={{ paddingTop: 0 }}>
        <div className="prose rv">
          <h2>القصة</h2>
          <p>حين انتقلت فرق كثيرة للعمل من البيت، صار السؤال اليومي للمدير: من يعمل الآن؟ وصار شعور الموظف: هل أنا مراقَب؟ الأدوات المتاحة كانت إما بسيطة لا تعطي صورة حقيقية، أو أدوات مراقبة تلتقط الشاشات وتفتح الكاميرات وتكسر الثقة.</p>
          <p>بنينا إنجاز لتكون الطريق الثالث: المنصة تعرف إن كان جهاز العمل المعتمد قيد الاستخدام، لا ماذا يفعل الموظف عليه. وكل ما يُرسل عنه يظهر له.</p>
          <h2>ما نؤمن به</h2>
          <ul>
            <li><span><b>الوضوح قبل المراقبة:</b> القواعد معلنة للجميع، والموظف يرى ما يراه مديره عنه.</span></li>
            <li><span><b>العربية أولاً:</b> واجهة من اليمين لليسار، وشخصيات بملابسنا، ودعم بلغتنا.</span></li>
            <li><span><b>الفريق مكان، لا جدول:</b> مكتب ثلاثي الأبعاد يعيد للعمل البعيد شعور الحضور المشترك.</span></li>
            <li><span><b>بياناتك لك:</b> كل شركة معزولة تماماً، ولا نبيع البيانات ولا نستخدمها للإعلانات.</span></li>
          </ul>
        </div>
        <div className="feat-art navy rv d1" style={{ padding: 40 }}><img src="/brand/injaz-mark-inverse.svg" alt="" style={{ width: '46%' }} /></div>
      </div>
      <div className="steps">
        {[['المطوّر', `${CONTACT.company}، ${CONTACT.country}. شركة تطوير ويب وحلول ذكاء اصطناعي.`], ['لمن؟', 'الشركات الصغيرة والمتوسطة، والفرق الموزّعة، والوكالات، وفرق خدمة العملاء.'], ['التواصل', 'نسعد بسماع ملاحظاتك واقتراحاتك على المنصة.']].map(([t, d], i) =>
          <div key={i} className={'step rv d' + i}><div className="n">{['م', 'ل', 'ت'][i]}</div><h2 style={{ marginBottom: 6 }}>{t}</h2><p className="mute" style={{ margin: 0, lineHeight: 1.8 }}>{d}</p>
            {i === 2 && <Link className="btn s p" style={{ marginTop: 12 }} to="/contact">تواصل معنا</Link>}</div>)}
      </div>
    </div></section>
  </SiteLayout>
}

export function Brand() {
  return <SiteLayout>
    <PageHero eyebrow="هويتنا" title={<>قوسٌ، وعلامة إنجاز، و<em>نقطة حضور</em>.</>}
      lead="هوية إنجاز مبنية على ثلاثة رموز بسيطة: قوس الباب الذي يدخل منه الفريق إلى مكتبه، وعلامة الإنجاز، والمعيّن الأحمر: نقطة الحضور، وهي نفس شكل النقاط في حروف الكلمة." />
    <section className="section" style={{ paddingTop: 10 }}><div className="wrap" style={{ display: 'grid', gap: 18 }}>
      <div className="grid2">
        <div className="logo-tile rv" style={{ background: '#E6DCCB' }}><img src="/brand/injaz-logo-animated.svg" alt="شعار إنجاز" style={{ width: 'min(380px,90%)' }} /></div>
        <div className="logo-tile rv d1" style={{ background: 'var(--navy)' }}><Logo inverse height={110} /></div>
      </div>
      <div className="grid3">
        <div className="logo-tile rv" style={{ background: 'var(--red)' }}><img src="/brand/injaz-mark-inverse.svg" alt="" style={{ height: 120 }} /></div>
        <div className="logo-tile rv d1" style={{ background: '#fff' }}><img src="/brand/injaz-icon.svg" alt="" style={{ height: 130, borderRadius: 30, boxShadow: '0 20px 40px -20px rgba(30,36,69,.5)' }} /></div>
        <div className="logo-tile rv d2" style={{ background: '#E6DCCB' }}><img src="/brand/injaz-mark.svg" alt="" style={{ height: 120 }} /></div>
      </div>
      <div className="prose rv"><h2>الألوان: قاعدة 60 / 30 / 10</h2><p>الفانيلا مساحةٌ هادئة تريح العين، والكحلي يبني الهيكل والنصوص، والأحمر الفاقع للفعل فقط: زر، أو تنبيه، أو نقطة حضور.</p></div>
      <div className="swatches rv">
        <div style={{ background: 'var(--vanilla)', border: '1px solid var(--line)' }}>فانيلا · أساسي 60%<span className="ltr small">#EFE6D8</span></div>
        <div style={{ background: 'var(--navy)', color: '#fff' }}>كحلي · ثانوي 30%<span className="ltr small">#1E2445</span></div>
        <div style={{ background: 'var(--red)', color: '#fff' }}>أحمر · لافت 10%<span className="ltr small">#FF3B3B</span></div>
      </div>
      <div className="grid2" style={{ marginTop: 12 }}>
        <div className="card rv"><h3>الخط</h3><div style={{ fontSize: 44, fontWeight: 700, lineHeight: 1.2 }}>ريدكس برو</div><div style={{ fontSize: 22 }}>أ ب ت ث ج ح خ · Aa Bb 123</div>
          <p className="mute small">Readex Pro: خط عربي ولاتيني متناسق، مرخّص برخصة SIL المفتوحة، ومستضاف على خوادمنا.</p></div>
        <div className="card rv d1"><h3>قواعد الاستخدام</h3><ul style={{ margin: 0, paddingInlineStart: 20, lineHeight: 1.9 }}>
          <li>اترك مسافة حول الشعار بعرض القوس على الأقل.</li><li>لا تغيّر ألوان الشعار، ولا تمدّه أو تميله.</li>
          <li>على الخلفيات الداكنة استخدم النسخة الفاتحة.</li><li>المعيّن الأحمر لا يُستخدم إلا للحضور أو للفعل الأساسي.</li></ul></div>
      </div>
      <div className="card rv"><h3>تنزيل ملفات الشعار</h3><div className="row">
        {[['الشعار الكامل SVG', 'injaz-logo.svg'], ['الشعار الفاتح SVG', 'injaz-logo-inverse.svg'], ['الرمز SVG', 'injaz-mark.svg'], ['أيقونة التطبيق SVG', 'injaz-icon.svg'], ['الشعار المتحرك SVG', 'injaz-logo-animated.svg'], ['لوحة الشعار PNG', 'injaz-logo-board.png']].map(([l, f]) =>
          <a key={f} className="btn s" href={`/brand/${f}`} download>{l}</a>)}</div></div>
    </div></section>
  </SiteLayout>
}

export function Contact() {
  const [f, setF] = useState({ name: '', email: '', phone: '', company: '', topic: 'GENERAL', message: '', website: '', consent: false })
  const [st, setSt] = useState<'idle' | 'sending' | 'sent'>('idle'), [e, setE] = useState('')
  const set = (k: string) => (x: any) => setF({ ...f, [k]: x.target.type === 'checkbox' ? x.target.checked : x.target.value })
  const send = async (ev: any) => {
    ev.preventDefault(); setE(''); setSt('sending')
    try { await api('/api/v1/public/contact', { org: false, body: { ...f, phone: f.phone || null, company: f.company || null } }); setSt('sent') }
    catch (x) { setE(errText(x)); setSt('idle') }
  }
  return <SiteLayout>
    <PageHero eyebrow="تواصل معنا" title={<>نحب أن <em>نسمع</em> منك.</>} lead="سؤال عن المنصة، أو طلب عرض لفريقك، أو شراكة؟ راسلنا وسنرد خلال يوم عمل." />
    <section className="section" style={{ paddingTop: 0 }}><div className="wrap feat" style={{ alignItems: 'start', paddingTop: 0 }}>
      <form className="card rv" onSubmit={send} style={{ position: 'relative', display: 'grid', gap: 12, padding: 24, borderRadius: 28 }}>
        {st === 'sent' ? <div style={{ textAlign: 'center', padding: '30px 0' }}><img src="/brand/injaz-mark-animated.svg" alt="" style={{ height: 90 }} /><h2 style={{ marginTop: 14 }}>وصلت رسالتك، شكراً لك!</h2><p className="mute">سنتواصل معك قريباً على بريدك.</p></div> : <>
          <div className="grid2"><label className="f"><span>الاسم *</span><input required minLength={2} value={f.name} onChange={set('name')} autoComplete="name" /></label>
            <label className="f"><span>البريد الإلكتروني *</span><input required type="email" className="ltr" value={f.email} onChange={set('email')} autoComplete="email" /></label></div>
          <div className="grid2"><label className="f"><span>الهاتف أو واتساب</span><input className="ltr" value={f.phone} onChange={set('phone')} autoComplete="tel" /></label>
            <label className="f"><span>اسم الشركة</span><input value={f.company} onChange={set('company')} autoComplete="organization" /></label></div>
          <label className="f"><span>الموضوع</span><select value={f.topic} onChange={set('topic')}><option value="GENERAL">استفسار عام</option><option value="SALES">طلب عرض أو اشتراك</option><option value="SUPPORT">دعم فني</option><option value="PARTNERSHIP">شراكة</option></select></label>
          <label className="f"><span>رسالتك *</span><textarea required minLength={10} rows={5} value={f.message} onChange={set('message')} /></label>
          <div aria-hidden="true" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' }}><label>اتركه فارغاً<input tabIndex={-1} autoComplete="off" name="website" value={f.website} onChange={set('website')} /></label></div>
          <label className="row" style={{ gap: 8, alignItems: 'flex-start', flexWrap: 'nowrap' }}><input type="checkbox" required checked={f.consent} onChange={set('consent')} style={{ width: 18, minHeight: 18, marginTop: 4 }} />
            <span className="small">أوافق على استخدام بياناتي للرد على رسالتي فقط، وفق <Link to="/privacy">سياسة الخصوصية</Link>.</span></label>
          {e && <div className="err">{e}</div>}
          <button className="btn p xl" disabled={st === 'sending'}>{st === 'sending' ? 'جارٍ الإرسال…' : 'إرسال الرسالة'}</button></>}
      </form>
      <div style={{ display: 'grid', gap: 14 }}>
        <a className="card rv d1" href={CONTACT.wa} target="_blank" rel="noreferrer" style={{ textDecoration: 'none', color: 'inherit', display: 'flex', gap: 14, alignItems: 'center', borderRadius: 24 }}>
          <span style={{ width: 52, height: 52, borderRadius: 16, background: '#25D366', display: 'grid', placeItems: 'center', fontSize: 26 }}>💬</span>
          <div><b style={{ fontSize: 17 }}>واتساب</b><div className="mute ltr" style={{ textAlign: 'right' }}>{CONTACT.phone}</div></div></a>
        <a className="card rv d2" href={`mailto:${CONTACT.email}`} style={{ textDecoration: 'none', color: 'inherit', display: 'flex', gap: 14, alignItems: 'center', borderRadius: 24 }}>
          <span style={{ width: 52, height: 52, borderRadius: 16, background: 'var(--navy)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 24 }}>✉</span>
          <div><b style={{ fontSize: 17 }}>البريد الإلكتروني</b><div className="mute ltr" style={{ textAlign: 'right' }}>{CONTACT.email}</div></div></a>
        <div className="card rv d3" style={{ display: 'flex', gap: 14, alignItems: 'center', borderRadius: 24 }}>
          <span style={{ width: 52, height: 52, borderRadius: 16, background: 'var(--red)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 24 }}>⌂</span>
          <div><b style={{ fontSize: 17 }}>{CONTACT.company}</b><div className="mute">{CONTACT.country} · نعمل مع الفرق في كل العالم العربي</div></div></div>
      </div>
    </div></section>
  </SiteLayout>
}

export function Privacy() {
  return <SiteLayout>
    <PageHero eyebrow="قانوني" title="سياسة الخصوصية" lead={`آخر تحديث: ${UPDATED}`} />
    <section style={{ paddingBottom: 40 }}><div className="wrap"><div className="prose">
      <p className="note">هذه السياسة مكتوبة بلغة واضحة لتشرح ما نفعله فعلاً. لا تُعدّ استشارة قانونية، وننصح بمراجعتها مع محامٍ مختص قبل الإطلاق التجاري.</p>
      <h2>1. من نحن</h2><p>منصة «إنجاز» يشغّلها {CONTACT.company} في {CONTACT.country} («نحن»). للتواصل بخصوص الخصوصية: <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>.</p>
      <h2>2. أدوارنا</h2><p>حين تستخدم شركةٌ المنصةَ لموظفيها، تكون الشركة هي <b>المسؤولة عن البيانات</b> (تقرر لماذا وكيف تُعالج بيانات موظفيها)، ونحن <b>معالِج</b> نعمل وفق تعليماتها. أما بيانات زوار الموقع ونموذج التواصل وحسابات مسؤولي الشركات، فنحن المسؤولون عنها.</p>
      <h2>3. البيانات التي نعالجها</h2>
      <ul><li><span><b>الحساب:</b> الاسم، والبريد، وكلمة المرور (مشفّرة بخوارزمية Argon2 ولا نعرفها)، والشركة، والدور، والقسم.</span></li>
        <li><span><b>الحضور:</b> أوقات الحضور والانصراف والاستراحات والاجتماعات، وحالة النشاط (يعمل/خامل)، ونبضة كل 30 ثانية من الجهاز المعتمد.</span></li>
        <li><span><b>الجهاز والشبكة:</b> اسم الجهاز ونظامه، ومفتاح التحقق العام للجهاز، وعنوان IP وما يُستنتج منه من دولة ومزوّد إنترنت (دون تحديد موقع دقيق)، لكشف التسجيل من شبكة أو دولة غير معتادة.</span></li>
        <li><span><b>النشاط:</b> نعم/لا لاستخدام لوحة المفاتيح أو الفأرة خلال آخر دقيقة. واسم التطبيق النشط فقط إذا فعّلته سياسة الشركة وأبلغت موظفيها.</span></li>
        <li><span><b>التواصل:</b> الرسائل داخل المنصة (يراها أطراف المحادثة فقط). المكالمات والاجتماعات الصوتية تمر مباشرة بين الأجهزة مشفّرة ولا نسجّلها.</span></li>
        <li><span><b>نموذج التواصل:</b> ما ترسله لنا من اسم وبريد ورسالة.</span></li></ul>
      <h2>4. ما لا نجمعه أبداً</h2><ul><li>لا لقطات شاشة، ولا تسجيل لما يكتبه المستخدم، ولا تشغيل للكاميرا أو الميكروفون للمراقبة.</li><li>لا تتبّع لموقع GPS.</li><li>لا نبيع البيانات ولا نستخدمها للإعلانات.</li></ul>
      <h2>5. لماذا نعالجها</h2><p>لتقديم الخدمة التي طلبتها الشركة (الحضور، والمكتب، والتواصل، والتقارير)، ولحماية الحسابات من الاحتيال وإساءة الاستخدام، وللرد على استفساراتك، وللالتزام بالقانون.</p>
      <h2>6. الشفافية للموظف</h2><p>يرى كل موظف في صفحته ما يُسجَّل عنه: جلساته، والشبكة والدولة لكل جلسة، وأجهزته المعتمدة، وأي تنبيه. وتعرض كل شركة سياستها لموظفيها ليقرّوا بها قبل الاستخدام.</p>
      <h2>7. العزل والأمان</h2><p>بيانات كل شركة معزولة على مستوى قاعدة البيانات. الاتصال مشفّر عبر HTTPS، وأجهزة الحضور تُثبت هويتها بتوقيع رقمي لا يغادر مفتاحه الخاص الجهاز. نحتفظ بسجل تدقيق للإجراءات الإدارية.</p>
      <h2>8. الاحتفاظ بالبيانات</h2><p>نحتفظ بسجل النشاط حسب مدة باقة الشركة (من 14 إلى 730 يوماً)، وبسجلات الحضور طوال مدة الاشتراك أو حسب ما تطلبه الشركة، ثم نحذفها أو نجعلها غير معرِّفة. ونحذف رسائل نموذج التواصل خلال 12 شهراً من آخر تواصل.</p>
      <h2>9. مزوّدو الخدمة</h2><p>نستخدم خوادم استضافة لتشغيل المنصة، وقاعدة بيانات DB-IP Lite لمعرفة الدولة ومزوّد الإنترنت من عنوان IP (تُستخدم داخل خوادمنا دون إرسال بياناتك إليهم). وقد تُخزّن البيانات خارج الأردن لدى مزوّد يوفّر مستوى حماية مناسباً.</p>
      <h2>10. حقوقك</h2><p>وفق قانون حماية البيانات الشخصية الأردني رقم 24 لسنة 2023، لك حق معرفة بياناتك والاطلاع عليها وتصحيحها وطلب حذفها أو تقييد معالجتها والاعتراض عليها، وسحب موافقتك متى كانت أساس المعالجة. إن كنت موظفاً لدى شركة تستخدم إنجاز، تواصل أولاً مع شركتك بصفتها المسؤولة عن بياناتك، ونحن نساعدها في تلبية طلبك. ويمكنك مراسلتنا مباشرة على <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>.</p>
      <h2>11. ملفات تعريف الارتباط والتخزين المحلي</h2><p>نستخدم ملف ارتباط ضرورياً لإبقاء جلسة الدخول، والتخزين المحلي في المتصفح لحفظ مفتاح الجهاز المعتمد. لا نستخدم ملفات ارتباط إعلانية أو تتبّعية.</p>
      <h2>12. الأطفال</h2><p>المنصة موجّهة لبيئات العمل، وليست موجّهة لمن هم دون 18 عاماً.</p>
      <h2>13. التغييرات</h2><p>إذا غيّرنا هذه السياسة تغييراً جوهرياً سنعلن ذلك داخل المنصة قبل سريانه بوقت معقول.</p>
    </div></div></section>
  </SiteLayout>
}

export function Terms() {
  return <SiteLayout>
    <PageHero eyebrow="قانوني" title="الشروط والأحكام" lead={`آخر تحديث: ${UPDATED}`} />
    <section style={{ paddingBottom: 40 }}><div className="wrap"><div className="prose">
      <p className="note">نص مبسّط للمرحلة التجريبية. لا يُعدّ استشارة قانونية، وننصح بمراجعته مع محامٍ مختص قبل الإطلاق التجاري.</p>
      <h2>1. القبول</h2><p>باستخدامك منصة «إنجاز» التي يشغّلها {CONTACT.company} ({CONTACT.country})، أو بتسجيل شركة عليها، فإنك توافق على هذه الشروط وعلى <Link to="/privacy">سياسة الخصوصية</Link>. إن كنت تسجّل نيابة عن شركة، فأنت تقرّ بأن لديك صلاحية إلزامها بهذه الشروط.</p>
      <h2>2. الخدمة</h2><p>إنجاز منصة اشتراك لإدارة حضور فرق العمل ومكتب افتراضي وأدوات تواصل. قد نطوّر المزايا أو نغيّرها، ونبلغ الشركات بأي تغيير يؤثر على استخدامها جوهرياً.</p>
      <h2>3. الحسابات</h2><ul><li>أنت مسؤول عن سرية كلمة المرور وعن كل ما يتم من حسابك.</li><li>يجب أن تكون البيانات المقدّمة صحيحة ومحدّثة.</li><li>لا تشارك حسابك، ولا تعتمد جهازاً لا تملك حق استخدامه.</li></ul>
      <h2>4. مسؤوليات الشركة المشتركة</h2><ul>
        <li>إبلاغ الموظفين بوضوح بما تفعّله من إعدادات الحضور والمراقبة، والحصول على أي موافقات يتطلبها القانون المحلي.</li>
        <li>استخدام المنصة لأغراض العمل المشروعة فقط، وعدم استخدامها لمراقبة أشخاص خارج نطاق العمل.</li>
        <li>الالتزام بقوانين العمل وحماية البيانات المطبقة عليها، بما في ذلك قانون حماية البيانات الشخصية الأردني رقم 24 لسنة 2023 حيث ينطبق.</li></ul>
      <h2>5. الاستخدام المقبول</h2><p>يُمنع: محاولة الوصول لبيانات شركة أخرى، أو تجاوز آليات التحقق من الأجهزة والشبكات، أو إرسال محتوى مسيء أو غير قانوني عبر المحادثات، أو إساءة استخدام الاتصال الصوتي، أو إرهاق الخوادم أو عكس هندسة المنصة.</p>
      <h2>6. التجربة والاشتراك والدفع</h2><ul><li>تبدأ كل شركة بتجربة مجانية مدتها 14 يوماً، بحد أقصى 10 موظفين.</li>
        <li>تطلب الشركة الباقة من داخل المنصة، ونتواصل معها لترتيب الدفع ثم نفعّل الباقة. الأسعار المعلنة بالدولار الأمريكي لكل موظف شهرياً ما لم يُذكر غير ذلك.</li>
        <li>عند انتهاء التجربة دون تفعيل باقة، تبقى البيانات محفوظة ولا يمكن إضافة موظفين جدد حتى التفعيل.</li></ul>
      <h2>7. البيانات والملكية</h2><p>بيانات شركتك ملك لها. نعالجها لتقديم الخدمة فقط وفق سياسة الخصوصية. وتبقى المنصة وشعارها وتصميمها وبرمجياتها ملكاً لنا. الشخصيات ثلاثية الأبعاد مأخوذة من مكتبة Microsoft Rocketbox بترخيص MIT، والخط Readex Pro بترخيص SIL المفتوح.</p>
      <h2>8. التوفر وإخلاء المسؤولية</h2><p>نبذل جهداً معقولاً لإبقاء المنصة متاحة وآمنة، لكنها تُقدَّم «كما هي» في المرحلة الحالية، دون ضمان لعدم الانقطاع. مؤشرات النشاط تعكس استخدام الجهاز ولا تقيس الإنتاجية، ولا ينبغي أن تكون الأساس الوحيد لأي قرار وظيفي.</p>
      <h2>9. حدود المسؤولية</h2><p>في الحدود التي يسمح بها القانون، لا نتحمل المسؤولية عن الأضرار غير المباشرة، ولا تتجاوز مسؤوليتنا الإجمالية ما دفعته الشركة لنا خلال الأشهر الثلاثة السابقة للمطالبة.</p>
      <h2>10. الإيقاف والإنهاء</h2><p>يمكن للشركة إلغاء اشتراكها في أي وقت. ويحق لنا إيقاف حساب يخالف هذه الشروط بعد إشعار، أو فوراً في حالات إساءة الاستخدام الجسيمة. وعند الإنهاء يمكن للشركة طلب تصدير بياناتها خلال 30 يوماً.</p>
      <h2>11. القانون الواجب التطبيق</h2><p>تخضع هذه الشروط لقوانين المملكة الأردنية الهاشمية، وتختص محاكم عمّان بأي نزاع ينشأ عنها.</p>
      <h2>12. التواصل</h2><p>{CONTACT.company} · <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a> · <a href={CONTACT.wa} className="ltr">{CONTACT.phone}</a></p>
    </div></div></section>
  </SiteLayout>
}
