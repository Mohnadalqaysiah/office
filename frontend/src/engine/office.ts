// Office engine: builds a company's office from its layout document (vc.office-layout/1) and animates
// avatars from semantic presence states. Ported from the original simulator; geometry is data-driven.
import * as BABYLON from 'babylonjs'
import { createAvatar, normalize, preload, type AvatarInstance, type Appearance } from './avatar'

const V3 = BABYLON.Vector3, C3 = BABYLON.Color3
type Layout = any
export type Emp = { id: string, name: string, job_title?: string, department?: { id: string, name: string, color: string } | null,
  desk_ref?: string | null, avatar?: Appearance | null, presence: { state: string, since?: string, app?: string | null }, is_me?: boolean, detail?: boolean, full_name?: string, role?: string }

import { STATE_COLORS } from './states'
export { STATE_COLORS, STATE_AR } from './states'
const PRESENT = new Set(['CLOCKED_IN', 'WORKING', 'IDLE', 'ON_BREAK', 'IN_MEETING', 'AWAY'])

let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const loc = (ox: number, oz: number, h: number, lx: number, lz: number) => { const c = Math.cos(h), s = Math.sin(h); return [ox + lx * c + lz * s, oz - lx * s + lz * c] }
const angDiff = (a: number, b: number) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d }

interface Desk { ref: string, x: number, z: number, h: number, seat: { x: number, z: number, h: number }, tex: BABYLON.DynamicTexture, state?: string, empId?: string, deptId?: string }
interface Spot { x: number, z: number, h: number, pose: string, kind?: string }
interface Av { e: Emp, a: AvatarInstance | null, pos: BABYLON.Vector3, heading: number, path: number[][] | null, pi: number,
  mode: 'hidden' | 'walking' | 'arriving' | 'atSpot', spot: Spot | null, standFirst: number, arr: number, pick: BABYLON.Mesh, ring: BABYLON.Mesh, tag: HTMLDivElement, loading?: boolean }

export class OfficeView {
  engine: BABYLON.Engine; scene: BABYLON.Scene
  orbit!: BABYLON.ArcRotateCamera; fp!: BABYLON.UniversalCamera
  shadow!: BABYLON.ShadowGenerator
  mode: 'orbit' | 'fp' = 'orbit'
  envRoot!: BABYLON.TransformNode
  statics: BABYLON.Mesh[] = []; obstacles: any[] = []
  mats: Record<string, BABYLON.StandardMaterial> = {}
  desks = new Map<string, Desk>()
  avs = new Map<string, Av>()
  layout: Layout
  grid!: Uint8Array; NG = { x0: -22, z0: -22, cs: 0.25, nx: 0, nz: 0 }
  taken = new Map<string, string>()
  doorL!: BABYLON.Mesh; doorR!: BABYLON.Mesh
  ceiling!: BABYLON.Mesh; ceilLights: BABYLON.Mesh[] = []
  selected: string | null = null
  deptFilter: string | null = null
  camAnim: any = null
  keys: Record<string, boolean> = {}
  joy = { x: 0, y: 0 }
  tagsEl: HTMLElement
  editMode = false; editSel: any = null
  onSelect: (id: string | null) => void = () => {}
  onDesk: (ref: string) => void = () => {}
  onEditSelect: (item: any) => void = () => {}
  company = ''
  W = 22; D = 14; HGT = 3.2
  private t0 = performance.now(); private disposed = false
  private look: any = null
  private listeners: [any, string, any][] = []

