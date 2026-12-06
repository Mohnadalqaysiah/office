import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, errText } from '../../api'
import { OfficeView, STATE_AR, STATE_COLORS, type Emp } from '../../engine/office'
import { useLive } from '../../live'
import { useSession } from '../../session'
import { useComm } from '../../comm/CommProvider'
import { StatePill, Timeline, dur, fmtTime, initials } from '../../components/ui'
import { useWebAgent } from '../../webagent'
import { attend } from '../../device'

const PRESENT = ['CLOCKED_IN', 'WORKING', 'IDLE', 'ON_BREAK', 'IN_MEETING', 'AWAY']

export default function Office() {
  const s = useSession(), nav = useNavigate()
  const canvas = useRef<HTMLCanvasElement>(null), tags = useRef<HTMLDivElement>(null), view = useRef<OfficeView | null>(null)
  const [scene, setScene] = useState<any>(null), [emps, setEmps] = useState<Record<string, Emp>>({})
  const [loading, setLoading] = useState('تحميل بيانات المكتب…'), [err, setErr] = useState('')
  const [mode, setMode] = useState<'orbit' | 'fp'>('orbit'), [sel, setSel] = useState<string | null>(null), [dept, setDept] = useState('')
  const [hint, setHint] = useState(''), [viewIdx, setViewIdx] = useState(0)
  const [edit, setEdit] = useState(false), [editItem, setEditItem] = useState<any>(null), [layoutDirty, setLayoutDirty] = useState<any>(null), [feed, setFeed] = useState<any[]>([])
  const isTouch = useMemo(() => matchMedia('(pointer:coarse)').matches, [])
  const me = s.ctx!.employee_id
  const myState = me ? emps[me]?.presence.state || null : null
  useWebAgent(myState, 5, st => me && setEmps(x => ({ ...x, [me]: { ...x[me], presence: { ...x[me].presence, state: st } } })))

  // boot engine + scene
  useEffect(() => {
    let v: OfficeView | null = null, dead = false
    ;(async () => {
      try {
        const sc = await api('/api/v1/office/scene')
        if (dead) return
        setScene(sc); setEmps(Object.fromEntries(sc.employees.map((e: Emp) => [e.id, e])))
        v = view.current = new OfficeView(canvas.current!, tags.current!, isTouch)
        v.company = sc.org.name
        v.onSelect = id => setSel(id)
        v.onEditSelect = it => setEditItem(it ? { ...it } : null)
        setLoading('بناء المكتب…'); await new Promise(r => setTimeout(r, 30))
        v.buildEnvironment(sc.layout)
        setLoading('تجهيز الشخصيات…')
        await v.setEmployees(sc.employees)
        if (!dead) { setLoading(''); flash(isTouch ? 'اسحب للتدوير · إصبعان للتحريك والتكبير · اضغط على موظف لعرض ملفه' : 'اسحب للتدوير · العجلة للتكبير · زر الفأرة الأيمن للتحريك · اضغط على موظف لعرض ملفه') }
      } catch (e) { setErr(errText(e)); setLoading('') }
    })()
    return () => { dead = true; v?.dispose(); view.current = null }
  }, [])

  // live updates from the tenant channel
  const live = useLive(m => {
    const v = view.current
    if (m.type === 'presence.changed') {
      setEmps(x => x[m.employee_id] ? { ...x, [m.employee_id]: { ...x[m.employee_id], presence: { ...x[m.employee_id].presence, state: m.state, since: m.since, app: m.app } } } : x)
      v?.setPresence(m.employee_id, m.state, { since: m.since })
      setFeed(f => [{ ...m, at: Date.now() }, ...f].slice(0, 30))
    } else if (['membership.added', 'membership.changed', 'avatar.updated', 'office.desks_changed', 'office.layout_published'].includes(m.type)) {
      api('/api/v1/office/scene').then(async sc => {
        setScene(sc); setEmps(Object.fromEntries(sc.employees.map((e: Emp) => [e.id, e])))
        if (m.type === 'office.layout_published' && !edit) v?.buildEnvironment(sc.layout)
        await v?.setEmployees(sc.employees)
      }).catch(() => {})
    }
  })

  const flash = (t: string) => { setHint(t); setTimeout(() => setHint(''), 6000) }
  const switchMode = (m: 'orbit' | 'fp') => { view.current?.setMode(m); setMode(m); flash(m === 'fp' ? (isTouch ? 'المقبض للمشي · اسحب الشاشة للنظر' : 'WASD للمشي · Shift للجري · اسحب بالفأرة للنظر') : 'وضع الإدارة') }
  const list = Object.values(emps)
  const counts = (st: string) => list.filter(e => e.presence.state === st && (!dept || e.department?.id === dept)).length
  const online = list.filter(e => PRESENT.includes(e.presence.state) && (!dept || e.department?.id === dept)).length
  const depts = useMemo(() => { const m = new Map<string, any>(); list.forEach(e => e.department && m.set(e.department.id, e.department)); return [...m.values()] }, [scene])
  const views = view.current?.views() || []
  const canEdit = s.can('office.manage')

  const doMe = async (a: string, body?: any) => { try { const r = await attend(a, body || {}); if (me) { setEmps(x => ({ ...x, [me]: { ...x[me], presence: { ...x[me].presence, state: r.state } } })); view.current?.setPresence(me, r.state) } } catch (e) { flash(errText(e)) } }
  const saveLayout = async () => {
    try { const r = await api('/api/v1/office/layout', { method: 'PUT', body: { layout: layoutDirty, base_version: scene.floor.version } }); setScene({ ...scene, layout: layoutDirty, floor: { ...scene.floor, version: r.version } }); setLayoutDirty(null); flash('تم حفظ تصميم المكتب') }
    catch (e: any) { flash(errText(e) + (e.details?.desks ? ': ' + e.details.desks.join(', ') : '')) }
  }
  const editOp = (fn: (lay: any, i: number) => void) => { const v = view.current; if (!v || !v.editSel) return; const idx = v.layout.items.indexOf(v.editSel); const lay = v.editLayout(l => fn(l, idx)); setLayoutDirty(lay) }
  const addItem = (it: any) => { const v = view.current!; const t = v.orbit.target; const lay = v.editLayout(l => { l.items.push({ ...it, x: +t.x.toFixed(2), z: +t.z.toFixed(2) }) }); setLayoutDirty(lay); v.selectEditItem(lay.items[lay.items.length - 1]) }

  return (
    <div className="office">
      <canvas ref={canvas} />
      <div className="tags" ref={tags} />
      {loading && <div className="loading"><div><b style={{ fontSize: 20 }}>{scene?.org?.name || 'المكتب الافتراضي'}</b><div className="mute">{loading}</div><div className="prog"><i style={{ width: loading.startsWith('تحميل') ? '20%' : loading.startsWith('بناء') ? '50%' : '80%' }} /></div></div></div>}
      {err && <div className="loading"><div><div className="err">{err}</div><button className="btn" style={{ marginTop: 12 }} onClick={() => nav('/app')}>رجوع</button></div></div>}
      <div className="otop">
        <div className="obar">
          <button className="btn s gl" onClick={() => nav(s.can('reports.view') ? '/app' : '/app/me')}>→ لوحة التحكم</button>
          <div className="gl row" style={{ padding: '5px 12px', gap: 8 }}><b>{scene?.org?.name}</b>{scene?.org?.demo && <span className="demo-badge">تجريبية</span>}<span className="small" style={{ color: live === 'live' ? 'var(--teal)' : 'var(--mute)' }}>● {live === 'live' ? 'مباشر' : 'جارٍ الاتصال'}</span></div>
          {me && <div className="gl row" style={{ padding: 4, gap: 4 }}>
            <StatePill state={myState || 'OFFLINE'} />
            {!PRESENT.includes(myState || '') && <button className="btn s p" onClick={() => doMe('clock-in')}>تسجيل الحضور</button>}
            {myState === 'CLOCKED_IN' && <button className="btn s p" onClick={() => doMe('active')}>بدء العمل</button>}
            {['WORKING', 'IDLE'].includes(myState || '') && <button className="btn s" onClick={() => doMe('break-start', { kind: 'short' })}>استراحة</button>}
            {myState === 'ON_BREAK' && <button className="btn s p" onClick={() => doMe('break-end')}>إنهاء الاستراحة</button>}
            {myState === 'IN_MEETING' && <button className="btn s p" onClick={() => doMe('meeting-end')}>إنهاء الاجتماع</button>}
            {PRESENT.includes(myState || '') && <button className="btn s d" onClick={() => doMe('clock-out')}>انصراف</button>}
          </div>}
        </div>
        <div className="strip">{[['متصلون', online, STATE_COLORS.CLOCKED_IN], ['يعملون', counts('WORKING'), STATE_COLORS.WORKING], ['خاملون', counts('IDLE'), STATE_COLORS.IDLE], ['استراحة', counts('ON_BREAK'), STATE_COLORS.ON_BREAK], ['اجتماع', counts('IN_MEETING'), STATE_COLORS.IN_MEETING], ['بعيد', counts('AWAY'), STATE_COLORS.AWAY], ['خارج المكتب', list.filter(e => !PRESENT.includes(e.presence.state)).length, '#6b7580']].map(([l, v, c]) =>
          <div className="m2" key={l as string}><b className="num">{v as number}</b><span><i className="dot" style={{ background: c as string }} />{l as string}</span></div>)}</div>
        {!edit && <div className="strip">{views.map(([l, fn], i) => <button key={l} className={'chip' + (i === viewIdx ? ' on' : '')} onClick={() => { setViewIdx(i); fn() }}>{l}</button>)}</div>}
      </div>
      {edit && <div className="sheet" style={{ maxWidth: 380 }}>
        <div className="sh"><b>تصميم المكتب</b><button className="xbtn" onClick={() => { setEdit(false); view.current?.setEditMode(false); if (layoutDirty) { view.current?.editLayout(l => Object.assign(l, scene.layout)); setLayoutDirty(null) } }}>×</button></div>
        <div className="sb" style={{ display: 'grid', gap: 10 }}>
          <div className="mute small">اضغط على مكتب أو نبتة أو كنبة لتحديدها، ثم حرّكها أو دوّرها. أضف عناصر جديدة في مركز الكاميرا. الحفظ يُنشئ إصداراً جديداً للمكتب.</div>
          {editItem ? <div style={{ display: 'grid', gap: 8 }}>
            <b>{({ desk: 'مكتب ' + (editItem.ref || ''), plant: 'نبتة', sofa: 'كنبة', roundTable: 'طاولة', shelf: 'رف كتب' } as any)[editItem.t] || editItem.t}</b>
            <div className="row" style={{ justifyContent: 'center' }}>
              <button className="btn s" onClick={() => editOp((l, i) => { l.items[i].z += 0.25 })}>▲</button><button className="btn s" onClick={() => editOp((l, i) => { l.items[i].z -= 0.25 })}>▼</button>
              <button className="btn s" onClick={() => editOp((l, i) => { l.items[i].x -= 0.25 })}>◀</button><button className="btn s" onClick={() => editOp((l, i) => { l.items[i].x += 0.25 })}>▶</button>
              <button className="btn s" onClick={() => editOp((l, i) => { l.items[i].h = ((l.items[i].h || 0) + Math.PI / 2) % (Math.PI * 2) })}>⟳ 90°</button>
              <button className="btn s d" onClick={() => editOp((l, i) => { l.items.splice(i, 1) })}>حذف</button>
            </div></div> : <div className="mute">لا يوجد عنصر محدد.</div>}
          <div className="row">
            <button className="btn s" onClick={() => { const n = (scene.layout.items.filter((x: any) => x.t === 'desk').length + 1); addItem({ t: 'desk', ref: `N-${n}-${Math.random().toString(36).slice(2, 5)}`, h: 0, kind: 'bench' }) }}>+ مكتب</button>
            <button className="btn s" onClick={() => addItem({ t: 'plant', s: 1.1 })}>+ نبتة</button>
            <button className="btn s" onClick={() => addItem({ t: 'sofa', h: 0, len: 2.2, m: 'sofa' })}>+ كنبة</button>
          </div>
          <button className="btn p" disabled={!layoutDirty} onClick={saveLayout}>حفظ التصميم</button>
        </div></div>}
      {sel && emps[sel] && !edit && <Profile e={emps[sel]} onClose={() => view.current?.select(null)} onFocus={() => view.current?.focus(sel)} />}
      <div className="odock">
        <div className="seg gl"><button className={mode === 'orbit' ? 'on' : ''} onClick={() => switchMode('orbit')}>الإدارة</button><button className={mode === 'fp' ? 'on' : ''} onClick={() => switchMode('fp')}>منظور أول</button></div>
        <select className="btn gl" style={{ width: 'auto', maxWidth: 150 }} value={dept} onChange={x => { setDept(x.target.value); view.current?.setDeptFilter(x.target.value || null) }} aria-label="القسم"><option value="">كل الأقسام</option>{depts.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        {canEdit && !edit && mode === 'orbit' && <button className="btn gl" onClick={() => { setEdit(true); view.current?.setEditMode(true); view.current?.select(null) }}>تصميم المكتب</button>}
        {feed.length > 0 && !isTouch && <div className="gl small" style={{ padding: '6px 10px', maxWidth: 360, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
          <span className="dot" style={{ background: STATE_COLORS[feed[0].state] }} /> {emps[feed[0].employee_id]?.name}: {STATE_AR[feed[0].state]}</div>}
      </div>
      {mode === 'fp' && <div className="cross" />}
      {mode === 'fp' && isTouch && <Joy onMove={(x, y) => view.current?.setJoystick(x, y)} />}
      <div className="hint gl" style={{ opacity: hint ? 1 : 0 }}>{hint}</div>
    </div>
  )
}

function Joy({ onMove }: { onMove: (x: number, y: number) => void }) {
  const ref = useRef<HTMLDivElement>(null), knob = useRef<HTMLElement>(null), id = useRef<number | null>(null)
  const move = (ev: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); let x = (ev.clientX - r.left - r.width / 2) / (r.width / 2), y = (ev.clientY - r.top - r.height / 2) / (r.height / 2); const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l } onMove(x, y); knob.current!.style.transform = `translate(${x * 34}px,${y * 34}px)` }
  const end = () => { id.current = null; onMove(0, 0); knob.current!.style.transform = '' }
  return <div className="joy" ref={ref} onPointerDown={ev => { id.current = ev.pointerId; ref.current!.setPointerCapture(ev.pointerId); move(ev) }} onPointerMove={ev => ev.pointerId === id.current && move(ev)} onPointerUp={end} onPointerCancel={end}><i ref={knob as any} /></div>
}

function Profile({ e, onClose, onFocus }: { e: Emp, onClose: () => void, onFocus: () => void }) {
  const s = useSession()
  const [tl, setTl] = useState<any>(null)
  useEffect(() => { setTl(null); if (e.detail && s.can('attendance.view')) api(`/api/v1/employees/${e.id}/timeline`).then(setTl).catch(() => {}) }, [e.id, e.presence.state])
  const open = tl?.sessions_today?.find((x: any) => !x.clock_out)
  return (
    <div className="sheet">
      <div className="sh">
        <div className="av" style={{ background: e.department?.color || '#557' }}>{initials(e.full_name || e.name)}</div>
        <div><b style={{ fontSize: 17 }}>{e.name}</b><div className="mute small">{e.job_title || '—'} · {e.department?.name || '—'}</div></div>
        <button className="xbtn" onClick={onClose} aria-label="إغلاق">×</button>
      </div>
      <div className="sb">
        <StatePill state={e.presence.state} /> <span className="mute small">منذ {fmtTime(e.presence.since)}</span>
        <ContactRow employeeId={e.id} />
        <div className="kv">
          <div><span>المكتب</span><b className="ltr">{e.desk_ref || '—'}</b></div>
          {e.detail ? <>
            <div><span>تسجيل الدخول</span><b>{tl?.sessions_today?.[0] ? fmtTime(tl.sessions_today[0].clock_in) + (tl.sessions_today[0].late ? ' · متأخر' : '') : '—'}</b></div>
            <div><span>مدة الجلسة</span><b>{open ? dur((Date.now() - +new Date(open.clock_in)) / 1000) : '—'}</b></div>
            <div><span>اتصال الجهاز</span><b>{e.presence.state === 'AWAY' ? 'منقطع' : PRESENT.includes(e.presence.state) ? 'متصل' : 'غير متصل'}</b></div>
            <div><span>التطبيق (إن سمحت السياسة)</span><b>{e.presence.state === 'WORKING' && e.presence.app ? e.presence.app : '—'}</b></div>
            <div><span>البريد</span><b className="ltr small">{(e as any).email}</b></div>
          </> : <div><span>القسم</span><b>{e.department?.name || '—'}</b></div>}
        </div>
        {tl && <><h3>خط اليوم</h3><Timeline segs={tl.timeline} />
          {tl.breaks.length > 0 && <><h3 style={{ marginTop: 12 }}>الاستراحات</h3><table><tbody>{tl.breaks.map((b: any, i: number) => <tr key={i}><td>{b.kind === 'lunch' ? 'غداء' : 'قصيرة'}</td><td className="num">{fmtTime(b.started_at)} – {b.ended_at ? fmtTime(b.ended_at) : 'جارية'}</td><td className="num">{dur(b.seconds)}</td></tr>)}</tbody></table></>}
          <h3 style={{ marginTop: 12 }}>سجل الحضور</h3><table><tbody>{tl.history.slice(0, 8).map((x: any) => <tr key={x.id}><td>{new Date(x.clock_in).toLocaleDateString('ar-JO-u-nu-latn', { weekday: 'short', day: 'numeric', month: 'numeric' })}</td><td className="num">{fmtTime(x.clock_in)} – {x.clock_out ? fmtTime(x.clock_out) : 'جارية'}</td><td className="num">{dur(x.seconds)}</td></tr>)}</tbody></table></>}
        <div className="row" style={{ marginTop: 12 }}><button className="btn s p" onClick={onFocus}>تتبّع بالكاميرا</button></div>
        <p className="mute small" style={{ marginTop: 12 }}>الحركة داخل المكتب تمثيل بصري للحالة الموثّقة وليست موقع الموظف الفعلي. حالة النشاط ليست قياساً للإنتاجية.</p>
      </div>
    </div>
  )
}

/** Message / call a colleague straight from the 3D office. */
function ContactRow({ employeeId }: { employeeId: string }) {
  const c = useComm(), nav = useNavigate()
  const m = c.members.find(x => x.employee_id === employeeId)
  if (!m || m.me || !c.can('comm.chat')) return null
  return <div className="row" style={{ margin: '10px 0' }}>
    {m.can_chat && <button className="btn s" onClick={() => nav(`/app/chat?to=${m.member_id}`)}>💬 رسالة</button>}
    {c.can('comm.call') && m.can_call && <button className="btn s p" disabled={!m.online || c.call.phase !== 'idle'} onClick={() => c.startCall(m.member_id)}>📞 {m.online ? 'اتصال صوتي' : 'غير متصل'}</button>}
  </div>
}
