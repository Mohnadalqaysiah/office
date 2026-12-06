import { useEffect, useRef, useState } from 'react'
import * as BABYLON from 'babylonjs'
import { api, errText } from '../../api'
import { createAvatar, normalize, thumbUrl, type AvatarInstance, type Appearance } from '../../engine/avatar'
import { useSession } from '../../session'

type Model = { gender: 'MALE' | 'FEMALE', cat: string, name_ar: string, name_en: string, modest: boolean }
type Cat = { models: Record<string, Model>, categories: Record<string, string[]>, policy: any }
const POSES: [string, string][] = [['studio', 'وقوف'], ['walk', 'مشي'], ['sitType', 'جلوس وكتابة'], ['sitTalk', 'اجتماع'], ['coffee', 'استراحة']]
const HEIGHTS: [NonNullable<Appearance['height']>, string][] = [['short', 'أقصر قليلاً'], ['regular', 'متوسط'], ['tall', 'أطول قليلاً']]

export default function Studio() {
  const s = useSession()
  const canvas = useRef<HTMLCanvasElement>(null)
  const eng = useRef<{ engine: BABYLON.Engine, scene: BABYLON.Scene, cam: BABYLON.ArcRotateCamera, av: AvatarInstance | null, pose: string, sg: BABYLON.ShadowGenerator } | null>(null)
  const [cat, setCat] = useState<Cat | null>(null), [doc, setDoc] = useState<Appearance | null>(null), [rev, setRev] = useState(0), [saved, setSaved] = useState('')
  const [hist, setHist] = useState<Appearance[]>([])
  const [filter, setFilter] = useState('ALL'), [msg, setMsg] = useState<[string, string] | null>(null), [busy, setBusy] = useState(false), [loading, setLoading] = useState(false), [pose, setPose] = useState('studio')
  const building = useRef(Promise.resolve())

  useEffect(() => {
    const engine = new BABYLON.Engine(canvas.current!, true, { stencil: true }, true)
    const scene = new BABYLON.Scene(engine); scene.useRightHandedSystem = true; scene.clearColor = new BABYLON.Color4(0, 0, 0, 0)
    const cam = new BABYLON.ArcRotateCamera('c', Math.PI / 2, 1.45, 3.7, new BABYLON.Vector3(0, 0.9, 0), scene)
    cam.attachControl(canvas.current!, true); cam.lowerRadiusLimit = 0.7; cam.upperRadiusLimit = 6; cam.wheelDeltaPercentage = 0.02; cam.pinchDeltaPercentage = 0.004; cam.panningSensibility = 0; cam.lowerBetaLimit = 0.4; cam.upperBetaLimit = 1.75; cam.minZ = 0.05
    const h = new BABYLON.HemisphericLight('h', new BABYLON.Vector3(0.2, 1, 0.6), scene); h.intensity = 0.85; h.groundColor = new BABYLON.Color3(0.35, 0.33, 0.32)
    const d = new BABYLON.DirectionalLight('d', new BABYLON.Vector3(-0.4, -1, -0.7), scene); d.position = new BABYLON.Vector3(3, 6, 5); d.intensity = 1.1
    const rim = new BABYLON.DirectionalLight('r', new BABYLON.Vector3(0.5, -0.3, 1), scene); rim.intensity = 0.4
    const sg = new BABYLON.ShadowGenerator(1024, d); sg.useBlurExponentialShadowMap = true; sg.blurKernel = 16
    const g = BABYLON.MeshBuilder.CreateDisc('g', { radius: 1.3, tessellation: 64 }, scene); g.rotation.x = Math.PI / 2; const gm = new BABYLON.StandardMaterial('gm', scene); gm.diffuseColor = new BABYLON.Color3(0.18, 0.21, 0.25); gm.specularColor = BABYLON.Color3.Black(); g.material = gm; g.receiveShadows = true
    eng.current = { engine, scene, cam, av: null, pose: 'studio', sg }
    let t = 0
    scene.onBeforeRenderObservable.add(() => { const e = eng.current!; const dt = engine.getDeltaTime() / 1000; t += dt; if (e.av) { if (e.pose === 'walk') e.av.phase += dt * 5.5; e.av.animate(dt, t) } })
    engine.runRenderLoop(() => scene.render())
    const rs = () => engine.resize(); addEventListener('resize', rs)
    Promise.all([api('/api/v1/avatar-catalog'), api('/api/v1/me/avatar')]).then(([c, a]) => { const d = normalize(a.appearance); setCat(c); setDoc(d); setRev(a.rev); setSaved(JSON.stringify(d)) }).catch(e => setMsg(['err', errText(e)]))
    return () => { removeEventListener('resize', rs); engine.dispose() }
  }, [])

  // swap the 3D character when the model changes; height applies instantly
  useEffect(() => {
    if (!doc || !eng.current) return
    building.current = building.current.then(async () => {
      const e = eng.current!; if (!e) return
      if (!e.av || e.av.model !== doc.model) {
        setLoading(true)
        const old = e.av; const n = await createAvatar(e.scene, doc, { shadow: e.sg })
        n.switchPose(e.pose); n.blend = 1; e.av = n; old?.dispose(); setLoading(false)
      } else e.av.apply(doc)
    }).catch(err => { setLoading(false); setMsg(['err', String(err)]) })
  }, [doc])

  const change = (d: Appearance) => { if (!doc) return; setHist(h => [...h.slice(-49), doc]); setDoc(d) }
  const undo = () => { if (!hist.length) return; setDoc(hist[hist.length - 1]); setHist(h => h.slice(0, -1)) }
  const setPoseName = (p: string) => { setPose(p); const e = eng.current!; e.pose = p; e.av?.switchPose(p) }
  const camTo = (alpha: number, beta: number, r: number, y: number) => { const c = eng.current!.cam; c.alpha = alpha; c.beta = beta; c.radius = r; c.target.y = y }
  const save = async () => {
    if (!doc) return; setBusy(true); setMsg(null)
    try { const r = await api('/api/v1/me/avatar', { method: 'PUT', body: { appearance: doc, base_rev: rev } }); setRev(r.rev); setSaved(JSON.stringify(r.appearance)); setMsg(['ok', 'تم حفظ الشخصية. ستظهر بهذا الشكل في المكتب لكل زملائك.']) }
    catch (e) { setMsg(['err', errText(e)]) } finally { setBusy(false) }
  }
  if (!s.can('self.avatar')) return <div className="err">ليست لديك صلاحية تعديل الشخصية.</div>
  const disabled = !!cat && !cat.policy.customization_enabled
  const gender = doc?.gender || 'MALE'
  const models = cat ? Object.entries(cat.models).filter(([, m]) => m.gender === gender && (filter === 'ALL' || m.cat === filter)) : []
  const cats = cat ? Object.entries(cat.categories).filter(([k]) => Object.values(cat.models).some(m => m.cat === k && m.gender === gender)) : []
  const pickGender = (g: 'MALE' | 'FEMALE') => { if (!cat || !doc || g === doc.gender) return
    const def = g === 'MALE' ? cat.policy.default_male : cat.policy.default_female
    const key = cat.models[def] ? def : Object.keys(cat.models).find(k => cat.models[k].gender === g)!
    setFilter('ALL'); change({ ...doc, gender: g, model: key }) }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="top"><div><h1>استوديو الشخصية</h1><div className="mute">اختر الشخصية التي تمثلك في المكتب الافتراضي. تظهر فوراً على المجسم.</div></div>
        <div className="row"><button className="btn s" onClick={undo} disabled={!hist.length}>↶ تراجع</button>
          <button className="btn s" onClick={() => saved && change(JSON.parse(saved))} disabled={JSON.stringify(doc) === saved}>استرجاع المحفوظ</button>
          <button className="btn p" onClick={save} disabled={busy || disabled || JSON.stringify(doc) === saved}>{busy ? 'جارٍ الحفظ…' : 'حفظ الشخصية'}</button></div></div>
      {msg && <div className={msg[0]}>{msg[1]}</div>}
      {disabled && <div className="err">تخصيص الشخصيات معطّل من سياسة شركتك.</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.15fr)', gap: 14 }} className="studio-grid">
        <div className="card" style={{ padding: 0, position: 'relative', minHeight: 500, overflow: 'hidden', background: 'radial-gradient(circle at 50% 30%,#2a3440,#12171c)' }}>
          <canvas ref={canvas} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', touchAction: 'none', outline: 'none' }} />
          {loading && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}><span className="pill">جارٍ تحميل الشخصية…</span></div>}
          <div className="strip" style={{ position: 'absolute', top: 10, insetInline: 10 }}>{POSES.map(([k, l]) => <button key={k} className={'chip' + (pose === k ? ' on' : '')} onClick={() => setPoseName(k)}>{l}</button>)}</div>
          <div className="strip" style={{ position: 'absolute', bottom: 10, insetInline: 10 }}>
            <button className="chip" onClick={() => camTo(Math.PI / 2, 1.45, 3.7, 0.9)}>أمامي</button><button className="chip" onClick={() => camTo(0, 1.45, 3.7, 0.9)}>جانبي</button>
            <button className="chip" onClick={() => camTo(-Math.PI / 2, 1.45, 3.7, 0.9)}>خلفي</button><button className="chip" onClick={() => camTo(Math.PI / 2, 1.5, 0.9, 1.6)}>الوجه</button></div>
        </div>
        {cat && doc && <div className="card" style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
          <label className="f"><span>الاسم الظاهر فوق الشخصية</span><input value={doc.display_name || ''} maxLength={60} onChange={ev => setDoc({ ...doc, display_name: ev.target.value })} /></label>
          <div className="row"><span className="small mute">الشخصية</span>{([['MALE', 'رجل'], ['FEMALE', 'امرأة']] as const).map(([g, l]) => <button key={g} className={'chip' + (gender === g ? ' on' : '')} disabled={disabled} onClick={() => pickGender(g)}>{l}</button>)}</div>
          <div className="row"><button className={'chip' + (filter === 'ALL' ? ' on' : '')} onClick={() => setFilter('ALL')}>الكل</button>
            {cats.map(([k, [ar]]) => <button key={k} className={'chip' + (filter === k ? ' on' : '')} onClick={() => setFilter(k)}>{ar}</button>)}</div>
          <div className="avatar-gallery">{models.map(([k, m]) =>
            <button key={k} disabled={disabled} onClick={() => change({ ...doc, model: k })} className={'avatar-card' + (doc.model === k ? ' on' : '')} aria-pressed={doc.model === k}>
              <img src={thumbUrl(k)} alt={m.name_ar} loading="lazy" /><span>{m.name_ar}</span></button>)}</div>
          <div className="row"><span className="small mute">الطول</span>{HEIGHTS.map(([k, l]) => <button key={k} className={'chip' + ((doc.height || 'regular') === k ? ' on' : '')} disabled={disabled} onClick={() => change({ ...doc, height: k })}>{l}</button>)}</div>
        </div>}
      </div>
      <style>{`.avatar-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:8px}
.avatar-card{display:grid;gap:4px;padding:4px;border-radius:12px;border:1px solid var(--line);background:var(--panel);color:inherit;cursor:pointer;text-align:center;font:inherit}
.avatar-card img{width:100%;aspect-ratio:240/330;object-fit:cover;border-radius:9px;display:block}
.avatar-card span{font-size:12px;line-height:1.3;padding:0 2px 4px}
.avatar-card.on{border:2px solid var(--red);background:rgba(255,59,59,.07)}
.avatar-card:disabled{opacity:.5;cursor:not-allowed}
@media(max-width:900px){.studio-grid{grid-template-columns:minmax(0,1fr)!important}.studio-grid>.card:first-child{min-height:52vh!important}}`}</style>
    </div>
  )
}
