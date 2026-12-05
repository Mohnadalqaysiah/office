// Avatar assembler: base body (replaceable GLB) + skinned garments + accessories from an appearance document
// (schema vc.avatar/1, validated by the backend). Changing clothes swaps only the affected meshes; the
// character and its skeleton are not reloaded. Garment geometry is cached per base model.
import * as BABYLON from 'babylonjs'
import 'babylonjs-loaders'
import { buildRig, restPose, applyPose, blendPose, POSES, type Rig } from './rig'
import * as G from './garments'

const V3 = BABYLON.Vector3, C3 = BABYLON.Color3

export type Appearance = {
  schema: 'vc.avatar/1', gender: 'MALE' | 'FEMALE', skin: string, height: 'short' | 'regular' | 'tall', display_name?: string,
  hair?: { style: 'short' | 'long' | 'none', color: string }, beard?: { on: boolean, color?: string }, expression?: 'neutral' | 'smile',
  outfit: { item: string, tints?: Record<string, string> }[]
}

// Base models (placeholders). Swap the file to a final GLB that uses Mixamo-named bones; nothing else changes.
export const BASES = {
  MALE: { file: 'male.glb', height: 1.78, kind: 'rpm' },
  FEMALE: { file: 'mannequin.glb', height: 1.66, kind: 'mannequin' },
} as const

// ------------------------------------------------------------------ textures (shared, cached)
const texCache = new Map<string, BABYLON.Texture>()
function canvasTex(scene: BABYLON.Scene, key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, wrap = true) {
  const k = key + scene.uid
  if (texCache.has(k)) return texCache.get(k)!
  const t = new BABYLON.DynamicTexture(key, { width: w, height: h }, scene, true)
  draw(t.getContext() as unknown as CanvasRenderingContext2D, w, h); t.update(true)
  if (wrap) t.wrapU = t.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE
  t.anisotropicFilteringLevel = 4
  texCache.set(k, t); return t
}
let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const weave = (s: BABYLON.Scene) => canvasTex(s, 'weave', 256, 256, (g, w, h) => {
  g.fillStyle = '#f2f2f2'; g.fillRect(0, 0, w, h)
  for (let i = 0; i < 9000; i++) { const l = 215 + rnd() * 40; g.fillStyle = `rgba(${l},${l},${l},.55)`; g.fillRect(rnd() * w, rnd() * h, 2, 1) }
  for (let y = 0; y < h; y += 3) { g.fillStyle = 'rgba(0,0,0,.035)'; g.fillRect(0, y, w, 1) }
  // soft vertical folds
  for (let x = 0; x < w; x += 1) { const v = Math.sin(x / w * Math.PI * 10) * 0.05 + Math.sin(x / w * Math.PI * 23) * 0.03; g.fillStyle = `rgba(0,0,0,${Math.max(0, v)})`; g.fillRect(x, 0, 1, h) }
})
const shemaghTex = (s: BABYLON.Scene) => canvasTex(s, 'shemagh', 512, 512, (g, w, h) => {
  g.fillStyle = '#f7f4ef'; g.fillRect(0, 0, w, h)
  const c = '#b3121b', cell = 16
  for (let y = 0; y < h * 0.78; y += cell) for (let x = 0; x < w; x += cell) {
    if (((x / cell) + (y / cell)) % 2 === 0) { g.fillStyle = c; g.beginPath(); g.moveTo(x + 2, y + 2); g.lineTo(x + cell - 2, y + cell / 2); g.lineTo(x + 2, y + cell - 2); g.fill() }
  }
  for (let i = 0; i < 5; i++) { g.fillStyle = i % 2 ? '#f7f4ef' : c; g.fillRect(0, h * 0.8 + i * 14, w, i % 2 ? 6 : 10) }
  for (let x = 0; x < w; x += 10) { g.fillStyle = c; g.fillRect(x, h * 0.94, 4, h * 0.06) }
}, false)
const trimTex = (s: BABYLON.Scene, cloth: string, trim: string, kind: 'bisht' | 'abaya') => canvasTex(s, `trim-${kind}-${cloth}-${trim}`, 256, 256, (g, w, h) => {
  g.fillStyle = cloth; g.fillRect(0, 0, w, h)
  for (let i = 0; i < 5000; i++) { g.fillStyle = `rgba(255,255,255,${rnd() * 0.05})`; g.fillRect(rnd() * w, rnd() * h, 2, 1) }
  const band = kind === 'bisht' ? 14 : 10
  g.fillStyle = trim
  g.fillRect(0, 0, band, h); g.fillRect(w - band, 0, band, h)          // front opening edges (u = 0 / 1)
  if (kind === 'abaya') { g.fillRect(0, 0, w, 10); for (let x = 0; x < w; x += 12) { g.beginPath(); g.arc(x + 6, 14, 3.5, 0, 7); g.fill() } }
  if (kind === 'bisht') { g.fillStyle = 'rgba(255,240,180,.6)'; for (let y = 0; y < h; y += 8) { g.fillRect(3, y, band - 6, 2); g.fillRect(w - band + 3, y, band - 6, 2) } }
}, false)

