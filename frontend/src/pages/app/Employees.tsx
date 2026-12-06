import { useMemo, useState } from 'react'
import { api, errText } from '../../api'
import { useLive } from '../../live'
import { useSession } from '../../session'
import { Modal, StatePill, Timeline, dur, fmtDate, fmtTime, useApi } from '../../components/ui'

export default function Employees() {
  const s = useSession()
  const emps = useApi('/api/v1/employees'), depts = useApi('/api/v1/departments'), roles = useApi('/api/v1/roles')
  const invites = useApi(s.can('employees.invite') ? '/api/v1/invitations' : null)
  const [q, setQ] = useState(''), [fd, setFd] = useState(''), [sel, setSel] = useState<string | null>(null), [inv, setInv] = useState(false)
  useLive(m => { if (m.type === 'presence.changed') emps.setData((d: any) => d && { items: d.items.map((e: any) => e.id === m.employee_id ? { ...e, presence: { ...e.presence, state: m.state } } : e) }); if (m.type === 'membership.added') emps.reload() })
  const list = useMemo(() => (emps.data?.items || []).filter((e: any) => (!fd || e.department_id === fd) && (!q || (e.full_name + e.email + (e.job_title || '')).toLowerCase().includes(q.toLowerCase()))), [emps.data, q, fd])
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="top"><div><h1>الموظفون</h1><div className="mute">{emps.data?.items.length ?? '…'} موظف{s.ctx!.department_scope.length && !s.ctx!.permissions.includes('departments.manage') ? ' · أقسامك فقط' : ''}</div></div>
        {s.can('employees.invite') && <button className="btn p" onClick={() => setInv(true)}>دعوة موظفين</button>}</div>
      <div className="row"><input placeholder="بحث بالاسم أو البريد" value={q} onChange={x => setQ(x.target.value)} style={{ maxWidth: 320 }} />
        <select value={fd} onChange={x => setFd(x.target.value)} style={{ width: 'auto' }}><option value="">كل الأقسام</option>{depts.data?.items.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
      {emps.error && <div className="err">{emps.error}</div>}
      <div className="card scroll" style={{ padding: 0 }}><table>
        <thead><tr><th>الاسم</th><th>القسم</th><th>الدور</th><th>المكتب</th><th>الحالة</th><th></th></tr></thead>
        <tbody>{list.map((e: any) => (
          <tr key={e.id} style={{ cursor: 'pointer' }} onClick={() => setSel(e.id)}>
            <td><b>{e.full_name}</b> {e.is_demo && <span className="demo-badge">تجريبي</span>}<div className="mute small">{e.job_title || '—'} · <span className="ltr">{e.email}</span></div></td>
            <td>{e.department ? <><span className="dot" style={{ background: e.department.color, marginInlineEnd: 6 }} />{e.department.name}</> : '—'}</td>
            <td>{e.role_name}{e.status !== 'ACTIVE' && <span className="mute"> · {e.status === 'SUSPENDED' ? 'موقوف' : e.status}</span>}</td>
            <td className="ltr">{e.desk_ref || '—'}</td><td><StatePill state={e.presence.state} /></td><td><button className="btn s">تفاصيل</button></td>
          </tr>))}</tbody></table></div>
      {s.can('employees.invite') && <div className="card">
        <h2>الدعوات</h2>
        <div className="scroll"><table><thead><tr><th>البريد</th><th>الدور</th><th>الحالة</th><th>تنتهي</th><th></th></tr></thead><tbody>
          {invites.data?.items.map((i: any) => <tr key={i.id}><td className="ltr">{i.email}</td><td>{i.role_name}</td><td>{({ PENDING: 'بانتظار القبول', ACCEPTED: 'مقبولة', REVOKED: 'ملغاة', EXPIRED: 'منتهية' } as any)[i.status]}</td><td>{fmtDate(i.expires_at)}</td>
            <td>{i.status === 'PENDING' && <div className="row"><InviteAction id={i.id} action="resend" label="إعادة إرسال (رابط جديد)" done={invites.reload} /><InviteAction id={i.id} action="revoke" label="إلغاء" done={invites.reload} danger /></div>}</td></tr>)}
          {invites.data?.items.length === 0 && <tr><td colSpan={5} className="mute">لا توجد دعوات.</td></tr>}
        </tbody></table></div></div>}
      {inv && <InviteModal depts={depts.data?.items || []} roles={roles.data?.items || []} onClose={() => { setInv(false); invites.reload(); emps.reload() }} />}
      {sel && <EmployeeDrawer id={sel} depts={depts.data?.items || []} roles={roles.data?.items || []} onClose={() => setSel(null)} onChanged={() => emps.reload()} />}
    </div>
  )
}

