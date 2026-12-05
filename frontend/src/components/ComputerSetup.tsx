import { useEffect, useState } from 'react'
import { errText } from '../api'
import { forgetDevice, registerThisComputer, thisComputerStatus } from '../device'
import { askIdlePermission, idleApi, idlePermission } from '../webagent'

// "Install as an app" (Chrome / Edge): the prompt event is captured once in main.tsx
export const installPrompt = { ev: null as any, listeners: new Set<() => void>() }
export function captureInstallPrompt() {
  addEventListener('beforeinstallprompt', (e: any) => { e.preventDefault(); installPrompt.ev = e; installPrompt.listeners.forEach(f => f()) })
  addEventListener('appinstalled', () => { installPrompt.ev = null; installPrompt.listeners.forEach(f => f()) })
}

export function useComputer() {
  const [st, setSt] = useState<{ status: string, device?: any } | null>(null)
  const reload = () => thisComputerStatus().then(setSt).catch(() => setSt({ status: 'none' }))
  useEffect(() => { reload() }, [])
  return { st, reload }
}

/** One card that walks an employee through: approve this computer -> wait for manager -> system activity -> install. */
export default function ComputerSetup({ comp, required }: { comp: ReturnType<typeof useComputer>, required: boolean }) {
  const { st, reload } = comp
  const [busy, setBusy] = useState(false), [e, setE] = useState(''), [idle, setIdle] = useState('…'), [, force] = useState(0)
  useEffect(() => { idlePermission().then(setIdle) }, [st?.status])
  useEffect(() => { const f = () => force(x => x + 1); installPrompt.listeners.add(f); return () => { installPrompt.listeners.delete(f) } }, [])
  useEffect(() => { if (st?.status !== 'PENDING') return; const t = setInterval(reload, 15000); return () => clearInterval(t) }, [st?.status])
  const run = async (fn: () => Promise<any>) => { setBusy(true); setE(''); try { await fn(); await reload() } catch (x) { setE(errText(x)) } finally { setBusy(false) } }
  if (!st) return null
  const s = st.status
  const box = (color: string, children: any) => <div className="card" style={{ display: 'grid', gap: 10, borderColor: color }}>{children}{e && <div className="err">{e}</div>}</div>
  if (s === 'mobile') return required ? box('var(--amber)', <><b>📱 أنت تستخدم الموبايل</b>
    <div className="mute">تقدر تشوف المكتب وحضورك من هون، لكن تسجيل الحضور يتم من كمبيوتر العمل المعتمد فقط.</div></>) : null
  if (s === 'unsupported') return box('var(--amber)', <><b>متصفحك لا يدعم اعتماد الجهاز</b>
    <div className="mute">استخدم آخر إصدار من Google Chrome أو Microsoft Edge على الكمبيوتر، أو حمّل تطبيق الحضور من صفحة "أجهزتي وتطبيق الحضور".</div></>)
  if (s === 'none' || s === 'REVOKED') return box('var(--teal)', <>
    <b>{s === 'REVOKED' ? 'تم إلغاء اعتماد هذا الكمبيوتر' : 'خطوة واحدة: اعتماد هذا الكمبيوتر للحضور'}</b>
    <div className="mute">{required ? 'شركتك تسمح بتسجيل الحضور من أجهزة معتمدة فقط. ' : ''}اضغط الزر مرة واحدة على كمبيوتر العمل. بعد موافقة مديرك تقدر تسجل حضورك من هذا الكمبيوتر.</div>
    <button className="btn p" style={{ justifySelf: 'start' }} disabled={busy} onClick={() => run(async () => { if (s === 'REVOKED') await forgetDevice(); await registerThisComputer() })}>{busy ? 'جارٍ الاعتماد…' : 'اعتماد هذا الكمبيوتر'}</button></>)
  if (s === 'PENDING') return box('var(--amber)', <><b>⏳ هذا الكمبيوتر بانتظار موافقة مديرك</b>
    <div className="mute">أُرسل الطلب. بمجرد الموافقة يصبح زر تسجيل الحضور متاحاً تلقائياً.</div>
    <button className="btn s" style={{ justifySelf: 'start' }} onClick={reload}>تحقق الآن</button></>)
  // ACTIVE
  return <div className="card" style={{ display: 'grid', gap: 8 }}>
    <div className="row" style={{ justifyContent: 'space-between' }}><b>✓ هذا الكمبيوتر معتمد للحضور</b><span className="mute small">{st.device?.name}</span></div>
    {idleApi() && idle !== 'granted' && <div className="row" style={{ gap: 8 }}>
      <span className="mute small" style={{ flex: 1, minWidth: 220 }}>اسمح بكشف النشاط على مستوى الجهاز: يُعرف فقط إذا كنت تستخدم الكمبيوتر أم لا، أو إذا كانت الشاشة مقفلة. لا يُسجَّل أي محتوى.</span>
      <button className="btn s" onClick={async () => setIdle(await askIdlePermission())}>{idle === 'denied' ? 'الإذن مرفوض من إعدادات المتصفح' : 'السماح'}</button></div>}
    {idle === 'granted' && <span className="mute small">● كشف النشاط على مستوى الجهاز مفعّل.</span>}
    {installPrompt.ev && <div className="row" style={{ gap: 8 }}><span className="mute small" style={{ flex: 1, minWidth: 220 }}>ثبّت المنصة كتطبيق على سطح المكتب وافتحها عند بدء الدوام.</span>
      <button className="btn s" onClick={async () => { await installPrompt.ev.prompt(); installPrompt.ev = null; force(x => x + 1) }}>تثبيت كتطبيق</button></div>}
    {e && <div className="err">{e}</div>}
  </div>
}
