import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { errText, platform } from '../../api'

export default function PlatformApp() {
  const [tok, setTok] = useState(platform.token)
  if (!tok) return <PLogin onDone={t => { platform.token = t; setTok(t) }} />
  return <Console onLogout={() => { platform.token = null; setTok(null) }} />
}

function PLogin({ onDone }: { onDone: (t: string) => void }) {
  const [email, setEmail] = useState(''), [pw, setPw] = useState(''), [e, setE] = useState('')
  return <div className="pub"><Link to="/" aria-label="إنجاز: الرئيسية" style={{ marginBottom: 18 }}><img src="/brand/injaz-logo.svg" alt="إنجاز Injaz" style={{ height: 48, display: "block" }} /></Link><form className="card authcard" onSubmit={async ev => { ev.preventDefault(); setE(''); try { onDone((await platform.call('/auth/login', { body: { email, password: pw } })).access_token) } catch (x) { setE(errText(x)) } }}>
    <h1>إدارة المنصة</h1><p className="mute">بوابة منفصلة لمالك المنصة (Super Admin). كل العمليات تُسجَّل في سجل تدقيق المنصة.</p>
    <div style={{ display: 'grid', gap: 10 }}><label className="f"><span>البريد</span><input className="ltr" type="email" value={email} onChange={x => setEmail(x.target.value)} required /></label>
      <label className="f"><span>كلمة المرور</span><input type="password" value={pw} onChange={x => setPw(x.target.value)} required /></label>
      {e && <div className="err">{e}</div>}<button className="btn p">دخول</button><Link to="/" className="mute small">رجوع</Link></div></form></div>
}

function useP(path: string, deps: any[] = []) {
  const [d, setD] = useState<any>(null), [e, setE] = useState('')
  const load = () => platform.call(path).then(setD).catch(x => setE(errText(x)))
  useEffect(() => { load() }, deps)
  return { d, e, load }
}