  constructor(public canvas: HTMLCanvasElement, tagsEl: HTMLElement, public isTouch = false) {
    this.tagsEl = tagsEl
    this.engine = new BABYLON.Engine(canvas, true, { stencil: true, preserveDrawingBuffer: false }, false)
    this.engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, isTouch ? 1.5 : 1.75))
    const scene = this.scene = new BABYLON.Scene(this.engine)
    scene.useRightHandedSystem = true
    scene.clearColor = new BABYLON.Color4(0.72, 0.8, 0.88, 1)
    scene.ambientColor = new C3(0.25, 0.25, 0.27)
    scene.collisionsEnabled = true
    scene.skipPointerMovePicking = true
    const hemi = new BABYLON.HemisphericLight('hemi', new V3(0.2, 1, 0.1), scene)
    hemi.intensity = 0.62; hemi.groundColor = new C3(0.33, 0.31, 0.29); hemi.specular = new C3(0.05, 0.05, 0.05)
    const sun = new BABYLON.DirectionalLight('sun', new V3(0.32, -0.78, -0.53), scene)
    sun.position = new V3(-12, 30, 34); sun.intensity = 1.5; sun.diffuse = new C3(1, 0.95, 0.86); sun.shadowMinZ = 1; sun.shadowMaxZ = 90
    this.shadow = new BABYLON.ShadowGenerator(isTouch ? 1024 : 2048, sun)
    this.shadow.usePercentageCloserFiltering = true; this.shadow.filteringQuality = BABYLON.ShadowGenerator.QUALITY_MEDIUM
    this.shadow.bias = 0.0015; this.shadow.normalBias = 0.02; this.shadow.darkness = 0.35
    this.makeMaterials()
    this.makeCameras()
    this.bindInput()
    scene.onPointerObservable.add(pi => {
      if (pi.type !== BABYLON.PointerEventTypes.POINTERTAP) return
      const hit = scene.pick(scene.pointerX, scene.pointerY, m => !!m.metadata && (m.metadata.emp || m.metadata.desk || m.metadata.item))
      if (this.editMode) { this.selectEditItem(hit?.hit ? hit.pickedMesh?.metadata?.item : null); return }
      if (!hit?.hit) return
      const md = hit.pickedMesh!.metadata
      if (md.emp) this.select(md.emp)
      else if (md.desk) { const d = this.desks.get(md.desk); if (d?.empId) this.select(d.empId); this.onDesk(md.desk) }
    })
    let last = performance.now()
    this.engine.runRenderLoop(() => {
      const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now
      const t = (now - this.t0) / 1000
      this.tick(dt, t)
      scene.render()
      this.updateTags()
    })
    const onResize = () => this.engine.resize()
    window.addEventListener('resize', onResize); this.listeners.push([window, 'resize', onResize])
  }

  // ---------------------------------------------------------------- materials
  private dtex(name: string, w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, uS = 1, vS = 1) {
    const t = new BABYLON.DynamicTexture(name, { width: w, height: h }, this.scene, true)
    draw(t.getContext() as any, w, h); t.update(true)
    t.wrapU = t.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE; t.uScale = uS; t.vScale = vS; t.anisotropicFilteringLevel = 8
    return t
  }
  private mat(name: string, color: string, o: any = {}) {
    const m = new BABYLON.StandardMaterial(name, this.scene)
    m.diffuseColor = C3.FromHexString(color)
    m.specularColor = new C3(o.spec ?? 0.08, o.spec ?? 0.08, o.spec ?? 0.08); m.specularPower = o.pow ?? 32
    if (o.emissive) m.emissiveColor = C3.FromHexString(o.emissive)
    if (o.alpha != null) m.alpha = o.alpha
    if (o.tex) m.diffuseTexture = o.tex
    m.ambientColor = new C3(1, 1, 1)
    this.mats[name] = m; return m
  }
  private makeMaterials() {
    const wood = this.dtex('wood', 1024, 1024, (g, w, h) => {
      const rows = 10, rh = h / rows; g.fillStyle = '#b48a62'; g.fillRect(0, 0, w, h)
      for (let r = 0; r < rows; r++) { const y = r * rh; let x = -rnd() * 300
        while (x < w) { const len = 260 + rnd() * 260, l = 165 + rnd() * 32
          for (const xo of [x, x - w, x + w]) { g.fillStyle = `rgb(${l | 0},${l * .76 | 0},${l * .56 | 0})`; g.fillRect(xo, y, len, rh)
            for (let i = 0; i < 18; i++) { g.strokeStyle = `rgba(95,58,32,${.04 + rnd() * .07})`; g.lineWidth = 1 + rnd() * 2; g.beginPath(); const yy = y + rnd() * rh; g.moveTo(xo, yy); g.bezierCurveTo(xo + len * .3, yy + rnd() * 6 - 3, xo + len * .7, yy + rnd() * 6 - 3, xo + len, yy + rnd() * 4 - 2); g.stroke() }
            g.fillStyle = 'rgba(60,40,25,.45)'; g.fillRect(xo, y, 2, rh) }
          x += len }
        g.fillStyle = 'rgba(60,40,25,.45)'; g.fillRect(0, y, w, 2) }
    }, 5, 5)
    const carpet = this.dtex('carpet', 512, 512, (g, w, h) => { g.fillStyle = '#4a525c'; g.fillRect(0, 0, w, h); for (let i = 0; i < 26000; i++) { const l = 60 + rnd() * 50; g.fillStyle = `rgba(${l},${l + 6},${l + 14},.5)`; g.fillRect(rnd() * w, rnd() * h, 2, 2) } g.strokeStyle = 'rgba(20,24,30,.35)'; g.lineWidth = 2; for (let i = 0; i <= 2; i++) { g.strokeRect(0, 0, w / 2 * i, h); g.strokeRect(0, 0, w, h / 2 * i) } }, 10, 10)
    const terr = this.dtex('terr', 512, 512, (g, w, h) => { g.fillStyle = '#d9d6d0'; g.fillRect(0, 0, w, h); for (let i = 0; i < 1600; i++) { const l = 140 + rnd() * 100; g.fillStyle = `rgba(${l},${l - 8},${l - 15},.7)`; g.beginPath(); g.arc(rnd() * w, rnd() * h, 1 + rnd() * 3.5, 0, 7); g.fill() } g.strokeStyle = 'rgba(120,115,108,.4)'; g.lineWidth = 2; g.strokeRect(0, 0, w, h) }, 8, 8)
    const slat = this.dtex('slat', 512, 256, (g, w, h) => { g.fillStyle = '#3b2a1f'; g.fillRect(0, 0, w, h); for (let x = 0; x < w; x += 32) { const l = 150 + rnd() * 30; g.fillStyle = `rgb(${l},${l * .72 | 0},${l * .5 | 0})`; g.fillRect(x + 4, 0, 22, h) } }, 4, 1)
    const fab = this.dtex('fab', 256, 256, (g, w, h) => { g.fillStyle = '#777'; g.fillRect(0, 0, w, h); for (let i = 0; i < 9000; i++) { const l = 100 + rnd() * 80; g.fillStyle = `rgba(${l},${l},${l},.5)`; g.fillRect(rnd() * w, rnd() * h, 1.5, 1.5) } }, 3, 3)
    this.mat('wall', '#eceae6', { spec: 0.03 }); this.mat('wood', '#ffffff', { tex: wood, spec: 0.18, pow: 64 }); this.mat('carpet', '#ffffff', { tex: carpet, spec: 0 })
    this.mat('terrazzo', '#ffffff', { tex: terr, spec: 0.25, pow: 80 }); this.mat('slats', '#ffffff', { tex: slat, spec: 0.1 })
    this.mat('deskTop', '#f2f1ee', { spec: 0.2, pow: 60 }); this.mat('oak', '#c79a6b', { spec: 0.15 }); this.mat('metal', '#24272b', { spec: 0.4, pow: 90 })
    this.mat('chrome', '#c9cdd2', { spec: 0.9, pow: 120 }); this.mat('chairFab', '#1d2023', { spec: 0.05 }); this.mat('felt', '#6f8a80', { spec: 0 })
    this.mat('bezel', '#111316', { spec: 0.5, pow: 100 }); this.mat('keyb', '#d8dadc', { spec: 0.3 }); this.mat('pot', '#efece6', { spec: 0.2 }); this.mat('potDark', '#3a3d40', { spec: 0.2 })
    this.mat('soil', '#3a2a1d'); this.mat('sofa', '#ffffff', { tex: fab }).diffuseColor = C3.FromHexString('#8a9aa6'); this.mat('sofa2', '#ffffff', { tex: fab }).diffuseColor = C3.FromHexString('#c9a27a')
    this.mat('mullion', '#1c1f22', { spec: 0.4 }); const gl = this.mat('glass', '#bcd6e0', { alpha: 0.16, spec: 1, pow: 200 }); gl.backFaceCulling = false
    this.mat('frost', '#ffffff', { alpha: 0.45, spec: 0.2 }); this.mat('ceiling', '#f4f3f1', { spec: 0 }).backFaceCulling = false
    this.mat('lightPanel', '#ffffff', { emissive: '#fff8ea' }).backFaceCulling = false; this.mat('lampShade', '#202326', { spec: 0.6 }); this.mat('lampGlow', '#ffffff', { emissive: '#ffe9c2' })
    this.mat('white', '#f7f7f5', { spec: 0.3 }); this.mat('counter', '#e9e6e1', { spec: 0.35, pow: 80 }); this.mat('fridge', '#c4c8cc', { spec: 0.7, pow: 100 })
    this.mat('ground', '#8b9095', { spec: 0 }); this.mat('pave', '#b5b1aa', { spec: 0.05 }); this.mat('mug', '#e8b64c', { spec: 0.4 })
    for (const [k, c] of [['book1', '#7d3b32'], ['book2', '#2f4b6b'], ['book3', '#c3a35a'], ['book4', '#3d5a45']]) this.mat(k, c)
    const leafTex = new BABYLON.DynamicTexture('leafT', { width: 256, height: 256 }, this.scene, true)
    { const g = leafTex.getContext() as any; g.clearRect(0, 0, 256, 256)
      for (let i = 0; i < 9; i++) { const a = -1.2 + i * 0.3, l = 90 + rnd() * 60; g.save(); g.translate(128, 250); g.rotate(a); g.fillStyle = `rgb(${40 + rnd() * 30 | 0},${l | 0},${50 + rnd() * 20 | 0})`; g.beginPath(); g.ellipse(0, -120, 22, 115, 0, 0, 7); g.fill(); g.restore() }
      leafTex.hasAlpha = true; leafTex.update(true) }
    const leaf = this.mat('leaf', '#ffffff', { tex: leafTex, spec: 0.1 }); leaf.useAlphaFromDiffuseTexture = true; leaf.backFaceCulling = false; leaf.transparencyMode = 1; leaf.alphaCutOff = 0.4
    const sel = this.mat('selRing', '#ffffff', { emissive: '#2ec4a6' }); sel.disableLighting = true
  }

  // ---------------------------------------------------------------- geometry helpers
  private box(w: number, h: number, d: number, x: number, y: number, z: number, m: string, o: any = {}) {
    const b = BABYLON.MeshBuilder.CreateBox('b', { width: w, height: h, depth: d }, this.scene)
    b.position.set(x, y, z); if (o.ry) b.rotation.y = o.ry; if (o.rx) b.rotation.x = o.rx
    b.material = this.mats[m]; b.parent = o.parent || this.envRoot
    if (!o.dynamic) this.statics.push(b)
    if (o.cast) this.shadow.addShadowCaster(b)
    return b
  }
  private cyl(dt: number, db: number, h: number, x: number, y: number, z: number, m: string, o: any = {}) {
    const c = BABYLON.MeshBuilder.CreateCylinder('c', { diameterTop: dt, diameterBottom: db, height: h, tessellation: o.tess || 20 }, this.scene)
    c.position.set(x, y, z); c.material = this.mats[m]; c.parent = o.parent || this.envRoot
    if (!o.dynamic) this.statics.push(c); if (o.cast) this.shadow.addShadowCaster(c); return c
  }
  private obstacle(x0: number, z0: number, x1: number, z1: number, h = 1.2, meta?: any) { this.obstacles.push({ x0: Math.min(x0, x1), z0: Math.min(z0, z1), x1: Math.max(x0, x1), z1: Math.max(z0, z1), h, meta }) }
  private node(name: string, x: number, z: number, h: number, item?: any) { const n = new BABYLON.TransformNode(name, this.scene); n.position.set(x, 0, z); n.rotation.y = h; n.parent = this.envRoot; if (item) n.metadata = { item }; return n }

  // ---------------------------------------------------------------- environment from layout
  buildEnvironment(layout: Layout) {
    if (this.envRoot) { this.envRoot.dispose(false, false); this.desks.clear() }
    this.statics = []; this.obstacles = []; this.ceilLights = []
    this.layout = layout
    this.envRoot = new BABYLON.TransformNode('env', this.scene)
    const W = this.W = layout.shell?.w ?? 22, D = this.D = layout.shell?.d ?? 14, H = this.HGT = layout.shell?.h ?? 3.2
    this.shadow.getShadowMap()!.renderList = this.shadow.getShadowMap()!.renderList!.filter(m => !m.isDisposed() && !(m.parent && (m.parent as any) === this.envRoot))
    for (const f of layout.floors || []) { const [x0, z0, x1, z1] = f.rect; const g = BABYLON.MeshBuilder.CreateGround('f', { width: x1 - x0, height: z1 - z0 }, this.scene); g.position.set((x0 + x1) / 2, f.m === 'wood' ? 0 : f.m === 'terrazzo' ? 0.005 : 0.004, (z0 + z1) / 2); g.material = this.mats[f.m] || this.mats.wood; g.receiveShadows = true; g.parent = this.envRoot; this.statics.push(g) }
    const out = BABYLON.MeshBuilder.CreateGround('out', { width: 400, height: 400 }, this.scene); out.position.y = -0.05; out.material = this.mats.ground; out.receiveShadows = true; out.parent = this.envRoot; out.isPickable = false
    const pave = BABYLON.MeshBuilder.CreateGround('pave', { width: 24, height: 10 }, this.scene); pave.position.set(0, -0.02, -D - 5); pave.material = this.mats.pave; pave.parent = this.envRoot; this.statics.push(pave)
    this.sky()
    const wall = (x0: number, z0: number, x1: number, z1: number, m = 'wall', h = H, t = 0.18) => { const len = Math.hypot(x1 - x0, z1 - z0); const w = this.box(len, h, t, (x0 + x1) / 2, h / 2, (z0 + z1) / 2, m, { ry: -Math.atan2(z1 - z0, x1 - x0), cast: true }); w.receiveShadows = true; this.obstacle(Math.min(x0, x1) - t / 2, Math.min(z0, z1) - t / 2, Math.max(x0, x1) + t / 2, Math.max(z0, z1) + t / 2, h) }
    const doorW = (layout.shell?.door?.width ?? 2.8) / 2 + 0.1
    wall(-W, -D, -doorW, -D); wall(doorW, -D, W, -D); this.box(doorW * 2, H - 2.5, 0.2, 0, 2.5 + (H - 2.5) / 2, -D, 'wall')
    wall(-W, -D, -W, D); wall(W, -D, W, D)
    this.box(5, 2.8, 0.05, -4.5, 1.4, -D - 0.12, 'slats'); this.box(5, 2.8, 0.05, 4.5, 1.4, -D - 0.12, 'slats')
    { const g = BABYLON.MeshBuilder.CreatePlane('cw', { width: 2 * W, height: H }, this.scene); g.position.set(0, H / 2, D); g.material = this.mats.glass; g.isPickable = false; g.parent = this.envRoot
      for (let x = -W; x <= W + 0.01; x += 2) this.box(0.07, H, 0.12, x, H / 2, D, 'mullion', { cast: true })
      this.box(2 * W, 0.12, 0.3, 0, 0.06, D - 0.1, 'mullion'); this.box(2 * W, 0.25, 0.3, 0, H - 0.12, D, 'mullion', { cast: true }); this.box(2 * W, 0.05, 0.12, 0, 2.55, D, 'mullion', { cast: true })
      this.obstacle(-W, D - 0.25, W, D + 0.2, H) }
    const winTex = this.dtex('win', 256, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#9cc0dc'); gr.addColorStop(1, '#e8f0f4'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#1c1f22'; g.fillRect(0, 0, w, 8); g.fillRect(0, h - 8, w, 8); g.fillRect(0, 0, 8, h); g.fillRect(w - 8, 0, 8, h); g.fillRect(w / 2 - 3, 0, 6, h) })
    const winM = new BABYLON.StandardMaterial('winM', this.scene); winM.emissiveTexture = winTex; winM.diffuseColor = C3.Black(); winM.backFaceCulling = false
    for (const z of [-10, -4, 0, 4]) for (const sx of [-1, 1]) { const p = BABYLON.MeshBuilder.CreatePlane('w', { width: 2.4, height: 1.8 }, this.scene); p.position.set(sx * (W - 0.1), 1.6, z); p.rotation.y = sx * Math.PI / 2; p.material = winM; p.isPickable = false; p.parent = this.envRoot }
    this.doorL = this.box(1.5, 2.45, 0.05, -0.75, 1.25, -D, 'glass', { dynamic: true }); this.doorR = this.box(1.5, 2.45, 0.05, 0.75, 1.25, -D, 'glass', { dynamic: true })
    this.box(3.1, 0.08, 0.14, 0, 2.5, -D, 'mullion')
    this.ceiling = BABYLON.MeshBuilder.CreatePlane('ceil', { width: 2 * W, height: 2 * D }, this.scene); this.ceiling.position.y = H; this.ceiling.rotation.x = -Math.PI / 2; this.ceiling.material = this.mats.ceiling; this.ceiling.isPickable = false; this.ceiling.parent = this.envRoot
    for (let x = -18; x <= 18; x += 4) for (let z = -11; z <= 11; z += 4) { const p = BABYLON.MeshBuilder.CreatePlane('lp', { width: 1.2, height: 0.3 }, this.scene); p.position.set(x, H - 0.01, z); p.rotation.x = -Math.PI / 2; p.material = this.mats.lightPanel; p.isPickable = false; p.parent = this.envRoot; this.ceilLights.push(p) }
    this.ceiling.setEnabled(this.mode === 'fp'); this.ceilLights.forEach(c => c.setEnabled(this.mode === 'fp'))
    for (const it of layout.items || []) this.buildItem(it)
    this.mergeStatics()
    for (const o of this.obstacles) { const b = BABYLON.MeshBuilder.CreateBox('col', { width: o.x1 - o.x0, height: Math.min(o.h, 2.4), depth: o.z1 - o.z0 }, this.scene); b.position.set((o.x0 + o.x1) / 2, Math.min(o.h, 2.4) / 2, (o.z0 + o.z1) / 2); b.visibility = 0; b.checkCollisions = true; b.isPickable = !!o.meta; if (o.meta) b.metadata = o.meta; b.parent = this.envRoot; b.freezeWorldMatrix() }
    this.buildNav()
  }

  private sky() {
    const skyTex = this.dtex('sky', 2048, 512, (g, w, h) => {
      const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#7fa6c8'); gr.addColorStop(.62, '#dfe9ef'); gr.addColorStop(1, '#c9cdd0'); g.fillStyle = gr; g.fillRect(0, 0, w, h)
      for (let layer = 0; layer < 3; layer++) { let x = 0; while (x < w) { const bw = 30 + rnd() * 70, bh = (80 + rnd() * 220) * (1 - layer * .25), sh = 150 - layer * 30 + rnd() * 20; g.fillStyle = `rgb(${sh - 10},${sh},${sh + 18})`; g.fillRect(x, h - bh - 10, bw, bh + 10); g.fillStyle = 'rgba(255,255,255,.18)'; for (let yy = h - bh; yy < h - 14; yy += 9) for (let xx = x + 4; xx < x + bw - 4; xx += 7) if (rnd() > .35) g.fillRect(xx, yy, 4, 5); x += bw + rnd() * 12 } }
    })
    skyTex.uScale = 2
    const m = new BABYLON.StandardMaterial('skyM', this.scene); m.emissiveTexture = skyTex; m.diffuseColor = C3.Black(); m.specularColor = C3.Black(); m.backFaceCulling = false; m.disableLighting = true
    const c = BABYLON.MeshBuilder.CreateCylinder('sky', { diameter: 260, height: 90, tessellation: 48, cap: 0 }, this.scene); c.position.y = 35; c.material = m; c.isPickable = false; c.parent = this.envRoot
  }

  private plant(x: number, z: number, s = 1, dark = false, item?: any) {
    const n = this.node('plant', x, z, 0, item)
    this.cyl(0.42 * s, 0.32 * s, 0.5 * s, 0, 0.25 * s, 0, dark ? 'potDark' : 'pot', { parent: n }); this.cyl(0.38 * s, 0.38 * s, 0.02, 0, 0.5 * s, 0, 'soil', { parent: n })
    for (let i = 0; i < 3; i++) { const p = BABYLON.MeshBuilder.CreatePlane('lf', { width: 1.0 * s, height: 1.15 * s }, this.scene); p.position.set(0, 0.5 * s + 0.55 * s, 0); p.rotation.y = i * Math.PI / 3 + x; p.material = this.mats.leaf; p.parent = n; this.statics.push(p) }
    this.obstacle(x - 0.25 * s, z - 0.25 * s, x + 0.25 * s, z + 0.25 * s, 1.2, item ? { item } : undefined)
  }
  private chair(x: number, z: number, h: number) {
    const n = this.node('chair', x, z, h)
    const o = { parent: n, cast: true }
    this.box(0.5, 0.08, 0.48, 0, 0.47, 0, 'chairFab', o); this.box(0.46, 0.55, 0.06, 0, 0.83, -0.25, 'chairFab', { ...o, rx: -0.12 })
    this.box(0.05, 0.04, 0.32, 0.25, 0.66, -0.02, 'metal', o); this.box(0.05, 0.04, 0.32, -0.25, 0.66, -0.02, 'metal', o)
    this.cyl(0.05, 0.05, 0.36, 0, 0.26, 0, 'chrome', { parent: n, tess: 10 })
    for (let i = 0; i < 5; i++) { const a = i * Math.PI * 2 / 5; this.box(0.32, 0.03, 0.05, Math.cos(a) * 0.16, 0.07, Math.sin(a) * 0.16, 'chrome', { parent: n, ry: -a }) }
  }
  private simpleChair(x: number, z: number, h: number, m = 'oak') {
    const n = this.node('sc', x, z, h)
    this.box(0.44, 0.04, 0.42, 0, 0.46, 0, m, { parent: n, cast: true }); this.box(0.44, 0.42, 0.03, 0, 0.7, -0.2, m, { parent: n, cast: true })
    for (const a of [[-.19, -.18], [.19, -.18], [-.19, .18], [.19, .18]]) this.box(0.03, 0.46, 0.03, a[0], 0.23, a[1], 'metal', { parent: n })
  }
  private desk(it: any) {
    const exec = it.kind === 'exec', w = exec ? 1.8 : 1.4, d = exec ? 0.85 : 0.75, top = 0.74, h = it.h || 0
    const n = this.node('desk', it.x, it.z, h, it)
    const o = { parent: n, cast: true }
    if (it.kind !== 'reception') {
      this.box(w, 0.035, d, 0, top, 0, exec ? 'oak' : 'deskTop', o)
      for (const sx of [-1, 1]) { this.box(0.05, top, 0.05, sx * (w / 2 - 0.08), top / 2, -d / 2 + 0.08, 'metal', o); this.box(0.05, top, 0.05, sx * (w / 2 - 0.08), top / 2, d / 2 - 0.08, 'metal', o); this.box(0.05, 0.04, d - 0.1, sx * (w / 2 - 0.08), 0.02, 0, 'metal', o) }
      if (!exec) this.box(w, 0.4, 0.025, 0, top + 0.2, d / 2, 'felt', o)
    }
    const monY = it.kind === 'reception' ? 1.17 : top + 0.42, monZ = it.kind === 'reception' ? -0.3 : d / 2 - 0.2
    this.box(0.24, 0.015, 0.18, 0, monY - 0.41, monZ, 'bezel', o); this.box(0.05, 0.3, 0.03, 0, monY - 0.26, monZ + 0.03, 'bezel', o); this.box(0.64, 0.39, 0.025, 0, monY, monZ, 'bezel', o)
    const scr = BABYLON.MeshBuilder.CreatePlane('scr', { width: 0.6, height: 0.35 }, this.scene); scr.parent = n; scr.position.set(0, monY, monZ - 0.014); scr.rotation.y = Math.PI
    const tex = new BABYLON.DynamicTexture('mt' + it.ref, { width: 256, height: 150 }, this.scene, true)
    const sm = new BABYLON.StandardMaterial('sm' + it.ref, this.scene); sm.diffuseColor = C3.Black(); sm.specularColor = new C3(0.3, 0.3, 0.3); sm.emissiveTexture = tex; sm.backFaceCulling = false; scr.material = sm
    if (it.kind !== 'reception') {
      this.box(0.44, 0.018, 0.14, 0, top + 0.02, -d / 2 + 0.17, 'keyb', o); this.box(0.065, 0.025, 0.1, 0.33, top + 0.025, -d / 2 + 0.18, 'keyb', o)
      if (rnd() > .4) this.cyl(0.08, 0.08, 0.1, -0.45, top + 0.06, 0.05, 'mug', { parent: n, tess: 12 })
    }
    const seatD = it.kind === 'reception' ? 0.6 : d / 2 + 0.42
    const [sx, sz] = loc(it.x, it.z, h, 0, -seatD)
    this.chair(sx, sz, h)
    if (it.kind !== 'reception') { const c1 = loc(it.x, it.z, h, -w / 2, -d / 2), c2 = loc(it.x, it.z, h, w / 2, d / 2); this.obstacle(c1[0], c1[1], c2[0], c2[1], 1.2, { desk: it.ref, item: it }) }
    const dk: Desk = { ref: it.ref, x: it.x, z: it.z, h, seat: { x: sx, z: sz, h }, tex }
    this.desks.set(it.ref, dk)
    this.drawScreen(dk, true)
  }
  private buildItem(it: any) {
    const W = this.W, D = this.D, H = this.HGT
    switch (it.t) {
      case 'desk': return this.desk(it)
      case 'plant': return this.plant(it.x, it.z, it.s || 1, !!it.dark, it)
      case 'lamp': { this.cyl(0.5, 0.5, 0.18, it.x, 2.25, it.z, 'lampShade', { tess: 24 }); this.cyl(0.46, 0.46, 0.01, it.x, 2.155, it.z, 'lampGlow', { tess: 24 }); this.box(0.01, 0.85, 0.01, it.x, 2.75, it.z, 'metal'); return }
      case 'chair': return this.chair(it.x, it.z, it.h || 0)
      case 'simpleChair': return this.simpleChair(it.x, it.z, it.h || 0, it.m || 'oak')
      case 'sofa': { const n = this.node('sofa', it.x, it.z, it.h || 0, it), len = it.len || 2.2, m = it.m || 'sofa', o = { parent: n, cast: true }
        this.box(len, 0.22, 0.85, 0, 0.2, 0, m, o); this.box(len, 0.5, 0.2, 0, 0.55, -0.34, m, o); this.box(0.18, 0.38, 0.85, -len / 2 + 0.09, 0.45, 0, m, o); this.box(0.18, 0.38, 0.85, len / 2 - 0.09, 0.45, 0, m, o)
        for (let i = 0; i < 2; i++) this.box(len / 2 - 0.2, 0.14, 0.62, (i - .5) * (len / 2 - 0.15), 0.37, 0.06, m, o)
        const a = loc(it.x, it.z, it.h || 0, -len / 2, -0.45), b = loc(it.x, it.z, it.h || 0, len / 2, 0.45); this.obstacle(a[0], a[1], b[0], b[1], 0.9, { item: it }); return }
      case 'roundTable': { const r = it.r || 0.55, hg = it.hgt || 0.74; this.cyl(r * 2, r * 2, 0.04, it.x, hg, it.z, 'white', { tess: 32, cast: true }); this.cyl(0.08, 0.08, hg, it.x, hg / 2, it.z, 'metal', { tess: 12 }); this.cyl(0.5, 0.5, 0.03, it.x, 0.015, it.z, 'metal', { tess: 24 }); this.obstacle(it.x - r, it.z - r, it.x + r, it.z + r, 0.9, { item: it }); return }
      case 'shelf': { const n = this.node('sh', it.x, it.z, it.h || 0, it), w = it.w || 1.6, o = { parent: n, cast: true }
        for (let i = 0; i < 5; i++) this.box(w, 0.03, 0.35, 0, 0.05 + i * 0.45, 0, 'oak', o)
        this.box(0.03, 1.9, 0.35, -w / 2, 0.95, 0, 'metal', o); this.box(0.03, 1.9, 0.35, w / 2, 0.95, 0, 'metal', o)
        for (let i = 0; i < 4; i++) { let bx = -w / 2 + 0.1; while (bx < w / 2 - 0.2) { const bw = 0.04 + rnd() * 0.04, bh = 0.25 + rnd() * 0.13; if (rnd() > 0.25) this.box(bw, bh, 0.24, bx, 0.07 + i * 0.45 + bh / 2, 0, 'book' + (1 + (rnd() * 4 | 0)), { parent: n }); bx += bw + 0.005; if (rnd() > .9) bx += 0.25 } }
        const a = loc(it.x, it.z, it.h || 0, -w / 2, -0.2), b = loc(it.x, it.z, it.h || 0, w / 2, 0.2); this.obstacle(a[0], a[1], b[0], b[1], 2, { item: it }); return }
      case 'art': { const t = this.dtex('art' + it.x, 256, Math.round(256 * it.hh / it.w), (g, W2, H2) => { g.fillStyle = it.colors[0]; g.fillRect(0, 0, W2, H2); for (let i = 1; i < it.colors.length; i++) { g.fillStyle = it.colors[i]; g.beginPath(); g.arc(rnd() * W2, rnd() * H2, 30 + rnd() * 70, 0, 7); g.fill() } g.strokeStyle = '#111'; g.lineWidth = 10; g.strokeRect(0, 0, W2, H2) })
        const m = new BABYLON.StandardMaterial('am', this.scene); m.backFaceCulling = false; m.diffuseTexture = t; m.specularColor = new C3(.1, .1, .1)
        const p = BABYLON.MeshBuilder.CreatePlane('art', { width: it.w, height: it.hh }, this.scene); p.position.set(it.x, it.y, it.z); p.rotation.y = it.h; p.material = m; p.parent = this.envRoot; return }
      case 'whiteboard': { this.box(0.05, 1.2, 2.2, it.x, 1.0, it.z, 'white'); const t = this.dtex('wb', 512, 256, (g, w, h) => { g.fillStyle = '#fbfbfa'; g.fillRect(0, 0, w, h); g.strokeStyle = '#2a6fdb'; g.lineWidth = 4; g.strokeRect(30, 40, 120, 60); g.strokeRect(200, 40, 120, 60); g.strokeRect(370, 40, 110, 60); g.beginPath(); g.moveTo(150, 70); g.lineTo(200, 70); g.moveTo(320, 70); g.lineTo(370, 70); g.stroke(); g.fillStyle = '#d33'; g.font = '28px sans-serif'; g.fillText('Sprint 24', 40, 170) })
        const m = new BABYLON.StandardMaterial('wbm', this.scene); m.backFaceCulling = false; m.diffuseTexture = t; const p = BABYLON.MeshBuilder.CreatePlane('wbp', { width: 2.1, height: 1.1 }, this.scene); p.position.set(it.x + 0.03, 1.0, it.z); p.rotation.y = Math.PI / 2; p.material = m; p.parent = this.envRoot
        this.obstacle(it.x - 0.2, it.z - 1.1, it.x + 0.2, it.z + 1.1, 1.6); return }
      case 'glassWall': { const { x0, z0, x1, z1 } = it, len = Math.hypot(x1 - x0, z1 - z0), ry = -Math.atan2(z1 - z0, x1 - x0)
        const g = BABYLON.MeshBuilder.CreatePlane('gw', { width: len, height: H, sideOrientation: BABYLON.Mesh.DOUBLESIDE }, this.scene); g.position.set((x0 + x1) / 2, H / 2, (z0 + z1) / 2); g.rotation.y = ry; g.material = this.mats.glass; g.isPickable = false; g.parent = this.envRoot
        this.box(len, 0.05, 0.06, (x0 + x1) / 2, 0.025, (z0 + z1) / 2, 'mullion', { ry }); this.box(len, 0.06, 0.06, (x0 + x1) / 2, H - 0.03, (z0 + z1) / 2, 'mullion', { ry }); this.box(len, 0.12, 0.012, (x0 + x1) / 2, 1.3, (z0 + z1) / 2, 'frost', { ry })
        const n = Math.round(len / 2.4); for (let i = 0; i <= n; i++) { const t = i / n; this.box(0.05, H, 0.07, x0 + (x1 - x0) * t, H / 2, z0 + (z1 - z0) * t, 'mullion', { ry }) }
        this.obstacle(Math.min(x0, x1) - 0.06, Math.min(z0, z1) - 0.06, Math.max(x0, x1) + 0.06, Math.max(z0, z1) + 0.06, H); return }
      case 'meetingTable': { this.box(5.6, 0.05, 1.5, it.x, 0.75, it.z, 'white', { cast: true }); this.box(4.6, 0.7, 0.08, it.x, 0.38, it.z, 'metal', { cast: true }); this.obstacle(it.x - 2.8, it.z - 0.75, it.x + 2.8, it.z + 0.75, 1)
        this.box(3.6, 0.05, 0.25, it.x, 2.6, it.z, 'lampShade'); this.box(3.5, 0.01, 0.2, it.x, 2.57, it.z, 'lampGlow'); return }
      case 'tv': { this.box(0.06, 1.2, 2.1, it.x, 1.5, it.z, 'bezel'); const t = this.dtex('tv', 512, 300, (g, w, h) => { g.fillStyle = '#0f1b26'; g.fillRect(0, 0, w, h); g.fillStyle = '#2ec4a6'; g.font = '600 34px sans-serif'; g.fillText('Weekly Sync', 30, 60); for (let i = 0; i < 6; i++) { g.fillStyle = ['#2ec4a6', '#9b7bff', '#f08a3c'][i % 3]; g.fillRect(40 + i * 70, 260 - (40 + i * 25), 46, 40 + i * 25) } })
        const m = new BABYLON.StandardMaterial('tvm', this.scene); m.backFaceCulling = false; m.emissiveTexture = t; m.diffuseColor = C3.Black(); const p = BABYLON.MeshBuilder.CreatePlane('tvp', { width: 2.0, height: 1.12 }, this.scene); p.position.set(it.x - 0.04, 1.5, it.z); p.rotation.y = -Math.PI / 2; p.material = m; p.parent = this.envRoot; return }
      case 'kitchen': { const x = it.x, z = it.z
        this.box(0.7, 0.92, 6.5, x + 0.45, 0.46, z, 'white', { cast: true }); this.box(0.74, 0.05, 6.6, x + 0.45, 0.94, z, 'counter'); this.box(0.4, 0.75, 6.5, x + 0.3, 2.1, z, 'white'); this.box(0.75, 2.0, 0.85, x + 0.45, 1.0, z - 3.8, 'fridge', { cast: true }); this.box(0.3, 0.4, 0.35, x + 0.4, 1.17, z - 1.6, 'metal')
        this.obstacle(x, z - 4.3, x + 0.85, z + 3.3, 1.2); return }
      case 'reception': { this.box(4.2, 1.05, 0.6, it.x, 0.525, it.z, 'oak', { cast: true }); this.box(4.4, 0.05, 0.75, it.x, 1.075, it.z - 0.05, 'counter'); this.box(4.2, 0.08, 0.5, it.x, 0.74, it.z + 0.35, 'counter'); this.obstacle(it.x - 2.2, it.z - 0.42, it.x + 2.2, it.z + 0.3, 1.1); return }
      case 'logoWall': { this.box(7, 2.7, 0.25, it.x, 1.35, it.z, 'slats'); this.obstacle(it.x - 3.5, it.z - 0.15, it.x + 3.5, it.z + 0.15, 2.7)
        const t = new BABYLON.DynamicTexture('logo', { width: 1024, height: 256 }, this.scene, true); const g = t.getContext() as any; g.clearRect(0, 0, 1024, 256); g.fillStyle = '#fff'; g.font = '600 110px "IBM Plex Sans Arabic", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText((this.company || 'VIRTUAL CO.').slice(0, 18), 512, 128); t.hasAlpha = true; t.update(true)
        const m = new BABYLON.StandardMaterial('lg', this.scene); m.diffuseTexture = t; m.emissiveColor = new C3(.9, .9, .9); m.useAlphaFromDiffuseTexture = true; m.backFaceCulling = false
        const p = BABYLON.MeshBuilder.CreatePlane('lgp', { width: 3.6, height: 0.9 }, this.scene); p.position.set(it.x, 1.9, it.z - 0.14); p.rotation.y = Math.PI; p.material = m; p.isPickable = false; p.parent = this.envRoot; return }
    }
  }
  private mergeStatics() {
    const groups = new Map<string, BABYLON.Mesh[]>()
    const casters = new Set(this.shadow.getShadowMap()!.renderList)
    for (const m of this.statics) { if (!m.material || m.isDisposed()) continue; m.computeWorldMatrix(true); const k = m.material.name; if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(m) }
    for (const [, list] of groups) {
      if (list.length < 2) { list[0].receiveShadows = true; list[0].isPickable = false; continue }
      const cast = list.some(x => casters.has(x))
      const merged = BABYLON.Mesh.MergeMeshes(list, true, true, undefined, false, false)
      if (!merged) continue
      merged.parent = this.envRoot; merged.receiveShadows = true; merged.isPickable = false; merged.freezeWorldMatrix()
      if (cast) this.shadow.addShadowCaster(merged)
    }
    this.shadow.getShadowMap()!.renderList = this.shadow.getShadowMap()!.renderList!.filter(m => !m.isDisposed())
  }

  // ---------------------------------------------------------------- nav grid + A*
  private buildNav() {
    const W = this.W, D = this.D, NG = this.NG
    NG.x0 = -W; NG.z0 = -D - 8; NG.nx = Math.ceil(2 * W / NG.cs); NG.nz = Math.ceil((2 * D + 8) / NG.cs)
    this.grid = new Uint8Array(NG.nx * NG.nz); const inf = 0.3
    for (let i = 0; i < NG.nx; i++) for (let j = 0; j < NG.nz; j++) { const x = NG.x0 + (i + .5) * NG.cs, z = NG.z0 + (j + .5) * NG.cs
      let bl = (z < -D && Math.abs(x) > 12) ? 1 : 0
      if (!bl) for (const o of this.obstacles) if (x > o.x0 - inf && x < o.x1 + inf && z > o.z0 - inf && z < o.z1 + inf) { bl = 1; break }
      if (Math.abs(x) < 0.9 && Math.abs(z + D) < 0.6) bl = 0
      this.grid[j * NG.nx + i] = bl }
  }
  private cellOf(x: number, z: number) { const NG = this.NG; return [Math.max(0, Math.min(NG.nx - 1, Math.floor((x - NG.x0) / NG.cs))), Math.max(0, Math.min(NG.nz - 1, Math.floor((z - NG.z0) / NG.cs)))] }
  private free(i: number, j: number) { const NG = this.NG; return i >= 0 && j >= 0 && i < NG.nx && j < NG.nz && !this.grid[j * NG.nx + i] }
  private nearestFree(i: number, j: number) { if (this.free(i, j)) return [i, j]; for (let r = 1; r < 12; r++) for (let di = -r; di <= r; di++) for (let dj = -r; dj <= r; dj++) if (Math.max(Math.abs(di), Math.abs(dj)) === r && this.free(i + di, j + dj)) return [i + di, j + dj]; return [i, j] }
  private los(ax: number, az: number, bx: number, bz: number) { const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / 0.12); for (let k = 1; k < n; k++) { const [i, j] = this.cellOf(ax + (bx - ax) * k / n, az + (bz - az) * k / n); if (!this.free(i, j)) return false } return true }
  findPath(ax: number, az: number, bx: number, bz: number) {
    const NG = this.NG, [si0, sj0] = this.cellOf(ax, az), [gi0, gj0] = this.cellOf(bx, bz)
    const s = this.nearestFree(si0, sj0), g = this.nearestFree(gi0, gj0)
    const N = NG.nx * NG.nz, gs = new Float32Array(N).fill(1e9), came = new Int32Array(N).fill(-1), closed = new Uint8Array(N)
    const si = s[1] * NG.nx + s[0], gi = g[1] * NG.nx + g[0]; gs[si] = 0
    const open: [number, number][] = [[0, si]]
    const h = (i: number) => Math.hypot(i % NG.nx - g[0], ((i / NG.nx) | 0) - g[1])
    const push = (f: number, i: number) => { open.push([f, i]); let k = open.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (open[p][0] <= open[k][0]) break;[open[p], open[k]] = [open[k], open[p]]; k = p } }
    const pop = () => { const top = open[0], last = open.pop()!; if (open.length) { open[0] = last; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < open.length && open[l][0] < open[m][0]) m = l; if (r < open.length && open[r][0] < open[m][0]) m = r; if (m === k) break;[open[m], open[k]] = [open[k], open[m]]; k = m } } return top }
    let found = false, it = 0
    while (open.length && it++ < 60000) { const [, c] = pop(); if (closed[c]) continue; closed[c] = 1; if (c === gi) { found = true; break }
      const cx = c % NG.nx, cz = (c / NG.nx) | 0
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { if (!dx && !dz) continue; const nx = cx + dx, nz = cz + dz; if (!this.free(nx, nz)) continue; if (dx && dz && (!this.free(cx + dx, cz) || !this.free(cx, cz + dz))) continue
        const ni = nz * NG.nx + nx, ng = gs[c] + (dx && dz ? 1.414 : 1); if (ng < gs[ni]) { gs[ni] = ng; came[ni] = c; push(ng + h(ni), ni) } } }
    const pts: number[][] = []
    if (found) { let c = gi; while (c !== -1) { pts.push([NG.x0 + (c % NG.nx + .5) * NG.cs, NG.z0 + (((c / NG.nx) | 0) + .5) * NG.cs]); c = came[c] } pts.reverse() } else pts.push([bx, bz])
    pts[0] = [ax, az]; pts.push([bx, bz])
    const sm = [pts[0]]; let k = 0
    while (k < pts.length - 1) { let f = pts.length - 1; while (f > k + 1 && !this.los(pts[k][0], pts[k][1], pts[f][0], pts[f][1])) f--; sm.push(pts[f]); k = f }
    return sm
  }

  // ---------------------------------------------------------------- screens
  private drawScreen(dk: Desk, force = false) {
    const av = dk.empId ? this.avs.get(dk.empId) : null
    const st = av ? av.e.presence.state : 'NONE'
    if (!force && dk.state === st) return; dk.state = st
    const g = dk.tex.getContext() as any, w = 256, h = 150
    if (!av || !PRESENT.has(st) || st === 'AWAY') { g.fillStyle = '#050607'; g.fillRect(0, 0, w, h); dk.tex.update(); return }
    if (st !== 'WORKING') { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#1d3448'); gr.addColorStop(1, '#3d2f52'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,255,255,.85)'; g.font = '600 30px sans-serif'; g.textAlign = 'center'; const d = new Date(); g.fillText(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, w / 2, 80); dk.tex.update(); return }
    g.textAlign = 'left'; const kind = (av.e.department?.name || '') + (av.e.job_title || '')
    if (/تصميم|Design|مصمم|محرّر|فيديو/.test(kind)) { g.fillStyle = '#2c2c2c'; g.fillRect(0, 0, w, h); g.fillStyle = '#f5f5f5'; g.fillRect(40, 16, 150, 118); g.fillStyle = '#ff8fb1'; g.fillRect(50, 26, 130, 40); g.fillStyle = '#ddd'; for (let i = 0; i < 4; i++) g.fillRect(50, 74 + i * 14, 90 + rnd() * 40, 7) }
    else if (/هندسة|Engineer|مطوّر|DevOps|Developer|بيانات|جودة/.test(kind)) { g.fillStyle = '#1e1f24'; g.fillRect(0, 0, w, h); g.fillStyle = '#2b2d33'; g.fillRect(0, 0, 46, h); for (let y = 12; y < h; y += 9) { let x = 54 + (rnd() * 4 | 0) * 10; const n = 1 + (rnd() * 4 | 0); for (let k = 0; k < n; k++) { const ww = 10 + rnd() * 40; g.fillStyle = ['#c678dd', '#61afef', '#98c379', '#e5c07b', '#abb2bf'][rnd() * 5 | 0]; g.fillRect(x, y, ww, 4); x += ww + 5 } } }
    else { g.fillStyle = '#f4f6f8'; g.fillRect(0, 0, w, h); g.fillStyle = '#1f3b57'; g.fillRect(0, 0, w, 16); for (let i = 0; i < 9; i++) { const bh = 20 + rnd() * 70; g.fillStyle = i % 3 ? '#7aa7ff' : '#f0b23c'; g.fillRect(16 + i * 25, 130 - bh, 16, bh) } }
    dk.tex.update()
  }

  // ---------------------------------------------------------------- employees / presence
  async setEmployees(list: Emp[]) {
    const keep = new Set(list.map(e => e.id))
    for (const [id, av] of this.avs) if (!keep.has(id)) this.removeEmployee(id)
    for (const d of this.desks.values()) d.empId = undefined
    for (const e of list) { if (e.desk_ref && this.desks.has(e.desk_ref)) this.desks.get(e.desk_ref)!.empId = e.id }
    await preload(this.scene, list.map(e => this.defaultDoc(e).model))
    await Promise.all(list.map(e => this.upsertEmployee(e, true)))
    for (const d of this.desks.values()) this.drawScreen(d, true)
  }
  private defaultDoc(e: Emp): Appearance { return normalize(e.avatar || { gender: (e as any).gender || 'MALE' }) }
  async upsertEmployee(e: Emp, instant = false) {
    let av = this.avs.get(e.id)
    if (!av) {
      const pick = BABYLON.MeshBuilder.CreateBox('pick', { width: 0.6, height: 1.0, depth: 0.6 }, this.scene); pick.visibility = 0; pick.metadata = { emp: e.id }
      const ring = BABYLON.MeshBuilder.CreateTorus('ring', { diameter: 0.85, thickness: 0.035, tessellation: 40 }, this.scene); ring.material = this.mats.selRing; ring.isPickable = false; ring.setEnabled(false)
      const tag = document.createElement('div'); tag.className = 'tag'; tag.innerHTML = '<i></i><span></span><small></small>'
      tag.addEventListener('click', () => this.select(e.id)); this.tagsEl.appendChild(tag)
      av = { e, a: null, pos: new V3(0, 0, -19.5), heading: Math.PI, path: null, pi: 0, mode: 'hidden', spot: null, standFirst: 0, arr: 0, pick, ring, tag }
      this.avs.set(e.id, av)
      av.loading = true
      av.a = await createAvatar(this.scene, this.defaultDoc(e), { shadow: this.shadow })
      av.loading = false
      if (this.disposed) return
      av.a.holder.setEnabled(false)
    } else {
      const old = JSON.stringify(av.e.avatar), now = JSON.stringify(e.avatar)
      av.e = { ...av.e, ...e }
      if (now !== old && e.avatar && av.a) await this.updateAvatar(e.id, e.avatar as Appearance)
    }
    av.e = { ...av.e, ...e }
    av.tag.querySelector('span')!.textContent = e.name
    ;(av.tag.querySelector('small') as HTMLElement).textContent = e.job_title || ''
    this.goTo(av, this.targetFor(av), instant)
  }
  async updateAvatar(id: string, doc: Appearance) {
    const av = this.avs.get(id); if (!av || !av.a) return
    const d = normalize(doc)
    if (d.model !== av.a.model) {
      const old = av.a; const n = await createAvatar(this.scene, d, { shadow: this.shadow })
      n.poseName = n.prevPose = old.poseName; n.blend = 1; n.holder.setEnabled(old.holder.isEnabled())
      n.holder.position.copyFrom(old.holder.position); n.holder.rotation.copyFrom(old.holder.rotation)
      old.dispose(); av.a = n
    } else av.a.apply(d)
    av.e.avatar = d
  }
  removeEmployee(id: string) { const av = this.avs.get(id); if (!av) return; av.a?.dispose(); av.pick.dispose(); av.ring.dispose(); av.tag.remove(); this.avs.delete(id); this.release(id) }
  setPresence(id: string, state: string, extra: any = {}) {
    const av = this.avs.get(id); if (!av) return
    av.e.presence = { ...av.e.presence, state, ...extra }
    this.goTo(av, this.targetFor(av), false)
    if (av.e.desk_ref) { const d = this.desks.get(av.e.desk_ref); if (d) this.drawScreen(d) }
    if (this.selected === id) av.ring.material = this.ringMat(state)
  }
  private ringMats: Record<string, BABYLON.StandardMaterial> = {}
  private ringMat(state: string) { if (!this.ringMats[state]) { const m = new BABYLON.StandardMaterial('ring' + state, this.scene); m.emissiveColor = C3.FromHexString(STATE_COLORS[state] || '#ffffff'); m.disableLighting = true; this.ringMats[state] = m } return this.ringMats[state] }
  private claim(list: Spot[], id: string): Spot { for (const s of list) { const k = s.x.toFixed(2) + ',' + s.z.toFixed(2); if (!this.taken.has(k) || this.taken.get(k) === id) { this.release(id); this.taken.set(k, id); return s } } return list[0] }
  private release(id: string) { for (const [k, v] of this.taken) if (v === id) this.taken.delete(k) }
  private targetFor(av: Av): Spot {
    const st = av.e.presence.state, sp = this.layout?.spots || {}
    const desk = av.e.desk_ref ? this.desks.get(av.e.desk_ref) : null
    const out = { x: sp.outside?.x ?? 0, z: sp.outside?.z ?? -19.5, h: Math.PI, pose: 'stand', kind: 'out' }
    const deskSpot = (pose: string) => desk ? { ...desk.seat, pose, kind: 'desk' } : this.claim((sp.away || []).map((s: any) => ({ ...s, pose: 'stand' })), av.e.id)
    switch (st) {
      case 'CLOCKED_IN': this.release(av.e.id); return deskSpot('sitIdle')
      case 'WORKING': this.release(av.e.id); return deskSpot('sitType')
      case 'IDLE': this.release(av.e.id); return deskSpot('sitIdle')
      case 'ON_BREAK': { const L = sp.break || []; if (!L.length) return deskSpot('sitIdle'); const idx = [...this.avs.keys()].indexOf(av.e.id); const o = (idx * 5) % L.length; return { ...this.claim([...L.slice(o), ...L.slice(0, o)], av.e.id), kind: 'break' } }
      case 'IN_MEETING': { const L = sp.meeting || []; return L.length ? { ...this.claim(L, av.e.id), pose: 'sitTalk', kind: 'meet' } : deskSpot('sitTalk') }
      case 'AWAY': { const L = sp.away || []; return L.length ? { ...this.claim(L, av.e.id), kind: 'away' } : deskSpot('stand') }
      default: this.release(av.e.id); return out
    }
  }
  private goTo(av: Av, spot: Spot, instant: boolean) {
    av.spot = spot
    const a = av.a
    if (instant || !a) {
      av.pos.set(spot.x, 0, spot.z); av.heading = spot.h; av.path = null; av.mode = spot.kind === 'out' ? 'hidden' : 'atSpot'
      if (a) { a.poseName = a.prevPose = spot.pose; a.blend = 1; a.holder.setEnabled(spot.kind !== 'out') }
      return
    }
    if (av.mode === 'hidden') { if (spot.kind === 'out') return; av.pos.set((rnd() - .5), 0, this.layout?.spots?.outside?.z ?? -19.5); a.holder.setEnabled(true) }
    av.path = this.findPath(av.pos.x, av.pos.z, spot.x, spot.z); av.pi = 1
    const seated = a.poseName.startsWith('sit')
    av.standFirst = seated ? 0.7 : 0; if (seated) a.switchPose('stand')
    av.mode = 'walking'
  }
  private updateAv(av: Av, dt: number, t: number) {
    const a = av.a; if (!a || av.mode === 'hidden') { if (a && av.mode === 'hidden') a.holder.setEnabled(false); return }
    if (av.mode === 'walking') {
      if (av.standFirst > 0) av.standFirst -= dt
      else {
        if (a.poseName !== 'walk') a.switchPose('walk')
        const tgt = av.path![av.pi], dx = tgt[0] - av.pos.x, dz = tgt[1] - av.pos.z, dist = Math.hypot(dx, dz), sp = 1.3 * dt
        av.heading += angDiff(av.heading, Math.atan2(dx, dz)) * Math.min(1, dt * 8)
        if (dist <= sp) { av.pos.x = tgt[0]; av.pos.z = tgt[1]; av.pi++; if (av.pi >= av.path!.length) { av.mode = 'arriving'; av.arr = 0 } }
        else { av.pos.x += dx / dist * sp; av.pos.z += dz / dist * sp }
        a.phase += sp / 0.68 * Math.PI
      }
    } else if (av.mode === 'arriving') {
      av.arr += dt; av.heading += angDiff(av.heading, av.spot!.h) * Math.min(1, dt * 6)
      if (a.poseName === 'walk') a.switchPose('stand')
      if (av.arr > 0.35) { if (av.spot!.kind === 'out') { av.mode = 'hidden'; a.holder.setEnabled(false); return } av.mode = 'atSpot'; a.switchPose(av.spot!.pose) }
    } else if (av.mode === 'atSpot') { av.heading += angDiff(av.heading, av.spot!.h) * Math.min(1, dt * 4); if (a.poseName !== av.spot!.pose) a.switchPose(av.spot!.pose) }
    a.animate(dt, t)
    a.holder.position.copyFrom(av.pos); a.holder.rotation.y = av.heading
    const seated = a.poseName.startsWith('sit') && a.blend > 0.5
    av.pick.position.set(av.pos.x, seated ? 0.62 : 0.9, av.pos.z); av.pick.scaling.y = seated ? 1.25 : 1.8
    av.ring.position.set(av.pos.x, 0.02, av.pos.z)
  }

  // ---------------------------------------------------------------- frame
  private tick(dt: number, t: number) {
    for (const av of this.avs.values()) this.updateAv(av, dt, t)
    if (this.doorL) {
      let near = false
      for (const av of this.avs.values()) if (av.mode !== 'hidden' && Math.abs(av.pos.x) < 2.5 && Math.abs(av.pos.z + this.D) < 3) near = true
      if (this.mode === 'fp' && Math.abs(this.fp.position.x) < 2.5 && Math.abs(this.fp.position.z + this.D) < 3) near = true
      const tx = near ? 1.45 : 0
      this.doorL.position.x += (-0.75 - tx - this.doorL.position.x) * Math.min(1, dt * 4); this.doorR.position.x += (0.75 + tx - this.doorR.position.x) * Math.min(1, dt * 4)
    }
    if (this.mode === 'fp') this.fpMove(dt)
    if (this.camAnim) { const c = this.camAnim; c.t = Math.min(1, c.t + dt / 1.1); const k = 1 - Math.pow(1 - c.t, 3); const o = this.orbit
      o.target = V3.Lerp(c.from.target, c.to.target, k); o.radius = c.from.radius + (c.to.radius - c.from.radius) * k; o.alpha = c.from.alpha + angDiff(c.from.alpha, c.to.alpha) * k; o.beta = c.from.beta + (c.to.beta - c.from.beta) * k; if (c.t >= 1) this.camAnim = null }
  }

  // ---------------------------------------------------------------- name tags
  private updateTags() {
    const cam = this.scene.activeCamera; if (!cam) return
    const vp = cam.viewport.toGlobal(this.engine.getRenderWidth(), this.engine.getRenderHeight()), tm = this.scene.getTransformMatrix()
    const k = this.canvas.clientWidth / this.engine.getRenderWidth(), cp = cam.globalPosition, I = BABYLON.Matrix.Identity()
    for (const av of this.avs.values()) {
      const el = av.tag, a = av.a
      const show = !!a && av.mode !== 'hidden' && (!this.deptFilter || av.e.department?.id === this.deptFilter)
      if (!show) { if (el.style.display !== 'none') el.style.display = 'none'; continue }
      const seated = a!.poseName.startsWith('sit') && a!.blend > 0.5
      const p = new V3(av.pos.x, (seated ? 1.5 : 2.02) * (a!.scale * a!.rig.height / 1.75), av.pos.z)
      const dist = V3.Distance(p, cp), lim = this.mode === 'fp' ? 14 : (this.orbit.radius > 30 ? 60 : 40)
      const sp = V3.Project(p, I, tm, vp)
      if (sp.z > 1 || sp.z < 0 || dist > lim) { el.style.display = 'none'; continue }
      const scale = Math.max(0.72, Math.min(1.05, 14 / dist))
      el.style.display = 'flex'; el.style.transform = `translate(${(sp.x * k).toFixed(1)}px,${(sp.y * k).toFixed(1)}px) translate(-50%,-100%) scale(${scale.toFixed(2)})`
      el.style.zIndex = String(1000 - Math.round(dist * 10))
      ;(el.firstElementChild as HTMLElement).style.background = STATE_COLORS[av.e.presence.state] || '#999'
      el.classList.toggle('sel', this.selected === av.e.id)
      el.classList.toggle('me', !!av.e.is_me)
      ;(el.querySelector('small') as HTMLElement).style.display = (this.mode === 'orbit' && this.orbit.radius > 28 && this.selected !== av.e.id) ? 'none' : ''
    }
  }

  // ---------------------------------------------------------------- selection / filter
  select(id: string | null, focus = false) {
    if (this.selected) { const p = this.avs.get(this.selected); p?.ring.setEnabled(false) }
    this.selected = id
    if (id) { const av = this.avs.get(id); if (av) { av.ring.setEnabled(true); av.ring.material = this.ringMat(av.e.presence.state); if (focus) this.focus(id) } }
    this.onSelect(id)
  }
  focus(id: string) { const av = this.avs.get(id); if (!av) return; const desk = av.e.desk_ref && this.desks.get(av.e.desk_ref); const p = av.mode === 'hidden' && desk ? new V3(desk.seat.x, 0, desk.seat.z) : av.pos; this.flyTo(new V3(p.x, 0.9, p.z), 5.5, undefined, 1.05) }
  setDeptFilter(id: string | null) { this.deptFilter = id; for (const av of this.avs.values()) av.a?.setVisibility(!id || av.e.department?.id === id ? 1 : 0.15) }

  // ---------------------------------------------------------------- cameras + controls
  private makeCameras() {
    const o = this.orbit = new BABYLON.ArcRotateCamera('orbit', -Math.PI / 2 + 0.35, 0.92, 40, new V3(0, 0, -1), this.scene)
    o.lowerRadiusLimit = 3; o.upperRadiusLimit = 75; o.lowerBetaLimit = 0.15; o.upperBetaLimit = 1.42
    o.wheelDeltaPercentage = 0.02; o.pinchDeltaPercentage = 0.004; o.panningSensibility = this.isTouch ? 70 : 90; o.panningAxis = new V3(1, 0, 1)
    o.angularSensibilityX = o.angularSensibilityY = this.isTouch ? 600 : 900; o.minZ = 0.1; o.maxZ = 400
    o.attachControl(this.canvas, true)
    const f = this.fp = new BABYLON.UniversalCamera('fp', new V3(0, 1.65, -12), this.scene); f.minZ = 0.05; f.maxZ = 400; f.fov = 1.0; f.inertia = 0
    f.inputs.clear(); f.checkCollisions = true; f.ellipsoid = new V3(0.3, 0.8, 0.3)
    this.scene.activeCamera = o
    if (innerHeight > innerWidth * 1.1) { o.radius = 62; o.alpha = Math.PI + 0.3; o.beta = 0.8; o.target.set(0, 0, 0) }
  }
  flyTo(target: BABYLON.Vector3, radius: number, alpha?: number, beta?: number) { if (this.mode !== 'orbit') this.setMode('orbit'); const o = this.orbit; this.camAnim = { t: 0, from: { target: o.target.clone(), radius: o.radius, alpha: o.alpha, beta: o.beta }, to: { target, radius, alpha: alpha ?? o.alpha, beta: beta ?? o.beta } } }
  views(): [string, () => void][] {
    const pr = innerHeight > innerWidth * 1.1
    return [
      ['نظرة عامة', () => pr ? this.flyTo(new V3(0, 0, 0), 62, Math.PI + 0.3, 0.8) : this.flyTo(new V3(0, 0, -1), 42, -Math.PI / 2 + 0.35, 0.92)],
      ['الاستقبال', () => this.flyTo(new V3(0, 0.8, -10.5), 11, -Math.PI / 2 - 0.4, 1.0)],
      ['منطقة العمل', () => this.flyTo(new V3(-0.6, 0.6, 0), 13, -Math.PI / 2 + 0.4, 0.85)],
      ['الجناح الشرقي', () => this.flyTo(new V3(15, 0.6, -2.4), 11, -0.3, 0.9)],
      ['غرفة الاجتماعات', () => this.flyTo(new V3(15.6, 0.7, 9.2), 10, -Math.PI / 2 + 0.2, 0.75)],
      ['الاستراحة', () => this.flyTo(new V3(-15.5, 0.6, 9.5), 11, -Math.PI / 2 - 0.2, 0.8)],
      ['الجلسات', () => this.flyTo(new V3(-15, 0.6, -5.5), 11, -Math.PI / 2 + 0.6, 0.85)],
    ]
  }
  setMode(m: 'orbit' | 'fp') {
    this.mode = m
    const isFp = m === 'fp'
    this.ceiling?.setEnabled(isFp); this.ceilLights.forEach(c => c.setEnabled(isFp))
    if (isFp) {
      this.camAnim = null
      const o = this.orbit, t = o.target.clone(), back = o.position.subtract(t); back.y = 0; back.normalize()
      const far = o.radius > 20
      const sp = far ? new V3(-4.6, 0, -6.6) : t.add(back.scale(Math.min(3, o.radius * 0.5))); if (far) t.set(-1, 1.6, 0)
      let [i, j] = (() => { const c = this.cellOf(sp.x, sp.z); return this.nearestFree(c[0], c[1]) })()
      const x = this.NG.x0 + (i + .5) * this.NG.cs, z = this.NG.z0 + (j + .5) * this.NG.cs
      if (Math.abs(x) > this.W - 0.5 || z > this.D - 0.5 || z < -this.D + 0.5) [i, j] = (() => { const c = this.cellOf(0, -11.8); return this.nearestFree(c[0], c[1]) })()
      this.fp.position.set(this.NG.x0 + (i + .5) * this.NG.cs, 1.65, this.NG.z0 + (j + .5) * this.NG.cs)
      const dir = t.subtract(this.fp.position)
      this.fp.rotation.set(0.05, 0, 0); this.scene.activeCamera = this.fp; this.fp.computeWorldMatrix()
      const f0 = this.fp.getDirection(new V3(0, 0, 1)), want = Math.atan2(dir.x, dir.z)
      this.fp.rotation.y = angDiff(Math.atan2(f0.x, f0.z), want); this.fp.computeWorldMatrix()
      const f1 = this.fp.getDirection(new V3(0, 0, 1)); if (Math.abs(angDiff(Math.atan2(f1.x, f1.z), want)) > 0.1) this.fp.rotation.y = -this.fp.rotation.y
      this.orbit.detachControl()
    } else { this.scene.activeCamera = this.orbit; this.orbit.attachControl(this.canvas, true) }
  }
  setJoystick(x: number, y: number) { this.joy.x = x; this.joy.y = y }
  private fpMove(dt: number) {
    const k = this.keys, fp = this.fp
    let f = 0, s = 0
    if (k.KeyW || k.ArrowUp) f += 1; if (k.KeyS || k.ArrowDown) f -= 1; if (k.KeyD || k.ArrowRight) s += 1; if (k.KeyA || k.ArrowLeft) s -= 1
    if (k.KeyQ) fp.rotation.y += dt * 1.6; if (k.KeyE) fp.rotation.y -= dt * 1.6
    f -= this.joy.y; s += this.joy.x; const l = Math.hypot(f, s); if (l > 1) { f /= l; s /= l }
    const spd = (k.ShiftLeft || k.ShiftRight ? 3.4 : 1.8) * dt
    const fw = fp.getDirection(new V3(0, 0, 1)); fw.y = 0; fw.normalize(); const rt = new V3(-fw.z, 0, fw.x)
    fp.cameraDirection.addInPlace(fw.scale(f * spd).add(rt.scale(s * spd)))
    fp.position.y = 1.65
  }
  private bindInput() {
    const on = (t: any, ev: string, fn: any) => { t.addEventListener(ev, fn); this.listeners.push([t, ev, fn]) }
    on(window, 'keydown', (ev: KeyboardEvent) => { const tg = ev.target as HTMLElement; if (/INPUT|SELECT|TEXTAREA/.test(tg.tagName)) return; this.keys[ev.code] = true })
    on(window, 'keyup', (ev: KeyboardEvent) => { this.keys[ev.code] = false })
    on(this.canvas, 'pointerdown', (ev: PointerEvent) => { if (this.mode !== 'fp') return; this.look = { id: ev.pointerId, x: ev.clientX, y: ev.clientY } })
    on(window, 'pointermove', (ev: PointerEvent) => { const l = this.look; if (!l || ev.pointerId !== l.id) return; const dx = ev.clientX - l.x, dy = ev.clientY - l.y; l.x = ev.clientX; l.y = ev.clientY; const k = this.isTouch ? 0.0055 : 0.0035; this.fp.rotation.y -= dx * k; this.fp.rotation.x = Math.max(-1.2, Math.min(1.2, this.fp.rotation.x - dy * k)) })
    on(window, 'pointerup', (ev: PointerEvent) => { if (this.look && ev.pointerId === this.look.id) this.look = null })
  }

  // ---------------------------------------------------------------- layout editing
  setEditMode(on: boolean) { this.editMode = on; if (!on) this.selectEditItem(null) }
  private editMarker: BABYLON.Mesh | null = null
  selectEditItem(item: any) {
    this.editSel = item
    if (!this.editMarker) { this.editMarker = BABYLON.MeshBuilder.CreateTorus('editSel', { diameter: 1.6, thickness: 0.06, tessellation: 48 }, this.scene); this.editMarker.material = this.ringMat('WORKING'); this.editMarker.isPickable = false }
    this.editMarker.setEnabled(!!item)
    if (item) this.editMarker.position.set(item.x, 0.05, item.z)
    this.onEditSelect(item)
  }
  // apply an edit to the in-memory layout and rebuild (avatars are kept)
  editLayout(fn: (layout: any) => void) {
    const lay = JSON.parse(JSON.stringify(this.layout))
    fn(lay)
    const selIdx = this.editSel ? this.layout.items.indexOf(this.editSel) : -1
    this.buildEnvironment(lay)
    for (const av of this.avs.values()) { if (av.e.desk_ref && this.desks.has(av.e.desk_ref)) this.desks.get(av.e.desk_ref)!.empId = av.e.id; this.goTo(av, this.targetFor(av), true) }
    for (const d of this.desks.values()) this.drawScreen(d, true)
    this.selectEditItem(selIdx >= 0 ? lay.items[selIdx] ?? null : null)
    return lay
  }

  dispose() {
    this.disposed = true
    for (const [t, ev, fn] of this.listeners) t.removeEventListener(ev, fn)
    for (const av of this.avs.values()) av.tag.remove()
    this.engine.stopRenderLoop(); this.scene.dispose(); this.engine.dispose()
  }
}
