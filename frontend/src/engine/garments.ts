// Procedural, skinned placeholder garments.
// Every garment is a real 3D mesh fitted to the measured body envelope and skinned to the SAME skeleton
// as the body, so it deforms with every pose (walk, sit, type, meet). A final GLB garment can replace any
// generator later (see avatar.ts: item.glb) without changing appearance documents or the Studio.
import * as BABYLON from 'babylonjs'
import type { Rig } from './rig'
const V3 = BABYLON.Vector3

export interface GarmentCtx {
  scene: BABYLON.Scene
  rig: Rig
  skeleton: BABYLON.Skeleton
  refMesh: BABYLON.Mesh          // a skinned body mesh: garments copy its parent/transform/space
  rootToMesh: BABYLON.Matrix     // rest root-space -> refMesh local space
  boneIdx: (name: string) => number
  env: Envelope
}

// ------------------------------------------------------------------ body envelope
export class Envelope {
  bands = 110; sectors = 24; y0 = 0; y1 = 2; cx = 0; cz = 0
  r!: Float32Array
  armR: Record<string, number[]> = {}
  legR: Record<string, number[]> = {}
  headR = 0.11; headC = new V3()
  constructor(public rig: Rig, pts: BABYLON.Vector3[]) {
    const P = rig.pos, R = rig.R, F = rig.F
    this.y1 = rig.height + 0.05
    this.cx = (P.LeftUpLeg.x + P.RightUpLeg.x) / 2; this.cz = (P.LeftUpLeg.z + P.RightUpLeg.z) / 2
    this.r = new Float32Array(this.bands * this.sectors)
    const armChains = ['Left', 'Right'].map(s => [P[s + 'Arm'], P[s + 'ForeArm'], P[s + 'Hand'], P[s + 'HandMiddle1'] || P[s + 'Hand']])
    const shoulderLat = Math.abs(V3.Dot(P.LeftArm.subtract(P.Hips), R))
    const segDist = (p: BABYLON.Vector3, a: BABYLON.Vector3, b: BABYLON.Vector3) => { const ab = b.subtract(a); const t = Math.max(0, Math.min(1, V3.Dot(p.subtract(a), ab) / ab.lengthSquared())); return V3.Distance(p, a.add(ab.scale(t))) }
    const headTop = P.HeadTop_End || P.Head.add(new V3(0, 0.18, 0))
    this.headC = P.Head.add(headTop).scale(0.5)
    const armSamples: Record<string, { t: number, d: number }[]> = { Left: [], Right: [] }
    const headD: number[] = []
    const legSamples: Record<string, number[]> = { Left: [], Right: [] }
    for (const p of pts) {
      const lat = V3.Dot(p.subtract(P.Hips), R)
      let isArm = false
      for (let s = 0; s < 2; s++) {
        const ch = armChains[s]
        if (Math.abs(lat) < shoulderLat * 0.75) continue
        for (let i = 0; i < 3; i++) {
          const d = segDist(p, ch[i], ch[i + 1])
          if (d < 0.13) { isArm = true; if (d > 0.085) break; const side = s ? 'Right' : 'Left'; const ab = ch[i + 1].subtract(ch[i]); const t = (i + Math.max(0, Math.min(1, V3.Dot(p.subtract(ch[i]), ab) / ab.lengthSquared()))) / 3; armSamples[side].push({ t, d }) ; break }
        }
        if (isArm) break
      }
      if (isArm) continue
      if (p.y < P.Hips.y + 0.05) for (const side of ['Left', 'Right']) {
        const ch = [P[side + 'UpLeg'], P[side + 'Leg'], P[side + 'Foot']]
        for (let i = 0; i < 2; i++) { const ab = ch[i + 1].subtract(ch[i]); const t = V3.Dot(p.subtract(ch[i]), ab) / ab.lengthSquared(); if (t < -0.05 || t > 1.05) continue; const d = segDist(p, ch[i], ch[i + 1]); const sideOk = Math.sign(V3.Dot(p.subtract(P.Hips), R)) === (side === 'Left' ? Math.sign(V3.Dot(P.LeftUpLeg.subtract(P.Hips), R)) : Math.sign(V3.Dot(P.RightUpLeg.subtract(P.Hips), R))); if (d < 0.16 && sideOk) { const k = Math.round((i + Math.max(0, Math.min(1, t))) / 2 * 12); (legSamples[side][k] ||= 0); legSamples[side][k] = Math.max(legSamples[side][k], d) } }
      }
      if (p.y > P.Neck.y + 0.02) { if (p.y > this.headC.y - 0.02) headD.push(Math.hypot(p.x - this.headC.x, p.z - this.headC.z)); continue }
      const b = Math.floor((p.y - this.y0) / (this.y1 - this.y0) * this.bands)
      if (b < 0 || b >= this.bands) continue
      const dx = p.x - this.cx, dz = p.z - this.cz
      const a = Math.atan2(V3.Dot(new V3(dx, 0, dz), R), V3.Dot(new V3(dx, 0, dz), F))
      const s = ((Math.round(a / (Math.PI * 2) * this.sectors) % this.sectors) + this.sectors) % this.sectors
      const rr = Math.hypot(dx, dz)
      const k = b * this.sectors + s
      if (rr > this.r[k]) this.r[k] = rr
    }
    headD.sort((a, b) => a - b)
    this.headR = Math.max(0.075, Math.min(0.13, headD[Math.floor(headD.length * 0.9)] || 0.095))
    for (const side of ['Left', 'Right']) {
      const arr = new Array(13).fill(0.04)
      for (const s of armSamples[side]) { const i = Math.round(s.t * 12); arr[i] = Math.max(arr[i], s.d) }
      for (let i = 1; i < 12; i++) arr[i] = Math.max(arr[i], (arr[i - 1] + arr[i + 1]) * 0.45)
      this.armR[side] = arr.map((v, i) => Math.min(v, i < 3 ? 0.065 : 0.075))
    }
    for (const side of ['Left', 'Right']) { const arr: number[] = []; for (let i = 0; i <= 12; i++) arr[i] = Math.min(0.12, legSamples[side][i] || 0.05); this.legR[side] = arr }
    // fill empty sectors from neighbours, then smooth vertically
    const r = this.r, B = this.bands, S = this.sectors
    for (let b = 0; b < B; b++) for (let it = 0; it < 3; it++) for (let s = 0; s < S; s++) {
      const k = b * S + s
      if (r[k] === 0) { const l = r[b * S + (s + S - 1) % S], rt = r[b * S + (s + 1) % S]; r[k] = Math.max(l, rt) * 0.98 }
    }
    const out = new Float32Array(r.length)
    for (let b = 0; b < B; b++) for (let s = 0; s < S; s++) { let m = 0; for (let d = -2; d <= 2; d++) { const bb = Math.min(B - 1, Math.max(0, b + d)); m = Math.max(m, r[bb * S + s]) } out[b * S + s] = m }
    this.r = out
  }
  at(y: number, ang: number): number {
    const b = Math.max(0, Math.min(this.bands - 1, Math.floor((y - this.y0) / (this.y1 - this.y0) * this.bands)))
    const f = (ang / (Math.PI * 2)) * this.sectors
    const s0 = Math.floor(f), t = f - s0, S = this.sectors
    const a = this.r[b * S + ((s0 % S) + S) % S], c = this.r[b * S + (((s0 + 1) % S) + S) % S]
    return a * (1 - t) + c * t
  }
}

