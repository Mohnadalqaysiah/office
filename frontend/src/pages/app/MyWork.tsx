import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errText } from '../../api'
import { useLive } from '../../live'
import { useSession } from '../../session'
import { StatePill, Timeline, dur, fmtDate, fmtTime, useApi } from '../../components/ui'
import { askIdlePermission, idlePermission, useWebAgent } from '../../webagent'
import { attend } from '../../device'
import ComputerSetup, { useComputer } from '../../components/ComputerSetup'
import { flagText, netText } from '../../flags'

export default function MyWork() {
  const s = useSession()
  const t = useApi('/api/v1/me/attendance/today'), hist = useApi('/api/v1/me/attendance?days=30'), act = useApi('/api/v1/me/activity')
  const pol = useApi('/api/v1/monitoring-policy')
  const [e, setE] = useState(''), [busy, setBusy] = useState(false), [acked, setAcked] = useState(false)
  const state = t.data?.state || 'OFFLINE'
  const me = s.ctx!.employee_id
  useWebAgent(t.data ? state : null, pol.data?.config?.idle_minutes || 5, () => t.reload())
  useLive(m => { if (m.type === 'presence.changed' && m.employee_id === me) { t.reload(); act.reload() } })
  const comp = useComputer()
  const sec = t.data?.security, needDevice = sec?.device_mode === 'registered', deviceOk = comp.st?.status === 'ACTIVE'
  const go = async (a: string, body?: any) => { setBusy(true); setE(''); try {
    if (a === 'clock-in' && deviceOk && (await idlePermission()) === 'prompt') await askIdlePermission()   // asked once, on a click
    await attend(a, body || {}); await t.reload(); hist.reload(); act.reload() } catch (x) { setE(errText(x)) } finally { setBusy(false) } }
  const present = ['CLOCKED_IN', 'WORKING', 'IDLE', 'ON_BREAK', 'IN_MEETING', 'AWAY'].includes(state)
  const open = t.data?.sessions?.find((x: any) => !x.clock_out)
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {s.ctx!.policy_ack_required && !acked && pol.data && <div className="card" style={{ borderColor: 'var(--teal)' }}>
        <h2>سياسة الحضور في {s.ctx!.organization.name}</h2>
        <p className="mute">تجمع الشركة البيانات التالية فقط، وتستطيع رؤيتها كاملة في هذه الصفحة:</p>
        <ul>{pol.data.config.attendance && <li>أوقات تسجيل الحضور والانصراف والاستراحات</li>}{pol.data.config.heartbeat && <li>نبضات اتصال الجهاز (متصل / غير متصل)</li>}
          {pol.data.config.idle_detection && <li>كشف الخمول بعد {pol.data.config.idle_minutes} دقائق دون إدخال — دون تسجيل ما تكتبه</li>}{pol.data.config.app_metadata && <li>اسم التطبيق النشط فقط</li>}</ul>
        <p className="mute small">لا تسجيل لضغطات المفاتيح، ولا لقطات شاشة، ولا كاميرا أو ميكروفون.</p>
        <button className="btn p" onClick={async () => { await api('/api/v1/me/monitoring-policy/acknowledge', { method: 'POST' }); setAcked(true); s.reload() }}>اطّلعت وأوافق</button>
      </div>}
      {t.data && <ComputerSetup comp={comp} required={needDevice} />}
      <div className="top"><div><h1>حضوري وعملي</h1><div className="mute">{s.ctx!.user.full_name}</div></div><Link className="btn" to="/office">رؤية نفسي في المكتب</Link></div>
      <div className="card" style={{ display: 'grid', gap: 14 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="row"><StatePill state={state} /><span className="mute small">منذ {fmtTime(t.data?.since)}</span>{open && <span className="mute small">· الجلسة الحالية {dur((Date.now() - +new Date(open.clock_in)) / 1000)}</span>}</div>
          <div className="mute small">اليوم: {dur(t.data?.worked_seconds || 0)}</div>
        </div>
        <div className="row">
          {!present && <button className="btn p" disabled={busy || (t.data?.allow_web_clock_in === false && !deviceOk) || (needDevice && !deviceOk)} onClick={() => go('clock-in')}>تسجيل الحضور</button>}
          {state === 'CLOCKED_IN' && !(needDevice && !deviceOk) && <button className="btn p" disabled={busy} onClick={() => go('active')}>بدء العمل</button>}
          {['WORKING', 'IDLE', 'CLOCKED_IN'].includes(state) && <><button className="btn" disabled={busy} onClick={() => go('break-start', { kind: 'short' })}>استراحة قصيرة</button><button className="btn" disabled={busy} onClick={() => go('break-start', { kind: 'lunch' })}>استراحة غداء</button><button className="btn" disabled={busy} onClick={() => go('meeting-start')}>دخول اجتماع</button></>}
          {state === 'ON_BREAK' && <button className="btn p" disabled={busy} onClick={() => go('break-end')}>إنهاء الاستراحة</button>}
          {state === 'IN_MEETING' && <button className="btn p" disabled={busy} onClick={() => go('meeting-end')}>إنهاء الاجتماع</button>}
          {state === 'IDLE' && !(needDevice && !deviceOk) && <button className="btn p" disabled={busy} onClick={() => go('active')}>عدت للعمل</button>}
          {present && <button className="btn d" disabled={busy} onClick={() => go('clock-out')}>تسجيل الانصراف</button>}
        </div>
        {t.data?.allow_web_clock_in === false && !present && <div className="mute small">شركتك تتطلب تطبيق الحضور على الجهاز لتسجيل الدخول — <Link to="/app/devices">تحميله</Link>.</div>}
        {present && deviceOk && <div className="mute small">● جلسة الحضور عبر هذا المتصفح نشطة: نبضة كل 30 ثانية. إغلاق التبويب يجعل حالتك "بعيد" بعد 90 ثانية.</div>}
        {e && <div className="err">{e}</div>}
        <div><h3>خط اليوم</h3>{t.data && <Timeline segs={t.data.timeline} dayStart={t.data.day_start} />}</div>
        {t.data?.breaks?.length > 0 && <div><h3>استراحات اليوم</h3><table><tbody>{t.data.breaks.map((b: any, i: number) => <tr key={i}><td>{b.kind === 'lunch' ? 'غداء' : 'قصيرة'}</td><td className="num">{fmtTime(b.started_at)} – {b.ended_at ? fmtTime(b.ended_at) : 'جارية'}</td><td className="num">{dur(b.seconds)}</td></tr>)}</tbody></table></div>}
      </div>
      <div className="grid2">
        <div className="card"><h2>جلسات العمل</h2><table><thead><tr><th>اليوم</th><th>من – إلى</th><th>المدة</th><th>المصدر والشبكة</th></tr></thead><tbody>
          {hist.data?.items.slice(0, 20).map((x: any) => <tr key={x.id}><td>{fmtDate(x.clock_in)}</td><td className="num">{fmtTime(x.clock_in)} – {x.clock_out ? fmtTime(x.clock_out) : 'جارية'}</td><td className="num">{dur(x.seconds)}</td><td className="small">{({ WEB: 'المتصفح', AGENT: 'تطبيق الجهاز', SIM: 'محاكاة' } as any)[x.source] || x.source}{x.late ? ' · متأخر' : ''}
            {netText(x) && <div className="mute small">{netText(x)}</div>}{x.flags?.length > 0 && <div className="small" style={{ color: 'var(--amber)' }}>⚠ {flagText(x.flags)}</div>}</td></tr>)}</tbody></table>
          <div className="mute small" style={{ marginTop: 6 }}>تُعرف الدولة ومزوّد الإنترنت من عنوان IP فقط، دون تحديد موقعك. <a href="https://db-ip.com" target="_blank" rel="noreferrer">IP Geolocation by DB-IP</a></div></div>
        <div className="card"><h2>بياناتي المسجّلة (شفافية)</h2>
          <div className="mute small">السياسة: {act.data?.policy?.name} (إصدار {act.data?.policy?.version}). هذه كل أحداث النشاط المخزّنة عنك.</div>
          <div style={{ maxHeight: 360, overflow: 'auto', marginTop: 8 }}><table><tbody>{act.data?.events.slice(0, 80).map((x: any, i: number) => <tr key={i}><td className="num small ltr">{new Date(x.server_ts).toLocaleString('en-GB')}</td><td className="small ltr"><code>{x.type.replace('employee.', '')}</code></td><td><StatePill state={x.state || 'OFFLINE'} /></td><td className="small ltr">{x.meta?.app || ''}</td></tr>)}</tbody></table></div></div>
      </div>
    </div>
  )
}