function clothMat(scene: BABYLON.Scene, name: string, color: string, tex?: BABYLON.Texture, opts: { spec?: number, shine?: number } = {}) {
  const m = new BABYLON.StandardMaterial(name, scene)
  m.diffuseColor = C3.FromHexString(color)
  m.diffuseTexture = tex || weave(scene)
  m.specularColor = new C3(opts.spec ?? 0.05, opts.spec ?? 0.05, opts.spec ?? 0.05); m.specularPower = opts.shine ?? 24
  m.backFaceCulling = false; m.twoSidedLighting = true
  return m
}

// ------------------------------------------------------------------ base model cache
type BaseData = { container: BABYLON.AssetContainer, env?: G.Envelope, vdCache: Map<string, BABYLON.VertexData> }
const bases = new Map<string, Promise<BaseData>>()
export function loadBase(scene: BABYLON.Scene, gender: 'MALE' | 'FEMALE', baseUrl = '/models/'): Promise<BaseData> {
  const k = gender + scene.uid
  if (!bases.has(k)) bases.set(k, BABYLON.SceneLoader.LoadAssetContainerAsync(baseUrl, BASES[gender].file, scene).then(c => ({ container: c, vdCache: new Map() })))
  return bases.get(k)!
}

let counter = 0
export class AvatarInstance {
  holder: BABYLON.TransformNode
  yaw: BABYLON.TransformNode
  rig!: Rig
  scale = 1
  body: BABYLON.AbstractMesh[] = []
  parts: Record<string, BABYLON.AbstractMesh> = {}
  garments: BABYLON.Mesh[] = []
  skeleton!: BABYLON.Skeleton
  refMesh!: BABYLON.Mesh
  ctx!: G.GarmentCtx
  doc!: Appearance
  // animation state
  seed = Math.random() * 10; phase = 0; hipH = 0.95
  poseName = 'stand'; prevPose = 'stand'; blend = 1
  shadow?: BABYLON.ShadowGenerator
  extraLabel = ''