// ------------------------------------------------------------------ mesh assembly
type W = [string, number][]
class MB {
  pos: number[] = []; uv: number[] = []; idx: number[] = []; mi: number[] = []; mw: number[] = []
  constructor(public ctx: GarmentCtx) {}
  v(p: BABYLON.Vector3, u: number, v: number, w: W) {
    const q = V3.TransformCoordinates(p, this.ctx.rootToMesh)
    this.pos.push(q.x, q.y, q.z); this.uv.push(u, v)
    const ws = w.filter(x => x[1] > 0.001).sort((a, b) => b[1] - a[1]).slice(0, 4)
    const sum = ws.reduce((s, x) => s + x[1], 0) || 1
    for (let i = 0; i < 4; i++) { const x = ws[i]; this.mi.push(x ? Math.max(0, this.ctx.boneIdx(x[0])) : 0); this.mw.push(x ? x[1] / sum : 0) }
    return this.pos.length / 3 - 1
  }
  quad(a: number, b: number, c: number, d: number) { this.idx.push(a, b, c, a, c, d) }
  grid(rows: number[][], skip?: (i: number, j: number) => boolean) { for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < rows[i].length - 1; j++) if (!skip || !skip(i, j)) this.quad(rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], rows[i][j + 1]) }
  build(name: string, mat: BABYLON.Material): BABYLON.Mesh {
    const { scene, refMesh, skeleton } = this.ctx
    const m = new BABYLON.Mesh(name, scene)
    const vd = new BABYLON.VertexData()
    vd.positions = this.pos; vd.indices = this.idx; vd.uvs = this.uv
    const n: number[] = []; BABYLON.VertexData.ComputeNormals(this.pos, this.idx, n); vd.normals = n
    vd.matricesIndices = this.mi; vd.matricesWeights = this.mw
    vd.applyToMesh(m)
    m.parent = refMesh.parent
    m.position.copyFrom(refMesh.position)
    if (refMesh.rotationQuaternion) m.rotationQuaternion = refMesh.rotationQuaternion.clone(); else m.rotation.copyFrom(refMesh.rotation)
    m.scaling.copyFrom(refMesh.scaling)
    m.skeleton = skeleton; m.numBoneInfluencers = 4
    m.material = mat; m.alwaysSelectAsActiveMesh = true; m.isPickable = false
    return m
  }
}

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

