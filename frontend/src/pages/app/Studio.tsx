import { useEffect, useRef, useState } from 'react'
import * as BABYLON from 'babylonjs'
import { api, errText } from '../../api'
import { createAvatar, type AvatarInstance, type Appearance } from '../../engine/avatar'
import { useSession } from '../../session'

type Cat = { items: Record<string, any>, presets: Record<string, any>, palettes: { skin: string[], hair: string[] }, categories: Record<string, string[]>, policy: any }
const SLOT_AR: Record<string, string> = { full_body: 'الثوب / العباية', head_cover: 'غطاء الرأس', head_band: 'العقال', outer_layer: 'فوقي (بشت)', outfit: 'طقم', eyewear: 'نظارة', wrist: 'ساعة', badge: 'بطاقة' }
const TINT_AR: Record<string, string> = { cloth: 'لون القماش', trim: 'لون التطريز', cord: 'لون العقال', top: 'القطعة العلوية', bottom: 'السفلية', frame: 'الإطار', band: 'السوار' }
const POSES: [string, string][] = [['studio', 'وقوف'], ['walk', 'مشي'], ['sitType', 'جلوس وكتابة'], ['sitTalk', 'اجتماع'], ['coffee', 'استراحة']]

function applyRules(doc: Appearance, cat: Cat, item: string, on: boolean): Appearance {
  const it = cat.items[item]
  let out = doc.outfit.filter(o => o.item !== item)
  if (on) {
    out = out.filter(o => cat.items[o.item]?.slot !== it.slot)
    if (it.slot === 'full_body') out = out.filter(o => cat.items[o.item]?.slot !== 'outfit')
    if (it.slot === 'outfit') out = out.filter(o => !['full_body', 'outer_layer'].includes(cat.items[o.item]?.slot))
    out.push({ item, tints: Object.fromEntries(Object.entries(it.tints || {}).map(([k, v]: any) => [k, v[0]])) })
    if (item === 'agal' && !out.some(o => cat.items[o.item]?.slot === 'head_cover')) out.push({ item: 'ghutra', tints: { cloth: '#f7f7f4' } })
    if (item === 'bisht' && !out.some(o => ['thobe_saudi', 'kandura'].includes(o.item))) { out = out.filter(o => !['full_body', 'outfit'].includes(cat.items[o.item]?.slot)); out.push({ item: 'thobe_saudi', tints: { cloth: '#f6f5f1' } }) }
  } else {
    if (it.slot === 'head_cover') out = out.filter(o => o.item !== 'agal')
    if (['thobe_saudi', 'kandura'].includes(item)) out = out.filter(o => o.item !== 'bisht')
  }
  if (!out.some(o => ['full_body', 'outfit'].includes(cat.items[o.item]?.slot))) out.push(doc.gender === 'MALE' ? { item: 'suit_male', tints: { top: '#1f2633', bottom: '#1f2633' } } : { item: 'casual_female', tints: {} })
  return { ...doc, outfit: out }
}