  constructor(public scene: BABYLON.Scene, public base: BaseData, public gender: 'MALE' | 'FEMALE') {
    const id = ++counter
    this.holder = new BABYLON.TransformNode('avatar' + id, scene)
    this.yaw = new BABYLON.TransformNode('yaw' + id, scene); this.yaw.parent = this.holder
    const inst = base.container.instantiateModelsToScene(n => `a${id}:${n}`, true, { doNotInstantiate: true })
    inst.animationGroups.forEach(g => { g.stop(); g.dispose() })
    const root = inst.rootNodes[0] as BABYLON.TransformNode
    this.rig = buildRig(root)
    root.parent = this.yaw
    const F = this.rig.F
    this.yaw.rotation.y = Math.atan2(F.x, F.z)
    { const f = F.applyRotationQuaternion(BABYLON.Quaternion.FromEulerAngles(0, this.yaw.rotation.y, 0)); if (f.z < 0.9) this.yaw.rotation.y = -this.yaw.rotation.y }
    this.body = root.getChildMeshes(false)
    for (const m of this.body) { m.isPickable = false; m.alwaysSelectAsActiveMesh = true; const mn = (m.material?.name || '') + '|' + m.name; this.parts[mn] = m }
    this.skeleton = (this.body.find(m => m.skeleton) as BABYLON.Mesh).skeleton!
    this.refMesh = (this.body.find(m => /Wolf3D_Body|Beta_Surface/.test(m.name) && m.skeleton) || this.body.find(m => m.skeleton)) as BABYLON.Mesh
    // rest-space bookkeeping (root is identity right now). The rendered rest position of a vertex is
    // meshWorld * restSkin * v; restSkin is measured (models differ: e.g. cm-skinned vs m-skinned rigs).
    const restMap = (m: BABYLON.Mesh) => {
      m.computeWorldMatrix(true); m.skeleton!.prepare(true)
      const raw = m.getVerticesData(BABYLON.VertexBuffer.PositionKind)!, sk = m.getPositionData(true, false)!
      const n = raw.length / 3, i = 0, j = Math.floor(n / 2)
      const ri = V3.FromArray(raw, i * 3), rj = V3.FromArray(raw, j * 3), si = V3.FromArray(sk as any, i * 3), sj = V3.FromArray(sk as any, j * 3)
      const k = V3.Distance(si, sj) / Math.max(1e-6, V3.Distance(ri, rj))
      const t = si.subtract(ri.scale(k))
      return BABYLON.Matrix.Scaling(k, k, k).multiply(BABYLON.Matrix.Translation(t.x, t.y, t.z)).multiply(m.getWorldMatrix())
    }
    const rootToMesh = restMap(this.refMesh).clone().invert()
    if (!base.env) {
      const pts: BABYLON.Vector3[] = []
      for (const m of this.body) {
        if (!(m instanceof BABYLON.Mesh) || !m.skeleton || /Eye|Teeth|Headwear|Joints/.test(m.name + (m.material?.name || ''))) continue
        const A = restMap(m), p = m.getVerticesData(BABYLON.VertexBuffer.PositionKind)
        if (!p) continue
        for (let i = 0; i < p.length; i += 3 * 2) pts.push(V3.TransformCoordinates(new V3(p[i], p[i + 1], p[i + 2]), A))
      }
      base.env = new G.Envelope(this.rig, pts)
    }
    const bonesByNode = new Map<BABYLON.Node, number>()
    this.skeleton.bones.forEach((b, i) => { const n = b.getTransformNode(); if (n) bonesByNode.set(n, b.getIndex?.() ?? i) })
    const boneIdx = (name: string) => { const n = this.rig.byName[name]; return n && bonesByNode.has(n) ? bonesByNode.get(n)! : (bonesByNode.get(this.rig.byName.Spine2) ?? 0) }
    this.ctx = { scene, rig: this.rig, skeleton: this.skeleton, refMesh: this.refMesh, rootToMesh, boneIdx, env: base.env }
    for (const m of this.body) if (/Headwear/.test(m.name + (m.material?.name || ''))) m.setEnabled(false)
  }

  private part(re: RegExp) { return this.body.filter(m => re.test(m.name + '|' + (m.material?.name || ''))) }

