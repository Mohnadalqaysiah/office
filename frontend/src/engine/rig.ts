// Procedural pose layer (ported from the original simulator, unchanged in behaviour).
// Poses are bone *directions* in the character's own right/up/forward frame, so the same poses
// work on any Mixamo-named skeleton (placeholder models today, final models later).
import * as BABYLON from 'babylonjs'
const V3 = BABYLON.Vector3, Q = BABYLON.Quaternion

export const ORDER = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot']
const CHILD: Record<string, string> = { Spine: 'Spine1', Spine1: 'Spine2', Spine2: 'Neck', Neck: 'Head', Head: 'HeadTop_End',
  LeftArm: 'LeftForeArm', LeftForeArm: 'LeftHand', LeftHand: 'LeftHandMiddle1', RightArm: 'RightForeArm', RightForeArm: 'RightHand',
  RightHand: 'RightHandMiddle1', LeftUpLeg: 'LeftLeg', LeftLeg: 'LeftFoot', LeftFoot: 'LeftToeBase', RightUpLeg: 'RightLeg',
  RightLeg: 'RightFoot', RightFoot: 'RightToeBase' }

// Rocketbox (3ds Max biped) bone names -> the Mixamo names used by the poses
const BIP: Record<string, string> = { Bip01_Pelvis: 'Hips', Bip01_Spine: 'Spine', Bip01_Spine1: 'Spine1', Bip01_Spine2: 'Spine2', Bip01_Neck: 'Neck', Bip01_Head: 'Head', Bip01_HeadNub: 'HeadTop_End' }
for (const [s, side] of [['L', 'Left'], ['R', 'Right']]) Object.assign(BIP, {
  [`Bip01_${s}_Clavicle`]: `${side}Shoulder`, [`Bip01_${s}_UpperArm`]: `${side}Arm`, [`Bip01_${s}_Forearm`]: `${side}ForeArm`, [`Bip01_${s}_Hand`]: `${side}Hand`,
  [`Bip01_${s}_Finger2`]: `${side}HandMiddle1`, [`Bip01_${s}_Thigh`]: `${side}UpLeg`, [`Bip01_${s}_Calf`]: `${side}Leg`, [`Bip01_${s}_Foot`]: `${side}Foot`, [`Bip01_${s}_Toe0`]: `${side}ToeBase` })
export const clean = (n: string) => { const k = n.replace(/^.*mixamorig:/, '').replace(/^.*?:/, '').replace(/ /g, '_'); return BIP[k] || k }

export interface Rig {
  root: BABYLON.TransformNode
  byName: Record<string, BABYLON.TransformNode>
  bones: { name: string, n: BABYLON.TransformNode, dl: BABYLON.Vector3 | null, parent: any }[]
  restL: Map<any, BABYLON.Quaternion>; restW: Map<any, BABYLON.Quaternion>
  pos: Record<string, BABYLON.Vector3>   // rest positions in root space
  R: BABYLON.Vector3; U: BABYLON.Vector3; F: BABYLON.Vector3
  hips: BABYLON.TransformNode; hipRest: BABYLON.Vector3; hipParentInv: BABYLON.Matrix; hipLocalRest: BABYLON.Vector3
  height: number; tmp: Map<any, BABYLON.Quaternion>
}

export function buildRig(root: BABYLON.TransformNode): Rig {
  root.position.setAll(0); root.rotationQuaternion = Q.Identity(); root.scaling.setAll(1)
  const all: BABYLON.TransformNode[] = []
  const walk = (n: BABYLON.Node) => { for (const c of n.getChildren()) { if (c instanceof BABYLON.TransformNode && !(c instanceof BABYLON.AbstractMesh)) { all.push(c); walk(c) } } }
  walk(root)
  const byName: Record<string, BABYLON.TransformNode> = {}
  for (const n of all) { const k = clean(n.name); if (!byName[k]) byName[k] = n }
  root.computeWorldMatrix(true); for (const n of all) n.computeWorldMatrix(true)
  const restL = new Map(), restW = new Map(), pos: Record<string, BABYLON.Vector3> = {}
  for (const n of all) {
    if (!n.rotationQuaternion) n.rotationQuaternion = Q.FromEulerVector(n.rotation)
    restL.set(n, n.rotationQuaternion.clone())
    const pw = (n.parent && restW.get(n.parent)) || Q.Identity()
    restW.set(n, pw.multiply(n.rotationQuaternion))
  }
  for (const k in byName) pos[k] = byName[k].getAbsolutePosition().clone()
  const R = pos.RightUpLeg.subtract(pos.LeftUpLeg); R.y = 0; R.normalize()
  const f = pos.LeftToeBase.subtract(pos.LeftFoot); f.y = 0; f.normalize()
  const F = f.subtract(R.scale(V3.Dot(f, R))).normalize(), U = new V3(0, 1, 0)
  const bones = ORDER.filter(b => byName[b]).map(b => {
    const n = byName[b], ch = CHILD[b] && byName[CHILD[b]]
    let dl: BABYLON.Vector3 | null = null
    if (ch) { const dw = pos[CHILD[b]].subtract(pos[b]).normalize(); dl = dw.applyRotationQuaternion(Q.Inverse(restW.get(n))) }
    else if (b === 'Head') dl = U.clone().applyRotationQuaternion(Q.Inverse(restW.get(n)))
    return { name: b, n, dl, parent: n.parent }
  })
  const hips = byName.Hips
  const hipParentInv = (hips.parent as BABYLON.TransformNode).getWorldMatrix().clone().invert()
  const height = pos.HeadTop_End ? pos.HeadTop_End.y : pos.Head.y + 0.12
  return { root, byName, bones, restL, restW, pos, R, U, F, hips, hipRest: pos.Hips.clone(), hipParentInv,
    hipLocalRest: hips.position.clone(), height, tmp: new Map() }
}

