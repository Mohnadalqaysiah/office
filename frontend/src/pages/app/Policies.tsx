import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { useSession } from '../../session'
import { useApi } from '../../components/ui'

const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']

export default function Policies() {
  const s = useSession()
  const pol = useApi('/api/v1/monitoring-policy'), ap = useApi('/api/v1/avatar-policy')
  const [cfg, setCfg] = useState<any>(null), [st, setSt] = useState<any>(s.ctx!.organization.settings), [apc, setApc] = useState<any>(null)
  const [msg, setMsg] = useState<[string, string] | null>(null)
  useEffect(() => { if (pol.data) setCfg(pol.data.config) }, [pol.data])
  useEffect(() => { if (ap.data) setApc(ap.data) }, [ap.data])
  const save = async (fn: () => Promise<any>) => { setMsg(null); try { await fn(); setMsg(['ok', 'تم الحفظ']); await s.reload() } catch (x) { setMsg(['err', errText(x)]) } }
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="top"><div><h1>السياسات والدوام</h1><div className="mute">كل ما يُجمع يظهر للموظف في صفحة "حضوري وعملي". لا تسجيل لضغطات المفاتيح، ولا لقطات شاشة في هذه النسخة.</div></div></div>
      {msg && <div className={msg[0]}>{msg[1]}</div>}
      <div className="card" style={{ display: 'grid', gap: 12 }}>
        <h2>أوقات الدوام</h2>
        <div className="row">{DAYS.map((d, i) => <label key={i} className="row" style={{ gap: 4 }}><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={st.working_days?.includes(i)} onChange={e => setSt({ ...st, working_days: e.target.checked ? [...st.working_days, i].sort() : st.working_days.filter((x: number) => x !== i) })} />{d}</label>)}</div>
        <div className="grid3">
          <label className="f"><span>بداية الدوام</span><input type="time" value={st.work_start} onChange={e => setSt({ ...st, work_start: e.target.value })} /></label>
          <label className="f"><span>نهاية الدوام</span><input type="time" value={st.work_end} onChange={e => setSt({ ...st, work_end: e.target.value })} /></label>
          <label className="f"><span>سماحية التأخير (دقائق)</span><input type="number" min={0} max={120} value={st.grace_minutes} onChange={e => setSt({ ...st, grace_minutes: +e.target.value })} /></label>
        </div>
        <label className="row"><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={!!st.allow_web_clock_in} onChange={e => setSt({ ...st, allow_web_clock_in: e.target.checked })} />السماح بتسجيل الحضور من المتصفح (إلى جانب تطبيق سطح المكتب)</label>
        <label className="f" style={{ maxWidth: 380 }}><span>ما يراه الزملاء في المكتب الافتراضي</span><select value={st.office_visibility} onChange={e => setSt({ ...st, office_visibility: e.target.value })}>
          <option value="all">حالة كل الزملاء (عمل/استراحة/اجتماع)</option><option value="department">الحالة لقسمي فقط</option></select></label>
        <button className="btn p" style={{ justifySelf: 'start' }} disabled={!s.can('schedules.manage')} onClick={() => save(() => api('/api/v1/organization', { method: 'PATCH', body: { settings: { working_days: st.working_days, work_start: st.work_start, work_end: st.work_end, grace_minutes: st.grace_minutes, allow_web_clock_in: st.allow_web_clock_in, office_visibility: st.office_visibility } } }))}>حفظ الدوام</button>
      </div>
      {cfg && <div className="card" style={{ display: 'grid', gap: 10 }}>
        <h2>سياسة المراقبة <span className="mute small">الإصدار {pol.data.version}</span></h2>
        {[['attendance', 'تسجيل الحضور والانصراف'], ['heartbeat', 'نبضات الجهاز (متصل/غير متصل)'], ['idle_detection', 'كشف الخمول (بدون تسجيل محتوى الإدخال)'], ['app_metadata', 'اسم التطبيق النشط فقط (حسب الباقة)']].map(([k, l]) =>
          <label key={k} className="row"><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={!!cfg[k]} onChange={e => setCfg({ ...cfg, [k]: e.target.checked })} />{l}</label>)}
        <label className="row mute"><input type="checkbox" disabled style={{ width: 18, minHeight: 18 }} checked={false} readOnly />لقطات الشاشة — غير متاحة في هذه النسخة</label>
        <label className="f" style={{ maxWidth: 220 }}><span>دقائق قبل اعتبار الموظف خاملاً</span><input type="number" min={1} max={60} value={cfg.idle_minutes} onChange={e => setCfg({ ...cfg, idle_minutes: +e.target.value })} /></label>
        <div className="mute small">تغيير السياسة يرفع رقم الإصدار، وقد يُطلب من الموظفين الاطلاع عليها والموافقة مجدداً.</div>
        <button className="btn p" style={{ justifySelf: 'start' }} onClick={() => save(() => api('/api/v1/monitoring-policy', { method: 'PUT', body: { name: pol.data.name, config: cfg } }).then(pol.reload))}>حفظ السياسة</button>
      </div>}
      {apc && <div className="card" style={{ display: 'grid', gap: 10 }}>
        <h2>سياسة الشخصيات</h2>
        <label className="row"><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={apc.customization_enabled} onChange={e => setApc({ ...apc, customization_enabled: e.target.checked })} />السماح للموظفين بتخصيص شخصياتهم</label>
        <div className="row">{[['ARABIAN', 'الملابس العربية التقليدية'], ['BUSINESS', 'الرسمية'], ['CASUAL', 'العصرية'], ['ACCESSORIES', 'الإكسسوارات']].map(([k, l]) =>
          <label key={k} className="row" style={{ gap: 4 }}><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={apc.allowed_categories.includes(k)} onChange={e => setApc({ ...apc, allowed_categories: e.target.checked ? [...apc.allowed_categories, k] : apc.allowed_categories.filter((x: string) => x !== k) })} />{l}</label>)}</div>
        <label className="row"><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={apc.allow_custom_colors} onChange={e => setApc({ ...apc, allow_custom_colors: e.target.checked })} />السماح بألوان مخصصة</label>
        <div className="mute small">العباية والحجاب والمعطف المحتشم متاحة دائماً لأي موظفة بغض النظر عن الفئات المسموحة.</div>
        <div className="grid2">
          <label className="f"><span>الشخصية الافتراضية للرجال</span><select value={apc.default_male} onChange={e => setApc({ ...apc, default_male: e.target.value })}><option value="male_business">رجل أعمال</option><option value="arab_male_traditional">ثوب وشماغ</option><option value="arab_male_ghutra">ثوب وغترة</option><option value="male_casual">عصري</option></select></label>
          <label className="f"><span>الشخصية الافتراضية للنساء</span><select value={apc.default_female} onChange={e => setApc({ ...apc, default_female: e.target.value })}><option value="female_business_modest">مهنية محتشمة</option><option value="arab_female_abaya">عباية وحجاب</option><option value="female_casual">عصرية</option></select></label>
        </div>
        <button className="btn p" style={{ justifySelf: 'start' }} disabled={!s.can('avatars.policy.manage')} onClick={() => save(() => api('/api/v1/avatar-policy', { method: 'PUT', body: apc }))}>حفظ سياسة الشخصيات</button>
      </div>}
    </div>
  )
}
