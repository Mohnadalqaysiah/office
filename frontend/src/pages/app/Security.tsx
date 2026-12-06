import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { useApi, fmtDate, fmtTime } from '../../components/ui'
import { useSession } from '../../session'
import { flagText, netText } from '../../flags'

const MODE: Record<string, string> = { off: 'إيقاف', flag: 'تنبيه فقط (يُسجَّل الحضور ويظهر تنبيه)', block: 'منع تسجيل الحضور' }
const DSTATUS: Record<string, [string, string]> = { ACTIVE: ['معتمد', 'var(--teal)'], PENDING: ['بانتظار الموافقة', 'var(--amber)'], REVOKED: ['ملغى', '#888'] }

export default function Security() {
  const s = useSession()
  const al = useApi('/api/v1/attendance/alerts?days=7'), devs = useApi('/api/v1/devices')
  const [msg, setMsg] = useState<[string, string] | null>(null), [busy, setBusy] = useState(''), [showAll, setShowAll] = useState(false)
  const [cfg, setCfg] = useState<any>(null), [countries, setCountries] = useState('')
  useEffect(() => { if (al.data && !cfg) { setCfg(al.data.security); setCountries(al.data.security.allowed_countries.join(', ')) } }, [al.data])
  const decide = async (url: string, ok: string) => { setBusy(url); setMsg(null); try { await api(url, { method: 'POST' }); setMsg(['ok', ok]); al.reload(); devs.reload() } catch (x) { setMsg(['err', errText(x)]) } finally { setBusy('') } }
  const saveCfg = async () => {
    setMsg(null)
    const allowed = countries.toUpperCase().split(/[\s,،]+/).filter(Boolean)
    try { await api('/api/v1/organization', { method: 'PATCH', body: { settings: { ...cfg, allowed_countries: allowed } } }); setMsg(['ok', 'تم حفظ سياسة الأمان']); al.reload(); s.reload() }
    catch (x) { setMsg(['err', errText(x)]) }
  }
  const a = al.data, can = a?.can_decide
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="top"><div><h1>الأجهزة والأمان</h1><div className="mute">الحضور يُسجَّل من أجهزة معتمدة فقط، وتظهر هنا أي محاولة من شبكة أو دولة غير معتادة.</div></div></div>
      {msg && <div className={msg[0]}>{msg[1]}</div>}
      {a && <div className="metrics">
        <div className="metric"><b className="num">{a.pending_devices.length}</b><span>أجهزة بانتظار الموافقة</span></div>
        <div className="metric"><b className="num">{a.pending_networks.length}</b><span>شبكات جديدة</span></div>
        <div className="metric"><b className="num">{a.flagged_sessions.length}</b><span>تنبيهات حضور (7 أيام)</span></div>
      </div>}

      <div className="card" style={{ display: 'grid', gap: 10 }}><h2>أجهزة بانتظار موافقتك</h2>
        {a?.pending_devices.length === 0 && <div className="mute">لا يوجد.</div>}
        {a?.pending_devices.map((d: any) => <div key={d.id} className="row" style={{ justifyContent: 'space-between', borderBottom: '1px solid var(--line)', paddingBottom: 8 }}>
          <div><b>{d.employee_name}</b> <span className="mute small">· {d.name} · {d.kind === 'BROWSER' ? 'متصفح' : 'تطبيق'} · {fmtDate(d.enrolled_at)} {fmtTime(d.enrolled_at)}</span></div>
          {can && <div className="row"><button className="btn s p" disabled={!!busy} onClick={() => decide(`/api/v1/devices/${d.id}/approve`, 'تم اعتماد الجهاز')}>موافقة</button>
            <button className="btn s d" disabled={!!busy} onClick={() => decide(`/api/v1/devices/${d.id}/revoke`, 'تم رفض الجهاز')}>رفض</button></div>}</div>)}
        <div className="mute small">وافق فقط على الأجهزة التي تعرفها. اسأل الموظف إذا لم تكن متأكداً أن هذا كمبيوتر العمل.</div>
      </div>

      <div className="card" style={{ display: 'grid', gap: 10 }}><h2>شبكات إنترنت جديدة</h2>
        <div className="mute small">أول شبكة يعمل منها الموظف تُعتمد تلقائياً. أي مزوّد إنترنت مختلف بعدها (مثلاً إنترنت الموبايل أو مقهى) يظهر هنا. اعتماده يوقف التنبيهات عنه.</div>
        {a?.pending_networks.length === 0 && <div className="mute">لا يوجد.</div>}
        {a?.pending_networks.map((n: any) => <div key={n.id} className="row" style={{ justifyContent: 'space-between', borderBottom: '1px solid var(--line)', paddingBottom: 8 }}>
          <div><b>{n.employee_name}</b> <span className="mute small">· {netText(n) || n.key} · أول ظهور {fmtDate(n.first_seen_at)} {fmtTime(n.first_seen_at)}</span></div>
          {can && <div className="row"><button className="btn s p" disabled={!!busy} onClick={() => decide(`/api/v1/networks/${n.id}/approve`, 'تم اعتماد الشبكة')}>اعتماد</button>
            <button className="btn s d" disabled={!!busy} onClick={() => decide(`/api/v1/networks/${n.id}/reject`, 'تم رفض الشبكة')}>رفض</button></div>}</div>)}
      </div>

      <div className="card"><h2>تسجيلات حضور عليها تنبيه</h2><div className="scroll"><table><thead><tr><th>الموظف</th><th>الوقت</th><th>التنبيه</th><th>الشبكة والدولة</th><th>IP</th></tr></thead><tbody>
        {a?.flagged_sessions.map((f: any) => <tr key={f.session_id}><td>{f.employee_name}</td><td className="small">{fmtDate(f.clock_in)} {fmtTime(f.clock_in)}</td>
          <td className="small" style={{ color: 'var(--amber)' }}>{flagText(f.flags)}</td><td className="small">{netText(f)}</td><td className="small ltr">{f.ip}</td></tr>)}
        {a?.flagged_sessions.length === 0 && <tr><td colSpan={5} className="mute">لا توجد تنبيهات.</td></tr>}</tbody></table></div>
        <div className="mute small" style={{ marginTop: 6 }}><a href="https://db-ip.com" target="_blank" rel="noreferrer">IP Geolocation by DB-IP</a></div></div>

      <div className="card"><div className="row" style={{ justifyContent: 'space-between' }}><h2>كل الأجهزة</h2><button className="btn s" onClick={() => setShowAll(!showAll)}>{showAll ? 'إخفاء' : 'عرض'}</button></div>
        {showAll && <div className="scroll"><table><thead><tr><th>الموظف</th><th>الجهاز</th><th>آخر اتصال</th><th>الحالة</th><th></th></tr></thead><tbody>
          {devs.data?.items.map((d: any) => <tr key={d.id}><td>{d.employee_name}</td><td className="small">{d.name} · {d.kind === 'BROWSER' ? 'متصفح' : 'تطبيق'}</td>
            <td className="small">{d.last_seen_at ? fmtDate(d.last_seen_at) + ' ' + fmtTime(d.last_seen_at) : '—'}</td>
            <td><span className="pill" style={{ background: DSTATUS[d.status]?.[1] }}>{DSTATUS[d.status]?.[0]}</span></td>
            <td>{d.status !== 'REVOKED' && <button className="btn s d" disabled={!!busy} onClick={() => decide(`/api/v1/devices/${d.id}/revoke`, 'تم إلغاء الجهاز')}>إلغاء</button>}</td></tr>)}</tbody></table></div>}</div>

      {cfg && s.can('organization.manage') && <div className="card" style={{ display: 'grid', gap: 12 }}><h2>سياسة أمان الحضور</h2>
        <label className="f" style={{ maxWidth: 520 }}><span>من أين يُسمح بتسجيل الحضور؟</span><select value={cfg.device_mode} onChange={e => setCfg({ ...cfg, device_mode: e.target.value })}>
          <option value="registered">من أجهزة معتمدة فقط: كمبيوتر بمتصفح معتمد أو تطبيق الحضور (موصى به)</option>
          <option value="any">من أي متصفح بعد تسجيل الدخول (يشمل الموبايل)</option></select></label>
        <label className="row"><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={cfg.require_device_approval} onChange={e => setCfg({ ...cfg, require_device_approval: e.target.checked })} />الأجهزة الجديدة تحتاج موافقة المدير</label>
        <label className="f" style={{ maxWidth: 220 }}><span>أقصى عدد أجهزة لكل موظف</span><input type="number" min={1} max={5} value={cfg.max_devices} onChange={e => setCfg({ ...cfg, max_devices: +e.target.value })} /></label>
        <div className="grid2">
          <label className="f"><span>شبكة إنترنت غير معتادة</span><select value={cfg.network_mode} onChange={e => setCfg({ ...cfg, network_mode: e.target.value })}>{Object.entries(MODE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="f"><span>تسجيل من خارج الدول المسموحة</span><select value={cfg.country_mode} onChange={e => setCfg({ ...cfg, country_mode: e.target.value })}>{Object.entries(MODE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        </div>
        <label className="f" style={{ maxWidth: 420 }}><span>الحضور من الموبايل (لمن تمنحه الصلاحية من صفحة الموظف): اسأله "هل ما زلت تعمل؟" كل</span>
          <select value={cfg.mobile_check_minutes} onChange={e => setCfg({ ...cfg, mobile_check_minutes: +e.target.value })}>{[15, 30, 45, 60, 90, 120].map(m => <option key={m} value={m}>{m} دقيقة</option>)}</select></label>
        <label className="f" style={{ maxWidth: 420 }}><span>الدول المسموحة (رموز من حرفين، مثل JO, SA, AE)</span><input className="ltr" value={countries} onChange={e => setCountries(e.target.value)} /></label>
        <div className="mute small">"منع" الشبكات يناسب الشركات التي يعمل موظفوها من مكتب بإنترنت ثابت. للعمل من البيت ننصح بـ "تنبيه فقط"، لأن عنوان الإنترنت المنزلي يتغير. VPN يمكنه إخفاء الدولة الحقيقية، لذلك الحماية الأساسية هي اعتماد الجهاز.</div>
        <button className="btn p" style={{ justifySelf: 'start' }} onClick={saveCfg}>حفظ السياسة</button>
      </div>}
    </div>
  )
}