  private garment(key: string, build: () => BABYLON.Mesh | BABYLON.Mesh[], mats: BABYLON.Material[]) {
    // geometry cached per base model: only skeleton binding + material are per instance
    const cache = this.base.vdCache
    const made: BABYLON.Mesh[] = []
    if (!cache.has(key + '#0')) {
      const ms = ([] as BABYLON.Mesh[]).concat(build())
      ms.forEach((m, i) => { cache.set(key + '#' + i, BABYLON.VertexData.ExtractFromMesh(m)); m.dispose() })
    }
    for (let i = 0; cache.has(key + '#' + i); i++) {
      const m = new BABYLON.Mesh(`${key}-${i}`, this.scene)
      cache.get(key + '#' + i)!.applyToMesh(m)
      m.parent = this.refMesh.parent
      m.position.copyFrom(this.refMesh.position)
      if (this.refMesh.rotationQuaternion) m.rotationQuaternion = this.refMesh.rotationQuaternion.clone(); else m.rotation.copyFrom(this.refMesh.rotation)
      m.scaling.copyFrom(this.refMesh.scaling)
      m.skeleton = this.skeleton; m.numBoneInfluencers = 4
      m.material = mats[i] || mats[0]; m.isPickable = false; m.alwaysSelectAsActiveMesh = true
      this.shadow?.addShadowCaster(m)
      made.push(m)
    }
    this.garments.push(...made)
    return made
  }