function Console({ onLogout }: { onLogout: () => void }) {
  const [tab, setTab] = useState('requests')
  const m = useP('/metrics', [tab])
  const n = m.d?.pending_plan_requests || 0
  return (
    <div className="main" style={{ maxWidth: 1200, margin: '0 auto' }}>
      <div className="top"><div><h1>إدارة المنصة</h1><div className="mute">كل الشركات المسجّلة — بيانات تشغيلية وأعداد فقط، دون نشاط الموظفين.</div></div>
        <div className="row">{[['requests', `طلبات الباقات${n ? ` (${n})` : ''}`], ['orgs', 'الشركات'], ['metrics', 'المؤشرات'], ['plans', 'الباقات'], ['contact', 'رسائل التواصل'], ['audit', 'سجل المنصة']].map(([k, l]) => <button key={k} className={'chip' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{l}</button>)}<button className="btn s ghost" onClick={onLogout}>خروج</button></div></div>
      {tab === 'requests' && <Requests onChange={m.load} />}{tab === 'orgs' && <Orgs />}{tab === 'metrics' && <Metrics />}{tab === 'plans' && <Plans />}{tab === 'audit' && <PAudit />}{tab === 'contact' && <ContactMsgs />}
    </div>
  )
}

function Orgs() {
  const [q, setQ] = useState(''), o = useP(`/organizations?q=${encodeURIComponent(q)}`, [q])
  const [act, setAct] = useState<any>(null), [reason, setReason] = useState(''), [e, setE] = useState('')
  const run = async () => { setE(''); try { if (act.kind === 'status') await platform.call(`/organizations/${act.org.id}/${act.action}`, { body: { reason } }); else await platform.call(`/organizations/${act.org.id}/subscription`, { method: 'PATCH', body: act.body }); setAct(null); setReason(''); o.load() } catch (x) { setE(errText(x)) } }
  return <div style={{ display: 'grid', gap: 12 }}>
    <input placeholder="بحث" value={q} onChange={x => setQ(x.target.value)} style={{ maxWidth: 320 }} />
    {o.e && <div className="err">{o.e}</div>}
    <div className="card scroll" style={{ padding: 0 }}><table><thead><tr><th>الشركة</th><th>الحالة</th><th>الباقة</th><th>الأعضاء</th><th>الدولة</th><th>التسجيل</th><th>إجراءات</th></tr></thead><tbody>
      {o.d?.items.map((x: any) => <tr key={x.id}>
        <td><b>{x.name}</b> {x.demo && <span className="demo-badge">تجريبية</span>}<div className="mute small ltr">{x.slug}</div></td>
        <td><span className="pill" style={{ background: x.status === 'ACTIVE' ? 'var(--teal)' : x.status === 'SUSPENDED' ? 'var(--amber)' : '#888' }}>{x.status}</span></td>
        <td>{x.plan}<div className="mute small">{x.subscription_status}</div>{x.requested_plan && <span className="pill" style={{ background: 'var(--amber)' }}>طلب: {x.requested_plan}</span>}</td><td className="num">{x.members}</td><td>{x.country}</td><td className="small">{new Date(x.created_at).toLocaleDateString('en-GB')}</td>
        <td className="row" style={{ gap: 4 }}>
          {x.status === 'ACTIVE' && <button className="btn s d" onClick={() => setAct({ kind: 'status', action: 'suspend', org: x })}>تعليق</button>}
          {['SUSPENDED', 'DEACTIVATED'].includes(x.status) && <button className="btn s" onClick={() => setAct({ kind: 'status', action: 'reactivate', org: x })}>إعادة تفعيل</button>}
          {['ACTIVE', 'SUSPENDED'].includes(x.status) && <button className="btn s" onClick={() => setAct({ kind: 'status', action: 'deactivate', org: x })}>إلغاء تفعيل</button>}
          <button className="btn s" onClick={() => setAct({ kind: 'sub', org: x, body: { extend_trial_days: 14 } })}>تمديد التجربة 14 يوماً</button>
          <select className="btn s" style={{ width: 'auto' }} value="" onChange={ev => ev.target.value && setAct({ kind: 'sub', org: x, body: { plan_key: ev.target.value, status: 'ACTIVE' } })}><option value="">تغيير الباقة…</option>{['STARTER', 'BUSINESS', 'PROFESSIONAL', 'ENTERPRISE'].map(p => <option key={p}>{p}</option>)}</select>
        </td></tr>)}</tbody></table></div>
    {act && <div className="overlay"><div className="modal" style={{ display: 'grid', gap: 10 }}>
      <h2>{act.kind === 'status' ? `${({ suspend: 'تعليق', reactivate: 'إعادة تفعيل', deactivate: 'إلغاء تفعيل' } as any)[act.action]} — ${act.org.name}` : `تعديل الاشتراك — ${act.org.name}`}</h2>
      {act.kind === 'status' ? <><div className="mute small">التعليق يمنع دخول موظفي الشركة ويغلق اتصالاتهم المباشرة فوراً، مع حفظ كل البيانات. يبقى للمالك الوصول إلى الاشتراك.</div>
        <label className="f"><span>السبب (مطلوب، يُسجّل في السجلين)</span><input value={reason} onChange={x => setReason(x.target.value)} /></label></> : <div className="ltr small"><code>{JSON.stringify(act.body)}</code></div>}
      {e && <div className="err">{e}</div>}
      <div className="row"><button className="btn p" disabled={act.kind === 'status' && reason.length < 3} onClick={run}>تأكيد</button><button className="btn" onClick={() => setAct(null)}>إلغاء</button></div></div></div>}
  </div>
}

function Requests({ onChange }: { onChange: () => void }) {
  const o = useP('/organizations')
  const [act, setAct] = useState<any>(null), [note, setNote] = useState(''), [e, setE] = useState('')
  const items = (o.d?.items || []).filter((x: any) => x.requested_plan)
  const run = async () => { setE(''); try { await platform.call(`/organizations/${act.org.id}/plan-request/${act.decision}`, { body: { note: note || undefined } }); setAct(null); setNote(''); o.load(); onChange() } catch (x) { setE(errText(x)) } }
  return <div style={{ display: 'grid', gap: 12 }}>
    <div className="mute">لا توجد بوابة دفع بعد: الشركة تطلب الباقة، تتواصل معها لترتيب الدفع، ثم توافق هنا فتتفعّل الباقة فوراً. الرفض يُبقي الشركة على وضعها الحالي.</div>
    {o.e && <div className="err">{o.e}</div>}
    {o.d && !items.length && <div className="card mute">لا توجد طلبات معلّقة.</div>}
    {items.map((x: any) => <div className="card" key={x.id} style={{ display: 'grid', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}><b>{x.name}</b><span className="mute small">{new Date(x.requested_at).toLocaleString('en-GB')}</span></div>
      <div>الباقة الحالية: <b>{x.plan}</b> ({x.subscription_status}) ← المطلوبة: <b>{x.requested_plan}</b> · الأعضاء: <b className="num">{x.members}</b> · {x.country}</div>
      {x.request_note && <div className="mute">ملاحظة الشركة: {x.request_note}</div>}
      <div className="row"><button className="btn s p" onClick={() => setAct({ org: x, decision: 'approve' })}>موافقة وتفعيل</button><button className="btn s d" onClick={() => setAct({ org: x, decision: 'reject' })}>رفض</button></div>
    </div>)}
    {act && <div className="overlay"><div className="modal" style={{ display: 'grid', gap: 10 }}>
      <h2>{act.decision === 'approve' ? `تفعيل باقة ${act.org.requested_plan}` : 'رفض الطلب'} — {act.org.name}</h2>
      <label className="f"><span>ملاحظة (اختياري، تُسجّل في السجل): مثلاً مرجع التحويل البنكي</span><input value={note} maxLength={300} onChange={x => setNote(x.target.value)} /></label>
      {e && <div className="err">{e}</div>}
      <div className="row"><button className="btn p" onClick={run}>تأكيد</button><button className="btn" onClick={() => setAct(null)}>إلغاء</button></div></div></div>}
  </div>
}

function Metrics() {
  const m = useP('/metrics'), h = useP('/health')
  const d = m.d
  return <div style={{ display: 'grid', gap: 12 }}>
    {d && <div className="metrics">
      {[['شركات مسجّلة', d.registered_organizations], ['شركات نشطة', d.active_organizations], ['إجمالي الموظفين', d.total_employees], ['متصلون الآن', d.online_now], ['أجهزة نشطة (24س)', d.active_devices_24h], ['مستخدمون نشطون اليوم', d.daily_active_users], ['اتصالات مباشرة', d.websocket_connections]].map(([l, v]) => <div className="metric" key={l as string}><b>{v}</b><span>{l}</span></div>)}</div>}
    <div className="grid2">
      <div className="card"><h2>الشركات حسب الحالة</h2><table><tbody>{d && Object.entries(d.organizations_by_status).map(([k, v]: any) => <tr key={k}><td>{k}</td><td className="num">{v}</td></tr>)}</tbody></table></div>
      <div className="card"><h2>توزيع الاشتراكات</h2><table><tbody>{d && Object.entries(d.subscriptions_by_plan).map(([k, v]: any) => <tr key={k}><td>{k}</td><td className="num">{v}</td></tr>)}</tbody></table></div>
    </div>
    <div className="card"><h2>صحة البنية</h2><div>قاعدة البيانات: <b>{h.d?.database || '…'}</b> · اتصالات WebSocket: <b>{h.d?.websocket_connections ?? '…'}</b></div></div>
  </div>
}

function Plans() {
  const p = useP('/plans'), [edit, setEdit] = useState<any>(null), [e, setE] = useState('')
  return <div style={{ display: 'grid', gap: 12 }}>
    <div className="mute">تعديل الباقات والحدود دون تغيير الكود. الأسعار أرقام مبدئية لتحددها أنت.</div>
    {e && <div className="err">{e}</div>}
    <div className="grid3">{p.d?.items.map((x: any) => <div className="card" key={x.key} style={{ display: 'grid', gap: 8 }}>
      <h2 style={{ margin: 0 }}>{x.name_ar} <span className="mute small ltr">{x.key}</span></h2>
      {edit?.key === x.key ? <>
        <label className="f"><span>السعر الشهري لكل موظف</span><input type="number" step="0.5" value={edit.price_monthly ?? ''} onChange={v => setEdit({ ...edit, price_monthly: v.target.value === '' ? null : +v.target.value })} /></label>
        <label className="f"><span>الحدود (JSON)</span><textarea className="ltr" rows={7} value={edit.ent} onChange={v => setEdit({ ...edit, ent: v.target.value })} /></label>
        <label className="row"><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={edit.is_public} onChange={v => setEdit({ ...edit, is_public: v.target.checked })} />ظاهرة في صفحة الأسعار</label>
        <div className="row"><button className="btn s p" onClick={async () => { setE(''); try { await platform.call(`/plans/${x.key}`, { method: 'PATCH', body: { price_monthly: edit.price_monthly, entitlements: JSON.parse(edit.ent), is_public: edit.is_public } }); setEdit(null); p.load() } catch (er) { setE(errText(er)) } }}>حفظ</button><button className="btn s" onClick={() => setEdit(null)}>إلغاء</button></div>
      </> : <>
        <div><b>{x.price_monthly != null ? `${x.price_monthly} ${x.currency}` : '—'}</b> <span className="mute small">{x.unit}</span></div>
        <pre className="ltr small" style={{ background: 'var(--panel2)', padding: 8, borderRadius: 8, overflow: 'auto', margin: 0 }}>{JSON.stringify(x.entitlements, null, 1)}</pre>
        <button className="btn s" onClick={() => setEdit({ ...x, ent: JSON.stringify(x.entitlements, null, 1) })}>تعديل</button></>}
    </div>)}</div>
  </div>
}

function PAudit() {
  const a = useP('/audit-logs')
  return <div className="card scroll" style={{ padding: 0 }}><table><thead><tr><th>الوقت</th><th>الإجراء</th><th>الشركة</th><th>البيانات</th></tr></thead><tbody>
    {a.d?.items.map((x: any) => <tr key={x.id}><td className="small ltr">{new Date(x.created_at).toLocaleString('en-GB')}</td><td className="ltr"><code>{x.action}</code></td><td className="small ltr">{x.organization_id?.slice(0, 8) || '—'}</td><td className="small ltr">{JSON.stringify(x.data).slice(0, 160)}</td></tr>)}</tbody></table></div>
}

const TOPIC: Record<string, string> = { GENERAL: 'استفسار عام', SALES: 'طلب عرض/اشتراك', SUPPORT: 'دعم فني', PARTNERSHIP: 'شراكة' }
const CST: Record<string, string> = { NEW: 'جديدة', READ: 'مقروءة', ARCHIVED: 'مؤرشفة' }
function ContactMsgs() {
  const [f, setF] = useState(''), [open, setOpen] = useState<string | null>(null)
  const m = useP('/contact-messages' + (f ? `?status=${f}` : ''), [f])
  const mark = async (id: string, status: string) => { await platform.call(`/contact-messages/${id}`, { method: 'PATCH', body: { status } }); m.load() }
  return <div style={{ display: 'grid', gap: 12 }}>
    <div className="row">{[['', 'الكل'], ['NEW', `جديدة${m.d?.new ? ` (${m.d.new})` : ''}`], ['READ', 'مقروءة'], ['ARCHIVED', 'مؤرشفة']].map(([k, l]) => <button key={k} className={'chip' + (f === k ? ' on' : '')} onClick={() => setF(k)}>{l}</button>)}</div>
    {m.e && <div className="err">{m.e}</div>}
    {m.d && !m.d.items.length && <div className="card mute">لا توجد رسائل.</div>}
    {m.d?.items.map((x: any) => <div key={x.id} className="card" style={{ display: 'grid', gap: 6, borderInlineStart: x.status === 'NEW' ? '4px solid var(--red)' : undefined }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div><b>{x.name}</b>{x.company && <span className="mute"> · {x.company}</span>} <span className="pill">{TOPIC[x.topic] || x.topic}</span> <span className="mute small">{CST[x.status]}</span></div>
        <span className="small mute ltr">{new Date(x.created_at).toLocaleString('en-GB')}</span></div>
      <div className="small ltr" style={{ textAlign: 'right' }}><a href={`mailto:${x.email}`}>{x.email}</a>{x.phone && <> · <a href={`https://wa.me/${String(x.phone).replace(/\D/g, '')}`} target="_blank" rel="noreferrer">{x.phone}</a></>}</div>
      <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.8 }}>{open === x.id || x.message.length < 220 ? x.message : x.message.slice(0, 220) + '…'}</div>
      <div className="row">{x.message.length >= 220 && <button className="btn s ghost" onClick={() => setOpen(open === x.id ? null : x.id)}>{open === x.id ? 'أقل' : 'عرض الكل'}</button>}
        {x.status !== 'READ' && <button className="btn s" onClick={() => mark(x.id, 'READ')}>تعليم كمقروءة</button>}
        {x.status !== 'ARCHIVED' && <button className="btn s ghost" onClick={() => mark(x.id, 'ARCHIVED')}>أرشفة</button>}
        {x.status !== 'NEW' && <button className="btn s ghost" onClick={() => mark(x.id, 'NEW')}>إعادة كجديدة</button>}</div>
    </div>)}
  </div>
}