function torsoWeights(P: Record<string, BABYLON.Vector3>, y: number, lat: number, hipW: number): W {
  const chain: [string, number][] = [['Hips', P.Hips.y], ['Spine', P.Spine.y], ['Spine1', P.Spine1.y], ['Spine2', P.Spine2.y], ['Neck', P.Neck.y]]
  if (y >= P.Hips.y) {
    for (let i = 0; i < chain.length - 1; i++) {
      const [a, ya] = chain[i], [b, yb] = chain[i + 1]
      if (y <= yb) { const t = (y - ya) / (yb - ya); return [[a, 1 - t], [b, t]] }
    }
    return [['Neck', 1]]
  }
  const side = 1 / (1 + Math.exp(-lat / (hipW * 0.5) * 4))  // 1 = right
  const knee = (P.LeftLeg.y + P.RightLeg.y) / 2
  if (y >= knee) {
    const t = smooth(P.Hips.y, knee, y) // 0 at hips, 1 at knee
    const h = 1 - smooth(knee, P.Hips.y, y) * 0 - t * 0.85
    return [['Hips', Math.max(0.15, h)], ['RightUpLeg', side * (1 - Math.max(0.15, h))], ['LeftUpLeg', (1 - side) * (1 - Math.max(0.15, h))]]
  }
  const t = smooth(knee, 0, y) * 0.55
  return [['RightUpLeg', side * (1 - t)], ['LeftUpLeg', (1 - side) * (1 - t)], ['RightLeg', side * t], ['LeftLeg', (1 - side) * t]]
}

export interface RobeOpts { bottom: number; margin: number; flare: number; open?: number; collar?: number; sleeveEnd?: number; sleeveFlare?: number; sleeveMargin?: number; top?: 'neck' | 'shoulder' }