export default function Studio() {
  const s = useSession()
  const canvas = useRef<HTMLCanvasElement>(null)
  const eng = useRef<{ engine: BABYLON.Engine, scene: BABYLON.Scene, cam: BABYLON.ArcRotateCamera, av: AvatarInstance | null, pose: string } | null>(null)
  const [cat, setCat] = useState<Cat | null>(null), [doc, setDoc] = useState<Appearance | null>(null), [rev, setRev] = useState(0)
  const [hist, setHist] = useState<Appearance[]>([]), [fut, setFut] = useState<Appearance[]>([]), [saved, setSaved] = useState<string>('')
  const [tab, setTab] = useState('presets'), [msg, setMsg] = useState<[string, string] | null>(null), [busy, setBusy] = useState(false), [pose, setPose] = useState('studio')
  const building = useRef(Promise.resolve())

  useEffect(() => {
    const engine = new BABYLON.Engine(canvas.current!, true, { stencil: true }, true)
    const scene = new BABYLON.Scene(engine); scene.useRightHandedSystem = true; scene.clearColor = new BABYLON.Color4(0, 0, 0, 0)
    const cam = new BABYLON.ArcRotateCamera('c', Math.PI / 2, 1.45, 3.4, new BABYLON.Vector3(0, 0.95, 0), scene)
    cam.attachControl(canvas.current!, true); cam.lowerRadiusLimit = 0.8; cam.upperRadiusLimit = 6; cam.wheelDeltaPercentage = 0.02; cam.pinchDeltaPercentage = 0.004; cam.panningSensibility = 0; cam.lowerBetaLimit = 0.4; cam.upperBetaLimit = 1.75; cam.minZ = 0.05
    const h = new BABYLON.HemisphericLight('h', new BABYLON.Vector3(0.2, 1, 0.6), scene); h.intensity = 0.75; h.groundColor = new BABYLON.Color3(0.35, 0.33, 0.32)
    const d = new BABYLON.DirectionalLight('d', new BABYLON.Vector3(-0.4, -1, -0.7), scene); d.position = new BABYLON.Vector3(3, 6, 5); d.intensity = 0.9
    const rim = new BABYLON.DirectionalLight('r', new BABYLON.Vector3(0.5, -0.3, 1), scene); rim.intensity = 0.35
    const sg = new BABYLON.ShadowGenerator(1024, d); sg.useBlurExponentialShadowMap = true; sg.blurKernel = 16
    const g = BABYLON.MeshBuilder.CreateDisc('g', { radius: 1.3, tessellation: 64 }, scene); g.rotation.x = Math.PI / 2; const gm = new BABYLON.StandardMaterial('gm', scene); gm.diffuseColor = new BABYLON.Color3(0.18, 0.21, 0.25); gm.specularColor = BABYLON.Color3.Black(); g.material = gm; g.receiveShadows = true
    eng.current = { engine, scene, cam, av: null, pose: 'studio' }
    let t = 0
    scene.onBeforeRenderObservable.add(() => { const e = eng.current!; const dt = engine.getDeltaTime() / 1000; t += dt; if (e.av) { if (e.pose === 'walk') e.av.phase += dt * 5.5; e.av.animate(dt, t) } })
    engine.runRenderLoop(() => scene.render())
    const rs = () => engine.resize(); addEventListener('resize', rs)
    ;(scene as any).__sg = sg
    Promise.all([api('/api/v1/avatar-catalog'), api('/api/v1/me/avatar')]).then(([c, a]) => { setCat(c); setDoc(a.appearance); setRev(a.rev); setSaved(JSON.stringify(a.appearance)) }).catch(e => setMsg(['err', errText(e)]))
    return () => { removeEventListener('resize', rs); engine.dispose() }
  }, [])

  // rebuild/update the 3D character whenever the document changes (instant preview, no page reload)
  useEffect(() => {
    if (!doc || !eng.current) return
    building.current = building.current.then(async () => {
      const e = eng.current!; if (!e) return
      if (!e.av || e.av.gender !== doc.gender) {
        const old = e.av; const n = await createAvatar(e.scene, doc, { company: s.ctx!.organization.name, shadow: (e.scene as any).__sg })
        n.switchPose(e.pose); n.blend = 1; e.av = n; old?.dispose()
      } else e.av.apply(doc, { company: s.ctx!.organization.name })
    }).catch(err => setMsg(['err', String(err)]))
  }, [doc])

  const change = (d: Appearance) => { if (!doc) return; setHist(h => [...h.slice(-49), doc]); setFut([]); setDoc(d) }
  const undo = () => { if (!hist.length || !doc) return; setFut(f => [doc, ...f]); setDoc(hist[hist.length - 1]); setHist(h => h.slice(0, -1)) }
  const redo = () => { if (!fut.length || !doc) return; setHist(h => [...h, doc]); setDoc(fut[0]); setFut(f => f.slice(1)) }
  const setPoseName = (p: string) => { setPose(p); const e = eng.current!; e.pose = p; e.av?.switchPose(p) }
  const camTo = (alpha: number, beta: number, r: number, y: number) => { const c = eng.current!.cam; c.alpha = alpha; c.beta = beta; c.radius = r; c.target.y = y }
  const save = async () => {
    if (!doc) return; setBusy(true); setMsg(null)
    try { const r = await api('/api/v1/me/avatar', { method: 'PUT', body: { appearance: doc, base_rev: rev } }); setRev(r.rev); setSaved(JSON.stringify(r.appearance)); setMsg(['ok', 'تم حفظ الشخصية — ستظهر بهذا الشكل في المكتب لكل زملائك.']) }
    catch (e) { setMsg(['err', errText(e)]) } finally { setBusy(false) }
  }
  const random = () => {
    if (!cat || !doc) return
    const pick = (a: any[]) => a[Math.floor(Math.random() * a.length)]
    const presets = Object.values(cat.presets).filter((p: any) => p.doc.gender === doc.gender)
    const p: any = pick(presets)
    let d: Appearance = { ...p.doc, schema: 'vc.avatar/1', display_name: doc.display_name, skin: pick(cat.palettes.skin.slice(0, 7)), hair: { ...(p.doc.hair || {}), color: pick(cat.palettes.hair.slice(0, 6)) } }
    d.outfit = d.outfit.map(o => ({ ...o, tints: Object.fromEntries(Object.entries(cat.items[o.item]?.tints || {}).map(([k, v]: any) => [k, pick(v)])) }))
    change(d)
  }
  if (!s.can('self.avatar')) return <div className="err">ليست لديك صلاحية تعديل الشخصية.</div>
  const disabled = cat && !cat.policy.customization_enabled
  const itemsFor = (cats: string[]) => cat ? Object.entries(cat.items).filter(([, it]: any) => cats.includes(it.cat) && (it.gender === 'UNISEX' || it.gender === doc?.gender)) : []
  const has = (k: string) => !!doc?.outfit.some(o => o.item === k)
  const tintRow = (item: string) => { const it = cat!.items[item], o = doc!.outfit.find(x => x.item === item); if (!it || !o) return null
    return Object.entries(it.tints || {}).map(([slot, pal]: any) => <div key={slot} style={{ display: 'grid', gap: 6 }}><span className="small mute">{TINT_AR[slot] || slot}</span><div className="row" style={{ gap: 6 }}>
      {pal.map((c: string) => <button key={c} aria-label={c} title={c} onClick={() => change({ ...doc!, outfit: doc!.outfit.map(x => x.item === item ? { ...x, tints: { ...x.tints, [slot]: c } } : x) })} style={{ width: 30, height: 30, borderRadius: 8, border: o.tints?.[slot] === c ? '3px solid var(--teal)' : '1px solid var(--line)', background: c }} />)}
      {cat!.policy.allow_custom_colors && <input type="color" value={o.tints?.[slot] || pal[0]} onChange={ev => change({ ...doc!, outfit: doc!.outfit.map(x => x.item === item ? { ...x, tints: { ...x.tints, [slot]: ev.target.value } } : x) })} style={{ width: 40, minHeight: 30, padding: 2 }} />}
    </div></div>) }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="top"><div><h1>استوديو الشخصية</h1><div className="mute">كل تغيير يُطبَّق فوراً على المجسم ثلاثي الأبعاد. الأصول الحالية مؤقتة وقابلة للاستبدال بالموديلات النهائية.</div></div>
        <div className="row"><button className="btn s" onClick={undo} disabled={!hist.length}>↶ تراجع</button><button className="btn s" onClick={redo} disabled={!fut.length}>↷ إعادة</button>
          <button className="btn s" onClick={random} disabled={!!disabled}>🎲 عشوائي</button><button className="btn s" onClick={() => saved && change(JSON.parse(saved))}>استرجاع المحفوظ</button>
          <button className="btn p" onClick={save} disabled={busy || !!disabled || JSON.stringify(doc) === saved}>{busy ? 'جارٍ الحفظ…' : 'حفظ الشخصية'}</button></div></div>
      {msg && <div className={msg[0]}>{msg[1]}</div>}
      {disabled && <div className="err">تخصيص الشخصيات معطّل من سياسة شركتك.</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.2fr) minmax(0,1fr)', gap: 14 }} className="studio-grid">
        <div className="card" style={{ padding: 0, position: 'relative', minHeight: 480, overflow: 'hidden', background: 'radial-gradient(circle at 50% 30%,#2a3440,#12171c)' }}>
          <canvas ref={canvas} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', touchAction: 'none', outline: 'none' }} />
          <div className="strip" style={{ position: 'absolute', top: 10, insetInline: 10 }}>{POSES.map(([k, l]) => <button key={k} className={'chip' + (pose === k ? ' on' : '')} onClick={() => setPoseName(k)}>{l}</button>)}</div>
          <div className="strip" style={{ position: 'absolute', bottom: 10, insetInline: 10 }}>
            <button className="chip" onClick={() => camTo(Math.PI / 2, 1.45, 3.4, 0.95)}>أمامي</button><button className="chip" onClick={() => camTo(0, 1.45, 3.4, 0.95)}>جانبي</button>
            <button className="chip" onClick={() => camTo(-Math.PI / 2, 1.45, 3.4, 0.95)}>خلفي</button><button className="chip" onClick={() => camTo(Math.PI / 2, 1.5, 1.0, 1.58)}>الوجه</button></div>
        </div>
        {cat && doc && <div className="card" style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
          <div className="row">{[['presets', 'قوالب'], ['body', 'الجسم والوجه'], ['hair', 'الشعر'], ['arab', 'عربي تقليدي'], ['pro', 'رسمي وعصري'], ['acc', 'إكسسوارات']].map(([k, l]) => <button key={k} className={'chip' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{l}</button>)}</div>
          <label className="f"><span>الاسم على الشخصية</span><input value={doc.display_name || ''} maxLength={60} onChange={ev => setDoc({ ...doc, display_name: ev.target.value })} /></label>
          {tab === 'presets' && <div className="grid2">{Object.entries(cat.presets).map(([k, p]: any) => <button key={k} className="btn" style={{ justifyContent: 'flex-start' }} onClick={() => change({ ...p.doc, schema: 'vc.avatar/1', display_name: doc.display_name })}>{p.doc.gender === 'MALE' ? '👤' : '👤'} {p.name_ar}</button>)}</div>}
          {tab === 'body' && <>
            <div className="row"><span className="small mute">الجنس</span>{(['MALE', 'FEMALE'] as const).map(g => <button key={g} className={'chip' + (doc.gender === g ? ' on' : '')} onClick={() => change(g === 'MALE' ? { ...cat.presets.male_business.doc, schema: 'vc.avatar/1', display_name: doc.display_name, skin: doc.skin } : { ...cat.presets.female_business_modest.doc, schema: 'vc.avatar/1', display_name: doc.display_name, skin: doc.skin })}>{g === 'MALE' ? 'رجل' : 'امرأة'}</button>)}</div>
            <div style={{ display: 'grid', gap: 6 }}><span className="small mute">لون البشرة</span><div className="row" style={{ gap: 6 }}>{cat.palettes.skin.map(c => <button key={c} aria-label={c} onClick={() => change({ ...doc, skin: c })} style={{ width: 32, height: 32, borderRadius: '50%', background: c, border: doc.skin === c ? '3px solid var(--teal)' : '1px solid var(--line)' }} />)}</div></div>
            <div className="row"><span className="small mute">الطول</span>{([['short', 'قصير'], ['regular', 'متوسط'], ['tall', 'طويل']] as const).map(([k, l]) => <button key={k} className={'chip' + (doc.height === k ? ' on' : '')} onClick={() => change({ ...doc, height: k })}>{l}</button>)}</div>
            {doc.gender === 'MALE' && <>
              <div className="row"><span className="small mute">التعبير</span>{([['neutral', 'محايد'], ['smile', 'ابتسامة']] as const).map(([k, l]) => <button key={k} className={'chip' + ((doc.expression || 'neutral') === k ? ' on' : '')} onClick={() => change({ ...doc, expression: k })}>{l}</button>)}</div>
              <div className="row"><span className="small mute">اللحية</span><button className={'chip' + (doc.beard?.on ? ' on' : '')} onClick={() => change({ ...doc, beard: { ...(doc.beard || {}), on: !doc.beard?.on } })}>{doc.beard?.on ? 'ظاهرة' : 'بدون'}</button>
                {doc.beard?.on && cat.palettes.hair.slice(0, 6).map(c => <button key={c} aria-label={c} onClick={() => change({ ...doc, beard: { on: true, color: c } })} style={{ width: 26, height: 26, borderRadius: '50%', background: c, border: doc.beard?.color === c ? '3px solid var(--teal)' : '1px solid var(--line)' }} />)}</div></>}
            {doc.gender === 'FEMALE' && <div className="mute small">الموديل النسائي المؤقت مانيكان محايد بلا ملامح وجه — ستُضاف الوجوه مع الموديلات النهائية.</div>}
          </>}
          {tab === 'hair' && <>
            <div className="row"><span className="small mute">التسريحة</span>{(doc.gender === 'MALE' ? [['short', 'قصير'], ['none', 'بدون']] : [['long', 'طويل'], ['short', 'قصير'], ['none', 'بدون']]).map(([k, l]) => <button key={k} className={'chip' + (doc.hair?.style === k ? ' on' : '')} onClick={() => change({ ...doc, hair: { color: doc.hair?.color || '#1b1310', style: k as any } })}>{l}</button>)}</div>
            <div className="row" style={{ gap: 6 }}>{cat.palettes.hair.map(c => <button key={c} aria-label={c} onClick={() => change({ ...doc, hair: { style: doc.hair?.style || 'short', color: c } })} style={{ width: 30, height: 30, borderRadius: '50%', background: c, border: doc.hair?.color === c ? '3px solid var(--teal)' : '1px solid var(--line)' }} />)}</div>
            {doc.outfit.some(o => ['ghutra', 'shemagh', 'hijab'].includes(o.item)) && <div className="mute small">الشعر مخفي تحت غطاء الرأس.</div>}
          </>}
          {['arab', 'pro', 'acc'].includes(tab) && <div style={{ display: 'grid', gap: 10 }}>
            {itemsFor(tab === 'arab' ? ['ARABIAN'] : tab === 'pro' ? ['BUSINESS', 'CASUAL'] : ['ACCESSORIES']).map(([k, it]: any) =>
              <div key={k} style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 10, display: 'grid', gap: 8, background: has(k) ? 'rgba(46,196,166,.08)' : undefined }}>
                <div className="row" style={{ justifyContent: 'space-between' }}><span><b>{it.name_ar}</b> <span className="mute small">· {SLOT_AR[it.slot]}</span></span>
                  <button className={'btn s' + (has(k) ? '' : ' p')} disabled={!!disabled} onClick={() => change(applyRules(doc, cat, k, !has(k)))}>{has(k) ? 'إزالة' : 'ارتداء'}</button></div>
                {has(k) && tintRow(k)}
              </div>)}
            {tab === 'arab' && <div className="mute small">العقال يتطلب غترة أو شماغاً، والبشت يُلبس فوق الثوب — يُضاف المطلوب تلقائياً.</div>}
          </div>}
        </div>}
      </div>
      <style>{`@media(max-width:900px){.studio-grid{grid-template-columns:minmax(0,1fr)!important}.studio-grid>.card:first-child{min-height:56vh!important}}`}</style>
    </div>
  )
}
