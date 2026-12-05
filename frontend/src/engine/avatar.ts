// Realistic avatars: each appearance points at one rigged character model (Microsoft Rocketbox, MIT
// licence, converted to GLB at 1/100 scale, metres). Models are loaded once per scene and instantiated
// per employee with their own skeleton; the procedural pose layer (rig.ts) drives all of them.
import * as BABYLON from 'babylonjs'
import 'babylonjs-loaders'
import { buildRig, restPose, applyPose, blendPose, POSES, type Rig } from './rig'

export type Appearance = {
  schema: 'vc.avatar/2', gender: 'MALE' | 'FEMALE', model: string, height?: 'short' | 'regular' | 'tall', display_name?: string
}

export const DEFAULT_MODEL = { MALE: 'm_suit_navy', FEMALE: 'f_suit_black' } as const
const modelUrl = (key: string) => `/models/avatars/${key}.glb`
export const thumbUrl = (key: string) => `/models/avatars/thumbs/${key}.jpg`

// Older documents (procedural garments, schema vc.avatar/1) are mapped to the closest realistic model.
export function normalize(doc: any): Appearance {
  if (doc && doc.schema === 'vc.avatar/2' && doc.model) return doc
  const g: 'MALE' | 'FEMALE' = doc?.gender === 'FEMALE' ? 'FEMALE' : 'MALE'
  const items = new Set<string>((doc?.outfit || []).map((o: any) => o.item))
  let model: string = DEFAULT_MODEL[g]
  if (g === 'MALE') {
    if (items.has('shemagh')) model = 'm_shemagh'
    else if (items.has('ghutra') || items.has('thobe_saudi') || items.has('kandura')) model = 'm_ghutra'
    else if (items.has('smart_casual_male')) model = 'm_casual_blue'
  } else {
    if (items.has('abaya_classic') || items.has('abaya_open')) model = 'f_abaya'
    else if (items.has('hijab')) model = 'f_hijab_dress'
    else if (items.has('casual_female')) model = 'f_casual_jacket'
  }
  return { schema: 'vc.avatar/2', gender: g, model, height: doc?.height || 'regular', display_name: doc?.display_name }
}

// ------------------------------------------------------------------ model cache (one download per model per scene)
const cache = new Map<string, Promise<BABYLON.AssetContainer>>()
function loadModel(scene: BABYLON.Scene, key: string): Promise<BABYLON.AssetContainer> {
  const k = key + '#' + scene.uid
  if (!cache.has(k)) {
    const p = BABYLON.SceneLoader.LoadAssetContainerAsync('', modelUrl(key), scene).then(c => {
      for (const m of c.materials) {
        const pbr = m as BABYLON.PBRMaterial
        if (pbr.getClassName?.() === 'PBRMaterial') { pbr.metallic = 0; pbr.roughness = Math.max(0.6, pbr.roughness ?? 0.8); pbr.environmentIntensity = 0.6; pbr.directIntensity = 1.2; pbr.ambientColor = new BABYLON.Color3(0.9, 0.88, 0.86) }
      }
      return c
    })
    p.catch(() => cache.delete(k))
    cache.set(k, p)
  }
  return cache.get(k)!
}
export function preload(scene: BABYLON.Scene, keys: string[]) { return Promise.all([...new Set(keys)].map(k => loadModel(scene, k).catch(() => null))) }

let counter = 0
export class AvatarInstance {
  holder: BABYLON.TransformNode
  yaw: BABYLON.TransformNode
  rig: Rig
  scale = 1
  body: BABYLON.AbstractMesh[] = []
  doc!: Appearance
  model: string
  gender: 'MALE' | 'FEMALE'
  // animation state (read by the office engine)
  seed = Math.random() * 10; phase = 0; hipH = 0.95
  poseName = 'stand'; prevPose = 'stand'; blend = 1
  shadow?: BABYLON.ShadowGenerator
  private skeletons: BABYLON.Skeleton[] = []

  constructor(public scene: BABYLON.Scene, container: BABYLON.AssetContainer, doc: Appearance) {
    const id = ++counter
    this.model = doc.model; this.gender = doc.gender
    this.holder = new BABYLON.TransformNode('avatar' + id, scene)
    this.yaw = new BABYLON.TransformNode('yaw' + id, scene); this.yaw.parent = this.holder
    const inst = container.instantiateModelsToScene(n => `a${id}:${n}`, false, { doNotInstantiate: true })
    inst.animationGroups.forEach(g => { g.stop(); g.dispose() })
    this.skeletons = inst.skeletons
    const root = inst.rootNodes[0] as BABYLON.TransformNode
    this.rig = buildRig(root)
    root.parent = this.yaw
    // face +Z in the holder's frame, whatever the model's own orientation
    const F = this.rig.F
    this.yaw.rotation.y = Math.atan2(F.x, F.z)
    { const f = F.applyRotationQuaternion(BABYLON.Quaternion.FromEulerAngles(0, this.yaw.rotation.y, 0)); if (f.z < 0.9) this.yaw.rotation.y = -this.yaw.rotation.y }
    this.body = root.getChildMeshes(false)
    for (const m of this.body) { m.isPickable = false; m.alwaysSelectAsActiveMesh = true }
  }

  apply(doc: Appearance) {
    this.doc = doc
    restPose(this.rig)
    // models are real-world size (metres); the height option scales them a little
    this.scale = doc.height === 'tall' ? 1.04 : doc.height === 'short' ? 0.96 : 1
    this.holder.scaling.setAll(this.scale)
    this.hipH = this.rig.hipRest.y * this.scale
  }

  setShadow(sg?: BABYLON.ShadowGenerator) {
    this.shadow = sg
    if (sg) for (const m of this.body) sg.addShadowCaster(m)
  }

  allMeshes(): BABYLON.AbstractMesh[] { return this.body }

  setVisibility(v: number) { for (const m of this.body) m.visibility = v }

  switchPose(name: string) { if (this.poseName === name) return; this.prevPose = this.poseName; this.poseName = name; this.blend = 0 }

  animate(dt: number, t: number) {
    this.blend = Math.min(1, this.blend + dt / 0.55)
    const w = this.blend * this.blend * (3 - 2 * this.blend)
    const pose = blendPose(POSES[this.prevPose](this, t), POSES[this.poseName](this, t), w)
    applyPose(this.rig, pose, this.scale)
  }

  dispose() {
    if (this.shadow) for (const m of this.body) this.shadow.removeShadowCaster(m)
    this.holder.dispose(false, false)
    this.skeletons.forEach(k => k.dispose())
  }
}

export async function createAvatar(scene: BABYLON.Scene, raw: Appearance | any, opts: { shadow?: BABYLON.ShadowGenerator } = {}) {
  const doc = normalize(raw)
  let c: BABYLON.AssetContainer
  try { c = await loadModel(scene, doc.model) } catch { doc.model = DEFAULT_MODEL[doc.gender]; c = await loadModel(scene, doc.model) }
  const a = new AvatarInstance(scene, c, doc)
  a.apply(doc)
  a.setShadow(opts.shadow)
  return a
}