// Long garment: thobe, kandura, abaya, coat, bisht (open front)
export function robe(ctx: GarmentCtx, name: string, mat: BABYLON.Material, o: RobeOpts): BABYLON.Mesh {
  const { rig, env } = ctx, P = rig.pos, R = rig.R, F = rig.F, U = rig.U
  const mb = new MB(ctx)
  const hipW = V3.Distance(P.LeftUpLeg, P.RightUpLeg) * 1.0
  const shoulderLat = Math.abs(V3.Dot(P.LeftArm.subtract(P.Hips), R))
  const yTop = P.Neck.y + 0.015, yBot = o.bottom
  const NY = 34, NA = 40
  const open = o.open || 0
  const rows: number[][] = []
  let below = 0
  const radius: number[][] = []
  const hipRad: number[] = []
  // pre-measure the hip ring so the skirt hangs from it
  for (let j = 0; j <= NA; j++) { const a = open + (Math.PI * 2 - 2 * open) * (j / NA); hipRad[j] = Math.max(env.at(P.Hips.y, a), env.at(P.Hips.y - 0.08, a)) + o.margin }
  for (let i = 0; i <= NY; i++) {
    const y = yTop + (yBot - yTop) * (i / NY)
    const row: number[] = []
    for (let j = 0; j <= NA; j++) {
      const a = open + (Math.PI * 2 - 2 * open) * (j / NA)   // angle from forward, around via right
      let r = env.at(y, a) + o.margin
      // shoulders: widen toward the arm joints between Spine2 and the neck
      const sideness = Math.abs(Math.sin(a))
      const sh = smooth(P.Neck.y + 0.03, P.Spine2.y - 0.02, y)
      r = Math.max(r, (shoulderLat * 0.8 + o.margin * 0.5) * sh * smooth(0.6, 1, sideness))
      if (y < P.Hips.y) {   // skirt: hangs from the hips, gentle flare, never pinches in
        const t = (P.Hips.y - y) / Math.max(0.3, P.Hips.y)
        const hipR = hipRad[j] ?? r
        r = Math.max(Math.min(r, hipR * 1.3), hipR * (1 + o.flare * 0.18 * t))
        if (i > 0) r = Math.max(r, radius[i - 1][j] * 0.985)
      }
      if (Math.abs(y - P.Hips.y) < (yTop - yBot) / NY) hipRad[j] = Math.max(hipRad[j] ?? 0, r)
      if (i === 0) r = Math.min(r, env.at(P.Neck.y, a) + 0.025)
      ;(radius[i] ||= [])[j] = r
      const dir = F.scale(Math.cos(a)).add(R.scale(Math.sin(a)))
      const c = y > P.Spine.y ? new V3(env.cx + (P.Spine2.x - P.Hips.x) * smooth(P.Spine.y, P.Spine2.y, y), 0, env.cz) : new V3(env.cx, 0, env.cz)
      const p = c.add(dir.scale(r)); p.y = y
      const lat = V3.Dot(p.subtract(P.Hips), R)
      let w = torsoWeights(P, y, lat, hipW)
      if (y > P.Spine2.y - 0.06 && sideness > 0.85) { const s = Math.sign(lat) === Math.sign(V3.Dot(P.RightArm.subtract(P.Hips), R)) ? 'Right' : 'Left'; const k = 0.35 * smooth(0.85, 1, sideness); w = w.map(x => [x[0], x[1] * (1 - k)] as [string, number]).concat([[s + 'Arm', k]]) }
      row.push(mb.v(p, j / NA, i / NY, w))
    }
    rows.push(row)
  }
  mb.grid(rows)
  // collar band
  if (o.collar) {
    const rc: number[][] = []
    for (let k = 0; k <= 1; k++) { const row: number[] = []; for (let j = 0; j <= NA; j++) { const a = open + (Math.PI * 2 - 2 * open) * (j / NA); const r = env.at(P.Neck.y, a) + 0.022; const p = new V3(env.cx, 0, env.cz).add(F.scale(Math.cos(a) * r)).add(R.scale(Math.sin(a) * r)); p.y = yTop + k * o.collar; row.push(mb.v(p, j / NA, 0, [['Neck', 0.6], ['Spine2', 0.4]])) } rc.push(row) }
    mb.grid(rc)
  }
  // sleeves
  for (const side of ['Left', 'Right']) sleeve(mb, side, o.sleeveEnd ?? 0.95, (o.sleeveMargin ?? o.margin * 0.6), o.sleeveFlare || 0)
  return mb.build(name, mat)
}

function sleeve(mb: MB, side: string, end: number, margin: number, flare: number) {
  const { rig, env } = mb.ctx, P = rig.pos
  const shoulderIn = P[side + 'Arm'].add(P.Spine2.subtract(P[side + 'Arm']).scale(0.14))
  const pts = [shoulderIn, P[side + 'Arm'], P[side + 'ForeArm'], P[side + 'Hand']]
  const A = side + 'Arm', FA = side + 'ForeArm'
  const NS = 26, NA = 14, rows: number[][] = []
  const total = end * 3
  let n1: BABYLON.Vector3 | null = null
  for (let i = 0; i <= NS; i++) {
    const tt = (i / NS) * total
    const k = Math.min(2, Math.floor(tt)), f = tt - k
    const a = pts[k], b = pts[k + 1]
    const c = a.add(b.subtract(a).scale(f))
    const axis = b.subtract(a).normalize()
    // parallel-transport frame: no twisting at the elbow
    if (!n1) n1 = V3.Cross(axis, Math.abs(axis.y) > 0.9 ? rig.F : rig.U).normalize()
    else n1 = n1.subtract(axis.scale(V3.Dot(n1, axis))).normalize()
    const n2 = V3.Cross(n1, axis).normalize()
    const ar = env.armR[side]
    const baseR = (ar[Math.min(12, Math.round(tt / 3 * 12))] || 0.05) + margin + flare * smooth(0.55, 1, tt / 3)
    const w: [string, number][] = k === 0 ? [['Spine2', 1 - smooth(0, 1, f)], [A, smooth(0, 1, f)]]
      : k === 1 ? [[A, 1 - 0.5 * smooth(0.75, 1, f)], [FA, 0.5 * smooth(0.75, 1, f)]]
      : [[A, 0.5 * (1 - smooth(0, 0.3, f))], [FA, 0.5 + 0.5 * smooth(0, 0.3, f)]]
    const row: number[] = []
    for (let j = 0; j <= NA; j++) { const ang = (j / NA) * Math.PI * 2; const p = c.add(n1.scale(Math.cos(ang) * baseR)).add(n2.scale(Math.sin(ang) * baseR)); row.push(mb.v(p, j / NA, i / NS, w)) }
    rows.push(row)
  }
  mb.grid(rows)
}