  apply(doc: Appearance, opts: { company?: string } = {}) {
    this.doc = doc
    restPose(this.rig)
    this.garments.forEach(m => { m.material?.dispose(false, false); m.dispose() }); this.garments = []
    const s = this.scene, items = new Map(doc.outfit.map(o => [o.item, o.tints || {}]))
    const has = (k: string) => items.has(k)
    const tint = (k: string, slot: string, def: string) => items.get(k)?.[slot] || def
    const full = ['thobe_saudi', 'kandura', 'abaya_classic', 'abaya_open', 'modest_coat'].find(has)
    const P = this.rig.pos
    // ---- body tint
    const skin = C3.FromHexString(doc.skin || '#d4a07a')
    if (this.gender === 'MALE') {
      const base = new C3(0.95, 0.80, 0.70)
      const k = new C3(Math.min(1.25, skin.r / base.r), Math.min(1.25, skin.g / base.g), Math.min(1.25, skin.b / base.b))
      for (const m of this.part(/Wolf3D_Skin|Wolf3D_Body/)) (m.material as any).albedoColor = k
      const beard = this.part(/Wolf3D_Beard/)
      beard.forEach(m => m.setEnabled(!!doc.beard?.on))
      if (doc.beard?.color) beard.forEach(m => ((m.material as any).albedoColor = C3.FromHexString(doc.beard!.color!).scale(2.2)))
      const smile = this.part(/Wolf3D_Head/)[0] as BABYLON.Mesh | undefined
      const mt = smile?.morphTargetManager
      if (mt) for (let i = 0; i < mt.numTargets; i++) { const t = mt.getTarget(i); if (t.name === 'mouthSmile') t.influence = doc.expression === 'smile' ? 0.6 : 0 }
      const native = has('suit_male') || has('smart_casual_male')
      const outfitKey = has('suit_male') ? 'suit_male' : 'smart_casual_male'
      for (const m of this.part(/Outfit_Top/)) { m.setEnabled(native); if (native) (m.material as any).albedoColor = C3.FromHexString(tint(outfitKey, 'top', '#2c2f33')).scale(1.7) }
      for (const m of this.part(/Outfit_Bottom/)) { m.setEnabled(native); if (native) (m.material as any).albedoColor = C3.FromHexString(tint(outfitKey, 'bottom', '#2c2f33')).scale(1.7) }
    } else {
      for (const m of this.body) { const mat = m.material as any; if (!mat) continue; if (/Joints/.test(m.name + mat.name)) mat.albedoColor = skin.scale(0.85); else mat.albedoColor = skin; if (mat.metallic !== undefined) { mat.metallic = 0; mat.roughness = 0.7 } }
    }
    // ---- full-body garments
    const ctx = this.ctx
    const footY = Math.min(P.LeftFoot.y, P.RightFoot.y)
    if (full) {
      const cloth = tint(full, 'cloth', full.startsWith('abaya') ? '#141414' : '#f6f5f1')
      if (full === 'thobe_saudi' || full === 'kandura')
        this.garment(full, () => G.robe(ctx, full, clothMat(s, 'tmp', '#fff'), { bottom: footY - 0.02, margin: 0.03, flare: 0.5, collar: full === 'thobe_saudi' ? 0.035 : 0, sleeveEnd: 0.96 }), [clothMat(s, full, cloth)])
      else if (full === 'abaya_classic')
        this.garment(full, () => G.robe(ctx, full, clothMat(s, 'tmp', '#fff'), { bottom: footY - 0.06, margin: 0.035, flare: 0.9, sleeveEnd: 0.97, sleeveFlare: 0.03 }), [clothMat(s, full, cloth, undefined, { spec: 0.12 })])
      else if (full === 'abaya_open')
        this.garment(full, () => G.robe(ctx, full, clothMat(s, 'tmp', '#fff'), { bottom: footY - 0.06, margin: 0.035, flare: 1.0, open: 0.06, sleeveEnd: 0.97, sleeveFlare: 0.06 }),
          [(() => { const m = clothMat(s, full, '#ffffff', trimTex(s, cloth, tint(full, 'trim', '#bfbfbf'), 'abaya'), { spec: 0.12 }); return m })()])
      else if (full === 'modest_coat') {
        this.garment(full, () => G.robe(ctx, full, clothMat(s, 'tmp', '#fff'), { bottom: P.LeftLeg.y - 0.18, margin: 0.03, flare: 0.25, collar: 0.03, sleeveEnd: 0.97 }), [clothMat(s, full, cloth, undefined, { spec: 0.1 })])
        this.garment('pants', () => G.pants(ctx, 'pants', clothMat(s, 'tmp', '#fff')), [clothMat(s, 'pants', '#22262c')])
      }
      if (full === 'kandura') this.garment('tassel', () => G.tassel(ctx, 'tassel', clothMat(s, 'tmp', '#fff')), [clothMat(s, 'tassel', cloth)])
    } else if (this.gender === 'FEMALE') {
      const t = items.get('casual_female') || {}
      this.garment('top', () => G.top(ctx, 'top', clothMat(s, 'tmp', '#fff')), [clothMat(s, 'top', t.top || '#c9d6e2')])
      this.garment('pants', () => G.pants(ctx, 'pants', clothMat(s, 'tmp', '#fff')), [clothMat(s, 'pants', t.bottom || '#2b3a55')])
    }
    if (has('bisht')) {
      this.garment('bisht', () => G.robe(ctx, 'bisht', clothMat(s, 'tmp', '#fff'), { bottom: P.LeftLeg.y - 0.22, margin: 0.075, flare: 0.8, open: 0.32, sleeveEnd: 0.62, sleeveFlare: 0.07, sleeveMargin: 0.06 }),
        [clothMat(s, 'bisht', '#ffffff', trimTex(s, tint('bisht', 'cloth', '#141414'), '#c9a227', 'bisht'), { spec: 0.15 })])
    }
    // ---- head
    const headCover = ['ghutra', 'shemagh', 'hijab'].find(has)
    if (headCover === 'ghutra') this.garment('ghutra', () => G.headcloth(ctx, 'ghutra', clothMat(s, 'tmp', '#fff')), [clothMat(s, 'ghutra', tint('ghutra', 'cloth', '#f7f7f4'))])
    if (headCover === 'shemagh') this.garment('shemagh', () => G.headcloth(ctx, 'shemagh', clothMat(s, 'tmp', '#fff')), [clothMat(s, 'shemagh', '#ffffff', shemaghTex(s))])
    if (headCover === 'hijab') this.garment('hijab', () => G.hijab(ctx, 'hijab', clothMat(s, 'tmp', '#fff')), [clothMat(s, 'hijab', tint('hijab', 'cloth', '#2b3a55'), undefined, { spec: 0.1 })])
    if (has('agal') && (headCover === 'ghutra' || headCover === 'shemagh')) this.garment('agal', () => G.agal(ctx, 'agal', clothMat(s, 'tmp', '#000')), [clothMat(s, 'agal', tint('agal', 'cord', '#111111'), undefined, { spec: 0.25 })])
    const hairStyle = doc.hair?.style || 'none'
    if (!headCover && hairStyle !== 'none') this.garment('hair-' + hairStyle, () => G.hair(ctx, 'hair', clothMat(s, 'tmp', '#000'), hairStyle), [clothMat(s, 'hair', doc.hair?.color || '#1b1310', undefined, { spec: 0.2, shine: 40 })])
    // ---- accessories
    if (has('glasses')) this.garment('glasses', () => G.glasses(ctx, 'glasses', clothMat(s, 'tmp', '#000')), [clothMat(s, 'glasses', tint('glasses', 'frame', '#111111'), undefined, { spec: 0.6 })])
    if (has('watch')) { const face = new BABYLON.StandardMaterial('wface', s); face.diffuseColor = new C3(0.95, 0.95, 0.9); face.emissiveColor = new C3(0.2, 0.2, 0.2); this.garment('watch', () => G.watch(ctx, 'watch', clothMat(s, 'tmp', '#000'), face), [clothMat(s, 'watch', tint('watch', 'band', '#2a2a2a'), undefined, { spec: 0.5 }), face]) }
    if (has('badge')) {
      const label = (doc.display_name || '').slice(0, 22)
      const t = new BABYLON.DynamicTexture('badge', { width: 256, height: 128 }, s, true)
      const g = t.getContext() as unknown as CanvasRenderingContext2D
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 128); g.fillStyle = '#1f3b57'; g.fillRect(0, 0, 256, 34)
      g.fillStyle = '#fff'; g.font = '600 22px sans-serif'; g.textAlign = 'center'; g.fillText((opts.company || 'Virtual Co.').slice(0, 20), 128, 25)
      g.fillStyle = '#111'; g.font = '600 30px sans-serif'; g.fillText(label, 128, 85); t.update(true)
      const m = new BABYLON.StandardMaterial('badge', s); m.diffuseTexture = t; m.emissiveColor = new C3(0.25, 0.25, 0.25); m.backFaceCulling = false
      const off = full === 'bisht' ? 0.08 : full ? 0.035 : 0.02
      // badge depends on display name -> not cached
      const mesh = G.badge(ctx, 'badge', m, has('bisht') ? 0.08 : off)
      this.shadow?.addShadowCaster(mesh); this.garments.push(mesh)
    }
    // ---- height
    const hk = doc.height === 'tall' ? 1.05 : doc.height === 'short' ? 0.95 : 1
    this.scale = BASES[this.gender].height / this.rig.height * hk
    this.holder.scaling.setAll(this.scale)
    this.hipH = this.rig.hipRest.y * this.scale
  }

  setShadow(sg?: BABYLON.ShadowGenerator) {
    this.shadow = sg
    if (!sg) return
    for (const m of this.body) if (m.isEnabled()) sg.addShadowCaster(m)
    for (const m of this.garments) sg.addShadowCaster(m)
  }

  allMeshes(): BABYLON.AbstractMesh[] { return [...this.body, ...this.garments] }

  setVisibility(v: number) { for (const m of this.allMeshes()) m.visibility = v }

  switchPose(name: string) { if (this.poseName === name) return; this.prevPose = this.poseName; this.poseName = name; this.blend = 0 }

  animate(dt: number, t: number) {
    this.blend = Math.min(1, this.blend + dt / 0.55)
    const w = this.blend * this.blend * (3 - 2 * this.blend)
    const pose = blendPose(POSES[this.prevPose](this, t), POSES[this.poseName](this, t), w)
    applyPose(this.rig, pose, this.scale)
  }

  dispose() {
    this.garments.forEach(m => m.dispose())
    this.holder.dispose(false, true)
  }
}

export async function createAvatar(scene: BABYLON.Scene, doc: Appearance, opts: { company?: string, shadow?: BABYLON.ShadowGenerator } = {}) {
  const base = await loadBase(scene, doc.gender)
  const a = new AvatarInstance(scene, base, doc.gender)
  a.shadow = opts.shadow
  a.apply(doc, opts)
  a.setShadow(opts.shadow)
  return a
}