const tmpV = new V3(), dq = new Q()
export type Pose = { d: Record<string, number[]>, drop?: number, fwd?: number }

export function restPose(rig: Rig) {
  for (const b of rig.bones) b.n.rotationQuaternion!.copyFrom(rig.restL.get(b.n)!)
  rig.hips.position.copyFrom(rig.hipLocalRest)
}

export function applyPose(rig: Rig, pose: Pose, scale: number) {
  const { R, U, F } = rig, W2 = rig.tmp; W2.clear()
  for (const b of rig.bones) {
    const pw = W2.get(b.parent) || rig.restW.get(b.parent) || Q.Identity()
    const inh = pw.multiply(rig.restL.get(b.n)!)
    let nw = inh; const d = pose.d[b.name]
    if (d && b.dl) {
      const cur = b.dl.applyRotationQuaternion(inh)
      tmpV.set(R.x * d[0] + U.x * d[1] + F.x * d[2], R.y * d[0] + U.y * d[1] + F.y * d[2], R.z * d[0] + U.z * d[1] + F.z * d[2]).normalize()
      Q.FromUnitVectorsToRef(cur.normalize(), tmpV, dq); nw = dq.multiply(inh)
    }
    W2.set(b.n, nw)
    b.n.rotationQuaternion!.copyFrom(Q.Inverse(pw).multiply(nw))
  }
  const hp = rig.hipRest.add(new V3(0, -(pose.drop || 0) / scale, 0)).add(F.scale((pose.fwd || 0) / scale))
  rig.hips.position.copyFrom(V3.TransformCoordinates(hp, rig.hipParentInv))
}

const LR = (p: Pose, bone: string, v: number[]) => { p.d['Left' + bone] = v; p.d['Right' + bone] = [-v[0], v[1], v[2]] }
export interface Poser { seed: number, phase: number, hipH: number }