// Short top (shirt / blouse) with long sleeves: used for casual + modest professional sets
export function top(ctx: GarmentCtx, name: string, mat: BABYLON.Material): BABYLON.Mesh {
  const P = ctx.rig.pos
  return robe(ctx, name, mat, { bottom: P.Hips.y - 0.12, margin: 0.03, flare: 0, collar: 0.02, sleeveEnd: 0.97 })
}

// Trousers: two tubes along the legs joined at the waist
export function pants(ctx: GarmentCtx, name: string, mat: BABYLON.Material): BABYLON.Mesh {
  const { rig, env } = ctx, P = rig.pos, R = rig.R, F = rig.F
  const mb = new MB(ctx)
  const hipW = V3.Distance(P.LeftUpLeg, P.RightUpLeg)
  // waist band ring
  const wr: number[][] = []
  for (const y of [P.Hips.y + 0.07, P.Hips.y - 0.05]) {
    const row: number[] = []
    for (let j = 0; j <= 32; j++) { const a = j / 32 * Math.PI * 2; const r = env.at(y, a) + 0.018; const p = new V3(env.cx, y, env.cz).add(F.scale(Math.cos(a) * r)).add(R.scale(Math.sin(a) * r)); p.y = y; row.push(mb.v(p, j / 32, 0, [['Hips', 1]])) }
    wr.push(row)
  }
  mb.grid(wr)
  for (const side of ['Left', 'Right']) {
    const pts = [P[side + 'UpLeg'].add(new V3(0, 0.06, 0)), P[side + 'UpLeg'], P[side + 'Leg'], P[side + 'Foot'].add(new V3(0, 0.02, 0))]
    const bones = ['Hips', side + 'UpLeg', side + 'Leg', side + 'Leg']
    const rows: number[][] = []
    const NS = 24, NA = 16
    for (let i = 0; i <= NS; i++) {
      const tt = i / NS * 3, k = Math.min(2, Math.floor(tt)), f = tt - k
      const a = pts[k], b = pts[k + 1], c = a.add(b.subtract(a).scale(f)), axis = b.subtract(a).normalize()
      const n1 = V3.Cross(axis, F).normalize(), n2 = V3.Cross(n1, axis).normalize()
      const lr = env.legR[side], li = Math.max(0, Math.min(12, Math.round(((k === 0 ? 0 : k - 1) + (k === 0 ? 0 : f)) / 2 * 12)))
      const r = (k === 0 ? Math.max(lr[0], hipW * 0.55) : lr[li]) + 0.018 + (k === 2 ? 0.012 * f : 0)
      const w: [string, number][] = k === 0 ? [['Hips', 1 - f], [bones[1], f]] : k === 1 ? [[bones[1], 1 - f], [bones[2], f]] : [[bones[2], 1]]
      const row: number[] = []
      for (let j = 0; j <= NA; j++) { const ang = j / NA * Math.PI * 2; row.push(mb.v(c.add(n1.scale(Math.cos(ang) * r)).add(n2.scale(Math.sin(ang) * r)), j / NA, i / NS, w)) }
      rows.push(row)
    }
    mb.grid(rows)
  }
  return mb.build(name, mat)
}

// Head shell helper: sphere-cap points around the head center in the character frame
function headFrame(ctx: GarmentCtx) {
  const { rig, env } = ctx, P = rig.pos
  const c = env.headC.add(rig.F.scale(-0.012))
  return { c, r: env.headR, F: rig.F, R: rig.R, U: rig.U, P }
}

