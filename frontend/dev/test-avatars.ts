// Dev harness: renders realistic avatars with the real engine + poses.
//   /dev/test.html?models=m_shemagh,f_abaya&pose=sitType     line-up
//   /dev/test.html?thumb=1   then window.shot(key) -> JPEG data URL (Studio gallery thumbnails)
import * as BABYLON from 'babylonjs'
import { createAvatar, type AvatarInstance } from '../src/engine/avatar'
const canvas = document.getElementById('c') as HTMLCanvasElement
const engine = new BABYLON.Engine(canvas, true, { preserveDrawingBuffer: true }); const scene = new BABYLON.Scene(engine); scene.useRightHandedSystem = true
const q = new URLSearchParams(location.search), thumb = q.has('thumb')
scene.clearColor = thumb ? new BABYLON.Color4(0.16, 0.2, 0.25, 1) : new BABYLON.Color4(.82, .84, .87, 1)
const cam = new BABYLON.ArcRotateCamera('c', +(q.get('a') || Math.PI / 2), +(q.get('b') || 1.4), +(q.get('r') || 7), new BABYLON.Vector3(+(q.get('tx') || 0), +(q.get('ty') || 0.95), 0), scene)
if (thumb) { cam.alpha = Math.PI / 2 - 0.3; cam.beta = 1.5; cam.radius = 3.0; cam.target.y = 0.9; cam.fov = 0.62 }
const h = new BABYLON.HemisphericLight('h', new BABYLON.Vector3(0.2, 1, 0.6), scene); h.intensity = 0.85; h.groundColor = new BABYLON.Color3(0.35, 0.33, 0.32)
const d = new BABYLON.DirectionalLight('d', new BABYLON.Vector3(-0.4, -0.8, -0.9), scene); d.intensity = 1.2
const rim = new BABYLON.DirectionalLight('r', new BABYLON.Vector3(0.6, -0.2, 1), scene); rim.intensity = 0.45
if (!thumb) BABYLON.MeshBuilder.CreateGround('g', { width: 20, height: 20 }, scene)
const pose = q.get('pose') || 'stand'
let t = 0, avs: AvatarInstance[] = []
scene.onBeforeRenderObservable.add(() => { t += 0.016; for (const a of avs) { a.phase = 0.9; a.animate(0.016, t) } })
const place = async (keys: string[]) => {
  avs.forEach(a => a.dispose()); avs = []
  for (let i = 0; i < keys.length; i++) {
    const g = keys[i].startsWith('f_') ? 'FEMALE' : 'MALE'
    const a = await createAvatar(scene, { schema: 'vc.avatar/2', gender: g, model: keys[i] })
    a.holder.position.x = (i - (keys.length - 1) / 2) * 0.95; a.switchPose(thumb ? 'studio' : pose); a.blend = 1; avs.push(a)
  }
}
;(window as any).shot = async (key: string) => {
  await place([key]); await scene.whenReadyAsync(); for (let i = 0; i < 4; i++) scene.render()
  return canvas.toDataURL('image/jpeg', 0.86)
}
;(async () => { if (!thumb) await place((q.get('models') || 'm_suit_navy,f_suit_black').split(',')); (window as any).ready = true })()
  .catch(e => { console.error(e); (window as any).ready = true })
engine.runRenderLoop(() => scene.render())