export const POSES: Record<string, (a: Poser, t: number) => Pose> = {
  stand(a, t) { const p: Pose = { d: {} }, s = a.seed; p.d.Spine = [0, 1, 0.02 + Math.sin(t * 1.2 + s) * 0.012]; p.d.Spine1 = [0, 1, 0]; p.d.Spine2 = [0, 1, -0.02]; p.d.Neck = [0, 1, 0.1]; p.d.Head = [Math.sin(t * 0.33 + s) * 0.16, 1, 0.06]
    LR(p, 'Arm', [-0.13, -1, 0.02]); LR(p, 'ForeArm', [-0.05, -1, 0.14]); LR(p, 'Hand', [-0.03, -1, 0.17]); LR(p, 'UpLeg', [-0.04, -1, 0.0]); LR(p, 'Leg', [0, -1, -0.02]); LR(p, 'Foot', [-0.12, -0.45, 1]); p.drop = 0; return p },
  studio(a, t) { const p = POSES.stand(a, t); p.d.Head = [Math.sin(t * 0.4) * 0.05, 1, 0.04]; LR(p, 'Arm', [-0.2, -1, 0.03]); return p },
  walk(a, t) { const p: Pose = { d: {} }, ph = a.phase, s = Math.sin(ph)
    const leg = (side: number, q: number) => { const th = 0.42 * Math.sin(q), k = 0.08 + 0.75 * Math.max(0, Math.cos(q + 0.35)) ** 1.5, sh = th - k; return [[side * 0.03, -Math.cos(th), Math.sin(th)], [0, -Math.cos(sh), Math.sin(sh)], [side * 0.1, -0.35 + 0.3 * Math.max(0, -Math.sin(q)), 1]] }
    const L = leg(-1, ph), Rr = leg(1, ph + Math.PI)
    p.d.LeftUpLeg = L[0]; p.d.LeftLeg = L[1]; p.d.LeftFoot = L[2]; p.d.RightUpLeg = Rr[0]; p.d.RightLeg = Rr[1]; p.d.RightFoot = Rr[2]
    const arm = (side: number, q: number) => { const b = 0.32 * Math.sin(q); return [[side * 0.12, -Math.cos(b), Math.sin(b)], [side * 0.05, -Math.cos(b + 0.3), Math.sin(b + 0.3)], [side * 0.03, -Math.cos(b + 0.35), Math.sin(b + 0.35)]] }
    const LA = arm(-1, ph + Math.PI), RA = arm(1, ph)
    p.d.LeftArm = LA[0]; p.d.LeftForeArm = LA[1]; p.d.LeftHand = LA[2]; p.d.RightArm = RA[0]; p.d.RightForeArm = RA[1]; p.d.RightHand = RA[2]
    p.d.Spine = [0, 1, 0.06]; p.d.Spine1 = [0, 1, 0.02]; p.d.Spine2 = [0, 1, 0]; p.d.Neck = [0, 1, 0.08]; p.d.Head = [0, 1, 0.04]
    p.drop = 0.035 * Math.abs(s) - 0.005; return p },
  sitType(a, t) { const p: Pose = { d: {} }, s = a.seed; p.d.Spine = [0, 1, 0.16]; p.d.Spine1 = [0, 1, 0.1]; p.d.Spine2 = [0, 1, 0.04]; p.d.Neck = [0, 1, 0.28]; p.d.Head = [Math.sin(t * 0.25 + s) * 0.06, 1, 0.12]
    LR(p, 'UpLeg', [-0.14, -0.06, 1]); LR(p, 'Leg', [-0.03, -1, 0.1]); LR(p, 'Foot', [-0.1, -0.55, 1])
    LR(p, 'Arm', [-0.32, -0.84, 0.52]); LR(p, 'ForeArm', [0.34, -0.22, 1])
    const j = (k: number) => Math.sin(t * 15 + k * 2.1 + s) * 0.16 + Math.sin(t * 23 + k) * 0.08
    p.d.LeftHand = [0.18, -0.32 + j(0), 1]; p.d.RightHand = [-0.18, -0.32 + j(1), 1]
    p.drop = a.hipH - 0.57; p.fwd = 0.03; return p },
  sitIdle(a, t) { const p: Pose = { d: {} }, s = a.seed; p.d.Spine = [0, 1, -0.1]; p.d.Spine1 = [0, 1, -0.02]; p.d.Spine2 = [0, 1, 0]; p.d.Neck = [0, 1, 0.12]; p.d.Head = [Math.sin(t * 0.3 + s) * 0.35, 1, 0.08 + Math.sin(t * 0.21 + s) * 0.06]
    LR(p, 'UpLeg', [-0.16, -0.04, 1]); LR(p, 'Leg', [-0.04, -1, 0.22]); LR(p, 'Foot', [-0.12, -0.5, 1])
    LR(p, 'Arm', [-0.18, -1, 0.15]); LR(p, 'ForeArm', [0.32, -0.55, 1]); LR(p, 'Hand', [0.25, -0.7, 1])
    p.drop = a.hipH - 0.57; p.fwd = -0.02; return p },
  sitTalk(a, t) { const p = POSES.sitIdle(a, t), s = a.seed; p.d.Spine = [0, 1, 0.06]; p.d.Spine1 = [0, 1, 0.02]; p.d.Head = [Math.sin(t * 0.5 + s) * 0.3, 1, 0.06]
    LR(p, 'Arm', [-0.25, -0.92, 0.33]); LR(p, 'ForeArm', [0.22, -0.02, 1]); LR(p, 'Hand', [0.15, -0.1, 1])
    const g = Math.max(0, Math.sin(t * 0.7 + s)); p.d.RightForeArm = [-0.1 - 0.2 * g, -0.02 + 0.55 * g * (0.6 + 0.4 * Math.sin(t * 4 + s)), 1]; p.d.RightHand = [-0.1, 0.2 * g, 1]; return p },
  coffee(a, t) { const p = POSES.stand(a, t), s = a.seed; p.d.RightArm = [0.12, -1, 0.22]; p.d.RightForeArm = [-0.25, 0.55 + Math.max(0, Math.sin(t * 0.6 + s)) * 0.5, 1]; p.d.RightHand = [-0.25, 0.6, 1]; p.d.Head = [Math.sin(t * 0.45 + s) * 0.3, 1, 0.04]; return p },
  phone(a, t) { const p = POSES.stand(a, t); p.d.RightArm = [0.1, -1, 0.15]; p.d.RightForeArm = [-0.32, 0.4, 1]; p.d.RightHand = [-0.3, 0.45, 1]; p.d.LeftArm = [-0.08, -1, 0.15]; p.d.LeftForeArm = [0.35, 0.3, 1]; p.d.LeftHand = [0.3, 0.4, 1]; p.d.Neck = [0, 1, 0.3]; p.d.Head = [0, 1, 0.3]; return p },
}

export function blendPose(a: Pose, b: Pose, w: number): Pose {
  if (w <= 0) return a; if (w >= 1) return b
  const p: Pose = { d: {}, drop: (a.drop || 0) * (1 - w) + (b.drop || 0) * w, fwd: (a.fwd || 0) * (1 - w) + (b.fwd || 0) * w }
  for (const k in a.d) { const u = a.d[k], v = b.d[k]; if (!v) { p.d[k] = u; continue } const la = Math.hypot(...u), lb = Math.hypot(...v); p.d[k] = [u[0] / la * (1 - w) + v[0] / lb * w, u[1] / la * (1 - w) + v[1] / lb * w, u[2] / la * (1 - w) + v[2] / lb * w] }
  for (const k in b.d) if (!p.d[k]) p.d[k] = b.d[k]
  return p
}