// Ghutra / shemagh: crown shell + drapes over shoulders (front-left, front-right, back)
export function headcloth(ctx: GarmentCtx, name: string, mat: BABYLON.Material): BABYLON.Mesh {
  const { c, r, F, R, P } = headFrame(ctx)
  const mb = new MB(ctx)
  const rr = r + 0.018
  const NA = 44, NV = 26
  const face = 1.05   // half-angle of the face opening
  const chin = P.Neck.y + 0.0
  const shoulderY = P.Spine2.y + (P.Neck.y - P.Spine2.y) * 0.1
  const shoulderLat = Math.abs(V3.Dot(P.LeftArm.subtract(P.Spine2), R))
  const rows: number[][] = []
  for (let i = 0; i <= NV; i++) {
    const row: number[] = []
    for (let j = 0; j <= NA; j++) {
      const a = face + (Math.PI * 2 - 2 * face) * (j / NA)  // around, skipping the face
      const dir = F.scale(Math.cos(a)).add(R.scale(Math.sin(a)))
      const front = Math.max(0, Math.cos(a)), side = Math.abs(Math.sin(a))
      // end height: long at the front (falls on the chest) and back, ends on the shoulder at the sides
      const yEnd = shoulderY - 0.02 - (0.26 + 0.1 * front) * (1 - smooth(0.55, 0.92, side))
      const v = i / NV
      let p: BABYLON.Vector3, w: [string, number][]
      if (v < 0.45) {   // cap over the crown down to ear level
        const el = (1 - v / 0.45) * (Math.PI / 2) * 0.98   // elevation from top
        const ring = Math.sin(Math.PI / 2 - el + 0.0001)
        p = c.add(dir.scale(rr * Math.cos(el) * 1.03)).add(new V3(0, rr * Math.sin(el) * 1.02 + 0.02, 0))
        w = [['Head', 1]]; void ring
      } else {
        const t = (v - 0.45) / 0.55
        const y = c.y + 0.02 + (yEnd - c.y - 0.02) * t
        const bodyR = (y < chin ? ctx.env.at(y, a) : rr) + 0.03 + 0.01 * t
        const out = Math.max(rr * (1 - smooth(chin + 0.06, chin - 0.04, y) * 0.0), y < chin + 0.02 ? Math.max(bodyR, rr * smooth(shoulderY, chin + 0.06, y)) : rr)
        p = c.add(dir.scale(out)); p.y = y
        const hw = 1 - smooth(c.y - 0.05, shoulderY, y)
        w = [['Head', hw], ['Neck', (1 - hw) * 0.4], ['Spine2', (1 - hw) * 0.6]]
      }
      row.push(mb.v(p, j / NA, v, w))
    }
    rows.push(row)
  }
  mb.grid(rows)
  return mb.build(name, mat)
}

// Hijab: closed shell around the head with an oval face opening, wrapped neck, short cape
export function hijab(ctx: GarmentCtx, name: string, mat: BABYLON.Material): BABYLON.Mesh {
  const { c, r, F, R, P } = headFrame(ctx)
  const mb = new MB(ctx)
  const rr = r + 0.02
  const NA = 48, NV = 30
  const shoulderY = P.Spine2.y + 0.02
  const shoulderLat = Math.abs(V3.Dot(P.LeftArm.subtract(P.Spine2), R))
  const rows: number[][] = []
  for (let i = 0; i <= NV; i++) {
    const v = i / NV, row: number[] = []
    for (let j = 0; j <= NA; j++) {
      const a = (j / NA) * Math.PI * 2
      const dir = F.scale(Math.cos(a)).add(R.scale(Math.sin(a)))
      const front = Math.max(0, Math.cos(a))
      let p: BABYLON.Vector3, w: [string, number][]
      if (v < 0.5) {
        const el = (1 - v / 0.5) * Math.PI / 2
        const rad = rr * Math.cos(el) * 1.04
        p = c.add(dir.scale(rad)).add(new V3(0, rr * Math.sin(el) * 1.05 + 0.015, 0))
        w = [['Head', 1]]
      } else {
        const t = (v - 0.5) / 0.5
        const y = c.y + 0.015 + (shoulderY - 0.11 * (1 - front * 0.2) - c.y - 0.015) * t
        const neck = rr * (1 - 0.18 * Math.sin(Math.min(1, t * 1.6) * Math.PI))
        const out = Math.max(neck * (1 - smooth(0.3, 0.6, t)), ctx.env.at(y, a) + 0.05)
        p = c.add(dir.scale(out)).add(F.scale(front * 0.02)); p.y = y
        const hw = 1 - smooth(0.1, 0.7, t)
        w = [['Head', hw], ['Neck', (1 - hw) * 0.5], ['Spine2', (1 - hw) * 0.5]]
      }
      row.push(mb.v(p, j / NA, v, w))
    }
    rows.push(row)
  }
  // face opening: front quads between forehead and chin are left open
  mb.grid(rows, (i, j) => { const a = ((j + 0.5) / NA) * Math.PI * 2; const v = (i + 0.5) / NV; return Math.cos(a) > 0.62 && v > 0.27 && v < 0.62 })
  return mb.build(name, mat)
}