function InviteAction({ id, action, label, done, danger }: any) {
  const [link, setLink] = useState('')
  return <>{link ? <CopyLink url={link} /> : <button className={'btn s' + (danger ? ' d' : '')} onClick={async () => { const r = await api(`/api/v1/invitations/${id}/${action}`, { method: 'POST' }); if (r.accept_url) setLink(r.accept_url); done() }}>{label}</button>}</>
}
function CopyLink({ url }: { url: string }) {
  const [ok, setOk] = useState(false)
  return <span className="row" style={{ gap: 6 }}><input readOnly value={url} className="ltr" style={{ fontSize: 12, minHeight: 32, padding: '4px 8px', width: 220 }} onFocus={e => e.target.select()} />
    <button className="btn s" onClick={async () => { try { await navigator.clipboard.writeText(url); setOk(true) } catch { /* select instead */ } }}>{ok ? 'نُسخ' : 'نسخ'}</button></span>
}

function InviteModal({ depts, roles, onClose }: any) {
  const s = useSession()
  const [tab, setTab] = useState<'one' | 'bulk' | 'csv'>('one')
  const [f, setF] = useState({ email: '', full_name: '', role_key: 'EMPLOYEE', department_id: s.ctx!.department_scope[0] || '', job_title: '', gender: 'MALE' })
  const [bulk, setBulk] = useState(''), [file, setFile] = useState<File | null>(null)
  const [res, setRes] = useState<any>(null), [e, setE] = useState(''), [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<any>) => { setBusy(true); setE(''); try { setRes(await fn()) } catch (x) { setE(errText(x)) } finally { setBusy(false) } }
  const csvForm = (commit: boolean) => { const fd = new FormData(); fd.append('file', file!); return api(`/api/v1/invitations/import?commit=${commit}`, { form: fd, method: 'POST' }) }
  return (
    <Modal title="دعوة موظفين" onClose={onClose} wide>
      <div className="seg gl" style={{ display: 'inline-flex', marginBottom: 14 }}>{(['one', 'bulk', 'csv'] as const).map(t => <button key={t} className={tab === t ? 'on' : ''} onClick={() => { setTab(t); setRes(null) }}>{({ one: 'دعوة فردية', bulk: 'عدة بريدات', csv: 'استيراد CSV' })[t]}</button>)}</div>
      {tab !== 'csv' && <div className="grid2" style={{ marginBottom: 10 }}>
        <label className="f"><span>الدور</span><select value={f.role_key} onChange={x => setF({ ...f, role_key: x.target.value })}>{roles.filter((r: any) => r.assignable).map((r: any) => <option key={r.key} value={r.key}>{r.name_ar}</option>)}</select></label>
        <label className="f"><span>القسم</span><select value={f.department_id} onChange={x => setF({ ...f, department_id: x.target.value })}><option value="">بدون قسم</option>{depts.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label></div>}
      {tab === 'one' && <form style={{ display: 'grid', gap: 10 }} onSubmit={ev => { ev.preventDefault(); run(() => api('/api/v1/invitations', { body: { ...f, department_id: f.department_id || null, full_name: f.full_name || null, job_title: f.job_title || null } })) }}>
        <div className="grid2">
          <label className="f"><span>البريد الإلكتروني</span><input type="email" className="ltr" required value={f.email} onChange={x => setF({ ...f, email: x.target.value })} /></label>
          <label className="f"><span>الاسم (اختياري)</span><input value={f.full_name} onChange={x => setF({ ...f, full_name: x.target.value })} /></label>
          <label className="f"><span>المسمى الوظيفي</span><input value={f.job_title} onChange={x => setF({ ...f, job_title: x.target.value })} /></label>
          <label className="f"><span>شخصية افتراضية</span><select value={f.gender} onChange={x => setF({ ...f, gender: x.target.value })}><option value="MALE">رجل</option><option value="FEMALE">امرأة</option></select></label>
        </div>
        <button className="btn p" disabled={busy}>إرسال الدعوة</button></form>}
      {tab === 'bulk' && <form style={{ display: 'grid', gap: 10 }} onSubmit={ev => { ev.preventDefault(); run(() => api('/api/v1/invitations/bulk', { body: { emails: bulk.split(/[\s,;]+/).filter(Boolean), role_key: f.role_key, department_id: f.department_id || null } })) }}>
        <label className="f"><span>البريدات (سطر لكل بريد أو مفصولة بفواصل)</span><textarea className="ltr" rows={5} value={bulk} onChange={x => setBulk(x.target.value)} required /></label>
        <button className="btn p" disabled={busy}>إرسال الدعوات</button></form>}
      {tab === 'csv' && <div style={{ display: 'grid', gap: 10 }}>
        <div className="mute small">الأعمدة: <code className="ltr">email,full_name,role,department,job_title,gender</code> — UTF-8، يدعم الأسماء العربية، حتى 2000 صف.</div>
        <input type="file" accept=".csv,text/csv" onChange={x => { setFile(x.target.files?.[0] || null); setRes(null) }} />
        <div className="row"><button className="btn" disabled={!file || busy} onClick={() => run(() => csvForm(false))}>فحص الملف</button>
          <button className="btn p" disabled={!file || busy || !res || res.committed || !res.ok} onClick={() => run(() => csvForm(true))}>تأكيد وإرسال {res && !res.committed ? `(${res.ok})` : ''}</button></div></div>}
      {e && <div className="err" style={{ marginTop: 10 }}>{e}</div>}
      {res && <div style={{ marginTop: 14 }}>
        {res.accept_url && <div className="ok" style={{ display: 'grid', gap: 8 }}><span>تم إنشاء الدعوة{res.email_sent ? ' وإرسالها بالبريد.' : '. البريد غير مُعدّ على الخادم — انسخ الرابط وشاركه مع الموظف:'}</span><CopyLink url={res.accept_url} /></div>}
        {(res.results) && <div className="scroll"><table><thead><tr><th>البريد</th><th>النتيجة</th><th>الرابط</th></tr></thead><tbody>
          {res.results.map((r: any, i: number) => <tr key={i}><td className="ltr">{r.email}</td><td>{r.result === 'ok' ? '✓' : r.result}</td><td>{r.accept_url && <CopyLink url={r.accept_url} />}</td></tr>)}</tbody></table></div>}
      </div>}
    </Modal>
  )
}

function EmployeeDrawer({ id, depts, roles, onClose, onChanged }: any) {
  const s = useSession()
  const emp = useApi(`/api/v1/employees/${id}`, [id])
  const tl = useApi(s.can('attendance.view') ? `/api/v1/employees/${id}/timeline` : null, [id])
  const scene = useApi(s.can('employees.manage') ? '/api/v1/office/scene' : null)
  const [e, setE] = useState(''), [ok, setOk] = useState('')
  const d = emp.data
  const act = async (fn: () => Promise<any>, msg = 'تم الحفظ') => { setE(''); setOk(''); try { await fn(); setOk(msg); emp.reload(); onChanged() } catch (x) { setE(errText(x)) } }
  const [role, setRole] = useState<string>(''), [scopes, setScopes] = useState<string[]>([]), [rm, setRm] = useState(false)
  const freeDesks = (scene.data?.desks || []).filter((x: any) => !x.employee_id || x.employee_id === id)
  return (
    <div className="overlay" style={{ placeItems: 'stretch', padding: 0 }} onMouseDown={ev => ev.target === ev.currentTarget && onClose()}>
      <div className="drawer">
        <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>{d?.full_name || '…'}</h2><button className="xbtn" onClick={onClose} aria-label="إغلاق">×</button></div>
        {d && <>
          <div className="mute">{d.job_title || '—'} · {d.department?.name || 'بدون قسم'} · <span className="ltr">{d.email}</span></div>
          <div className="kv"><div><span>الحالة</span><b><StatePill state={d.presence.state} /></b></div><div><span>المكتب</span><b className="ltr">{d.desk_ref || '—'}</b></div>
            <div><span>الدور</span><b>{d.role_name}</b></div><div><span>آخر نبضة</span><b>{fmtTime(d.presence.last_heartbeat_at)}</b></div></div>
          {tl.data && <><h3>خط اليوم</h3><Timeline segs={tl.data.timeline} />
            <h3 style={{ marginTop: 14 }}>جلسات العمل (آخر 14 يوماً)</h3>
            <table><tbody>{tl.data.history.slice(0, 10).map((x: any) => <tr key={x.id}><td>{fmtDate(x.clock_in)}</td><td className="num ltr">{fmtTime(x.clock_in)} – {x.clock_out ? fmtTime(x.clock_out) : 'جارية'}</td><td className="num">{dur(x.seconds)}</td><td>{x.late ? <span style={{ color: '#ff9d7a' }}>متأخر</span> : ''}</td></tr>)}</tbody></table></>}
          {s.can('employees.manage') && <div style={{ display: 'grid', gap: 10, marginTop: 16 }}>
            <h3>البيانات</h3>
            <EditFields d={d} depts={depts} save={(body: any) => act(() => api(`/api/v1/employees/${id}`, { method: 'PATCH', body }))} />
            <label className="f"><span>المكتب المخصص</span><select value={d.desk_ref || ''} onChange={x => act(() => api(`/api/v1/employees/${id}/desk`, { method: 'PUT', body: { desk_ref: x.target.value || null } }), 'تم تعيين المكتب')}>
              <option value="">بدون مكتب</option>{freeDesks.map((x: any) => <option key={x.ref} value={x.ref}>{x.ref}</option>)}</select></label>
          </div>}
          {s.can('roles.assign') && <div style={{ display: 'grid', gap: 8, marginTop: 14 }}>
            <h3>الدور والصلاحيات</h3>
            <select value={role || d.role} onChange={x => setRole(x.target.value)}>{roles.filter((r: any) => r.assignable || r.key === d.role).map((r: any) => <option key={r.key} value={r.key}>{r.name_ar}</option>)}</select>
            {(role || d.role) === 'DEPARTMENT_MANAGER' && <div className="row">{depts.map((x: any) => <label key={x.id} className="row" style={{ gap: 4 }}><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={scopes.includes(x.id)} onChange={ev => setScopes(ev.target.checked ? [...scopes, x.id] : scopes.filter(y => y !== x.id))} />{x.name}</label>)}</div>}
            <button className="btn s" onClick={() => act(() => api(`/api/v1/employees/${id}/role`, { method: 'PUT', body: { role_key: role || d.role, department_ids: scopes } }), 'تم تغيير الدور')}>حفظ الدور</button>
            <Grants mid={d.membership_id} />
          </div>}
          {s.can('employees.manage') && <div className="row" style={{ marginTop: 16 }}>
            {d.status === 'ACTIVE' ? <button className="btn s" onClick={() => act(() => api(`/api/v1/employees/${id}/suspend`, { method: 'POST' }), 'تم الإيقاف')}>إيقاف مؤقت</button>
              : <button className="btn s" onClick={() => act(() => api(`/api/v1/employees/${id}/reactivate`, { method: 'POST' }), 'تمت إعادة التفعيل')}>إعادة تفعيل</button>}
            {s.can('avatars.reset') && <button className="btn s" onClick={() => act(() => api(`/api/v1/employees/${id}/avatar/reset`, { method: 'POST' }), 'أُعيدت الشخصية للافتراضي')}>إعادة الشخصية للافتراضي</button>}
            {!rm ? <button className="btn s d" onClick={() => setRm(true)}>إزالة من الشركة</button>
              : <button className="btn s d" onClick={() => { setRm(false); act(() => api(`/api/v1/employees/${id}/remove`, { method: 'POST' }), 'تمت الإزالة') }}>تأكيد الإزالة نهائياً</button>}
          </div>}
          {e && <div className="err" style={{ marginTop: 10 }}>{e}</div>}{ok && <div className="ok" style={{ marginTop: 10 }}>{ok}</div>}
        </>}
      </div>
    </div>
  )
}

function EditFields({ d, depts, save }: any) {
  const [f, setF] = useState({ job_title: d.job_title || '', department_id: d.department_id || '', gender: d.gender || 'MALE' })
  return <div className="grid2">
    <label className="f"><span>المسمى الوظيفي</span><input value={f.job_title} onChange={x => setF({ ...f, job_title: x.target.value })} /></label>
    <label className="f"><span>القسم</span><select value={f.department_id} onChange={x => setF({ ...f, department_id: x.target.value })}><option value="">بدون</option>{depts.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
    <button className="btn s" style={{ gridColumn: '1/-1' }} onClick={() => save({ job_title: f.job_title || null, department_id: f.department_id || null })}>حفظ البيانات</button>
  </div>
}

/** Per-person features on top of the role: chat, calls, meetings, hosting rooms, presence from the phone. */
function Grants({ mid }: { mid: string }) {
  const g = useApi(`/api/v1/comm/members/${mid}/permissions`, [mid])
  const [e, setE] = useState('')
  const set = async (key: string, val: boolean | null) => { setE(''); try { g.setData(await api(`/api/v1/comm/members/${mid}/permissions`, { method: 'PUT', body: { grants: { [key]: val } } })) } catch (x) { setE(errText(x)) } }
  if (!g.data) return null
  return <div style={{ display: 'grid', gap: 6, marginTop: 10 }}>
    <h3>ميزات التواصل والحضور لهذا الشخص</h3>
    {g.data.items.map((x: any) => <div key={x.key} className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
      <label className="row" style={{ gap: 8, flexWrap: 'nowrap' }}><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={x.effective} onChange={ev => set(x.key, ev.target.checked === x.from_role ? null : ev.target.checked)} />
        <span>{x.name_ar}</span></label>
      <span className="small mute">{x.override === null || x.override === undefined ? (x.from_role ? 'من الدور' : '') : x.override ? 'ممنوحة خصيصاً' : 'مسحوبة خصيصاً'}</span></div>)}
    {e && <div className="err">{e}</div>}
  </div>
}
