import * as BABYLON from 'babylonjs'
import { createAvatar, type Appearance } from '../src/engine/avatar'
const canvas = document.getElementById('c') as HTMLCanvasElement
const engine = new BABYLON.Engine(canvas, true); const scene = new BABYLON.Scene(engine); scene.useRightHandedSystem = true
scene.clearColor = new BABYLON.Color4(.82, .84, .87, 1)
const q = new URLSearchParams(location.search)
const cam = new BABYLON.ArcRotateCamera('c', +(q.get('a') || Math.PI / 2), +(q.get('b') || 1.4), +(q.get('r') || 7), new BABYLON.Vector3(+(q.get('tx') || 0), +(q.get('ty') || 0.95), 0), scene)
new BABYLON.HemisphericLight('h', new BABYLON.Vector3(0.3, 1, 0.5), scene).intensity = 0.8
const d = new BABYLON.DirectionalLight('d', new BABYLON.Vector3(-0.3, -1, -0.6), scene); d.intensity = 0.8
BABYLON.MeshBuilder.CreateGround('g', { width: 20, height: 20 }, scene)
const M = (o: any[], extra: any = {}): Appearance => ({ schema: 'vc.avatar/1', gender: 'MALE', skin: '#c08560', height: 'regular', hair: { style: 'short', color: '#1b1310' }, beard: { on: true, color: '#1b1310' }, outfit: o, display_name: 'Test', ...extra })
const Fm = (o: any[], extra: any = {}): Appearance => ({ schema: 'vc.avatar/1', gender: 'FEMALE', skin: '#d4a07a', height: 'regular', hair: { style: 'long', color: '#3a2618' }, outfit: o, display_name: 'Test', ...extra })
const ALL = [
  M([{ item: 'thobe_saudi' }, { item: 'shemagh' }, { item: 'agal' }]),
  M([{ item: 'thobe_saudi' }, { item: 'ghutra' }, { item: 'agal' }, { item: 'bisht', tints: { cloth: '#141414' } }]),
  M([{ item: 'suit_male', tints: { top: '#1f2633', bottom: '#1f2633' } }, { item: 'glasses' }, { item: 'watch' }, { item: 'badge' }]),
  Fm([{ item: 'abaya_open', tints: { cloth: '#141414', trim: '#bfbfbf' } }, { item: 'hijab', tints: { cloth: '#141414' } }]),
  Fm([{ item: 'modest_coat', tints: { cloth: '#2f6f73' } }, { item: 'hijab', tints: { cloth: '#c9a9a6' } }]),
  Fm([{ item: 'casual_female' }, { item: 'glasses' }]),
]
const pose = q.get('pose') || 'stand'
const sel = q.get('only'); const docs = sel ? sel.split(',').map(i => ALL[+i]) : ALL
;(async () => {
  const avs: any[] = []
  for (let i = 0; i < docs.length; i++) { const a = await createAvatar(scene, docs[i], { company: 'Nebras' }); a.holder.position.x = (i - 2.5) * 1.1; a.switchPose(pose); a.blend = 1; avs.push(a) }
  let t = 0
  scene.onBeforeRenderObservable.add(() => { t += 0.016; for (const a of avs) { a.phase = 0.9; a.animate(0.016, t) } })
  ;(window as any).ready = true
})().catch(e => { console.error(e); (window as any).ready = true })
engine.runRenderLoop(() => scene.render())