// Hair placeholder (short cap or long with back fall), rigid to the head
export function hair(ctx: GarmentCtx, name: string, mat: BABYLON.Material, style: 'short' | 'long'): BABYLON.Mesh {
  const { c, r, F, R, P } = headFrame(ctx)
  const mb = new MB(ctx)
  const NA = 40, NV = 18, rows: number[][] = []
  const len = style === 'long' ? 0.32 : 0
  for (let i = 0; i <= NV; i++) {
    const v = i / NV, row: number[] = []
    for (let j = 0; j <= NA; j++) {
      const a = 0.85 + (Math.PI * 2 - 1.7) * (j / NA)
      const dir = F.scale(Math.cos(a)).add(R.scale(Math.sin(a)))
      const back = Math.max(0, -Math.cos(a))
      const el = (1 - Math.min(1, v / 0.75)) * Math.PI / 2
      const rad = (r + 0.012 + (style === 'long' ? 0.012 : 0)) * Math.cos(el)
      let p = c.add(dir.scale(rad)).add(new V3(0, (r + 0.016) * Math.sin(el) + 0.01, 0))
      let w: [string, number][] = [['Head', 1]]
      if (v > 0.75) {
        const t = (v - 0.75) / 0.25
        const drop = style === 'long' ? len * (0.5 + 0.5 * back) : 0.03 + 0.03 * back
        p = p.add(new V3(0, -drop * t, 0)).add(dir.scale(0.01 * t))
        if (style === 'long') w = [['Head', 1 - 0.6 * t], ['Neck', 0.6 * t]]
      }
      row.push(mb.v(p, j / NA, v, w))
    }
    rows.push(row)
  }
  mb.grid(rows)
  return mb.build(name, mat)
}

// ---- rigid accessories (single-bone skinning keeps everything on one path)
function torus(mb: MB, c: BABYLON.Vector3, axis: BABYLON.Vector3, R0: number, r0: number, bone: string, seg = 36, tseg = 8) {
  const n1 = V3.Cross(axis, Math.abs(axis.y) > 0.9 ? new V3(1, 0, 0) : new V3(0, 1, 0)).normalize(), n2 = V3.Cross(axis, n1).normalize()
  const rows: number[][] = []
  for (let i = 0; i <= seg; i++) {
    const a = i / seg * Math.PI * 2, cc = c.add(n1.scale(Math.cos(a) * R0)).add(n2.scale(Math.sin(a) * R0)), radial = cc.subtract(c).normalize()
    const row: number[] = []
    for (let j = 0; j <= tseg; j++) { const b = j / tseg * Math.PI * 2; row.push(mb.v(cc.add(radial.scale(Math.cos(b) * r0)).add(axis.scale(Math.sin(b) * r0)), i / seg, j / tseg, [[bone, 1]])) }
    rows.push(row)
  }
  mb.grid(rows)
}

export function agal(ctx: GarmentCtx, name: string, mat: BABYLON.Material): BABYLON.Mesh {
  const { c, r, F } = headFrame(ctx)
  const mb = new MB(ctx)
  const axis = new V3(0, 1, 0).add(F.scale(-0.22)).normalize()
  for (const k of [0, 1]) torus(mb, c.add(new V3(0, r * 0.62 + 0.015 + k * 0.022, 0)).add(F.scale(-0.01)), axis, r * 0.86 + 0.02, 0.0115, 'Head')
  return mb.build(name, mat)
}

export function glasses(ctx: GarmentCtx, name: string, mat: BABYLON.Material): BABYLON.Mesh {
  const { c, r, F, R } = headFrame(ctx)
  const mb = new MB(ctx)
  const eye = c.add(F.scale(r * 0.98)).add(new V3(0, -r * 0.05, 0))
  for (const s of [-1, 1]) torus(mb, eye.add(R.scale(s * 0.032)), F, 0.022, 0.0028, 'Head', 24, 5)
  // bridge + temples
  const bar = (a: BABYLON.Vector3, b: BABYLON.Vector3) => { const rows: number[][] = []; for (const t of [0, 1]) { const p = a.add(b.subtract(a).scale(t)); const row: number[] = []; for (let j = 0; j <= 6; j++) { const ang = j / 6 * Math.PI * 2; row.push(mb.v(p.add(new V3(0, Math.cos(ang) * 0.0025, 0)).add(F.scale(Math.sin(ang) * 0.0025)), 0, 0, [['Head', 1]])) } rows.push(row) } mb.grid(rows) }
  bar(eye.add(R.scale(-0.01)), eye.add(R.scale(0.01)))
  for (const s of [-1, 1]) bar(eye.add(R.scale(s * 0.054)), eye.add(R.scale(s * r * 0.95)).add(F.scale(-r * 0.75)))
  return mb.build(name, mat)
}

export function watch(ctx: GarmentCtx, name: string, mat: BABYLON.Material, face: BABYLON.Material): BABYLON.Mesh[] {
  const P = ctx.rig.pos
  const mb = new MB(ctx), mf = new MB(ctx)
  const a = P.LeftForeArm, b = P.LeftHand, axis = b.subtract(a).normalize()
  const c = a.add(b.subtract(a).scale(0.9))
  const rr = (ctx.env.armR.Left[11] || 0.03) + 0.004
  // band: short tube
  const n1 = V3.Cross(axis, ctx.rig.F).normalize(), n2 = V3.Cross(n1, axis).normalize()
  const rows: number[][] = []
  for (const t of [-0.009, 0.009]) { const row: number[] = []; for (let j = 0; j <= 20; j++) { const ang = j / 20 * Math.PI * 2; row.push(mb.v(c.add(axis.scale(t)).add(n1.scale(Math.cos(ang) * rr)).add(n2.scale(Math.sin(ang) * rr)), 0, 0, [['LeftForeArm', 1]])) } rows.push(row) }
  mb.grid(rows)
  // face disc on top (n2 side)
  const fc = c.add(n2.scale(rr + 0.002)), fr: number[][] = []
  const ctr = mf.v(fc, 0.5, 0.5, [['LeftForeArm', 1]])
  const ring: number[] = []
  for (let j = 0; j <= 20; j++) { const ang = j / 20 * Math.PI * 2; ring.push(mf.v(fc.add(axis.scale(Math.cos(ang) * 0.016)).add(n1.scale(Math.sin(ang) * 0.016)), 0.5 + Math.cos(ang) / 2, 0.5 + Math.sin(ang) / 2, [['LeftForeArm', 1]])) }
  for (let j = 0; j < 20; j++) mf.idx.push(ctr, ring[j], ring[j + 1])
  void fr
  return [mb.build(name, mat), mf.build(name + '-face', face)]
}

export function badge(ctx: GarmentCtx, name: string, mat: BABYLON.Material, chestOffset: number): BABYLON.Mesh {
  const { rig, env } = ctx, P = rig.pos, F = rig.F, R = rig.R
  const mb = new MB(ctx)
  const y = P.Spine2.y + 0.02
  const a = -0.45   // left chest (negative = left side in our angle convention)
  const rad = env.at(y, (a + Math.PI * 2) % (Math.PI * 2)) + chestOffset + 0.006
  const c = new V3(env.cx, y, env.cz).add(F.scale(Math.cos(a) * rad)).add(R.scale(Math.sin(a) * rad))
  const n = F.scale(Math.cos(a)).add(R.scale(Math.sin(a))).normalize(), side = V3.Cross(new V3(0, 1, 0), n).normalize()
  const w: [string, number][] = [['Spine2', 1]]
  const hw = 0.045, hh = 0.022
  const i0 = mb.v(c.add(side.scale(-hw)).add(new V3(0, -hh, 0)), 0, 0, w), i1 = mb.v(c.add(side.scale(hw)).add(new V3(0, -hh, 0)), 1, 0, w)
  const i2 = mb.v(c.add(side.scale(hw)).add(new V3(0, hh, 0)), 1, 1, w), i3 = mb.v(c.add(side.scale(-hw)).add(new V3(0, hh, 0)), 0, 1, w)
  mb.quad(i0, i1, i2, i3)
  return mb.build(name, mat)
}

export function tassel(ctx: GarmentCtx, name: string, mat: BABYLON.Material): BABYLON.Mesh {
  const { rig, env } = ctx, P = rig.pos, F = rig.F
  const mb = new MB(ctx)
  const top = new V3(env.cx, P.Neck.y - 0.005, env.cz).add(F.scale(env.at(P.Neck.y, 0) + 0.03))
  const rows: number[][] = []
  for (let i = 0; i <= 6; i++) { const t = i / 6; const p = top.add(new V3(0, -0.32 * t, 0)).add(F.scale(0.015 * t)); const row: number[] = []; const rr = 0.004 + 0.006 * (t > 0.85 ? (t - 0.85) / 0.15 : 0); for (let j = 0; j <= 6; j++) { const ang = j / 6 * Math.PI * 2; row.push(mb.v(p.add(new V3(Math.cos(ang) * rr, 0, Math.sin(ang) * rr)), 0, t, [['Spine2', 1 - t * 0.3], ['Spine1', t * 0.3]])) } rows.push(row) }
  mb.grid(rows)
  return mb.build(name, mat)
}
