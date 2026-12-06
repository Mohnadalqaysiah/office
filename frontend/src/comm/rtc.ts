// WebRTC helpers for audio-only calls and mesh meeting rooms.
import { liveSend } from '../live'

export async function getMic(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false })
}

export type Peer = {
  id: string, pc: RTCPeerConnection, audio: HTMLAudioElement, pending: RTCIceCandidateInit[], level: number, stop: () => void
}

let actx: AudioContext | null = null
export function audioCtx() { if (!actx) actx = new (window.AudioContext || (window as any).webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); return actx }

/** Live level (0..1) of a stream, sampled by the caller. */
export function meter(stream: MediaStream) {
  try {
    const ctx = audioCtx(), src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser()
    an.fftSize = 512; src.connect(an)
    const buf = new Uint8Array(an.fftSize)
    return { level: () => { an.getByteTimeDomainData(buf); let s = 0; for (const v of buf) { const x = (v - 128) / 128; s += x * x } return Math.sqrt(s / buf.length) }, stop: () => { try { src.disconnect() } catch { /* */ } } }
  } catch { return { level: () => 0, stop: () => {} } }
}

/** One RTCPeerConnection to `to`; signaling goes over the live socket scoped by call_id or room_id. */
export function makePeer(to: string, local: MediaStream, ice: RTCIceServer[], scope: { call_id?: string, room_id?: string }, onState?: (s: string) => void): Peer {
  const pc = new RTCPeerConnection({ iceServers: ice })
  const audio = new Audio(); audio.autoplay = true; (audio as any).playsInline = true
  const peer: Peer = { id: to, pc, audio, pending: [], level: 0, stop: () => {} }
  local.getTracks().forEach(t => pc.addTrack(t, local))
  pc.onicecandidate = e => { if (e.candidate) liveSend({ type: 'rtc.signal', to, ...scope, data: { candidate: e.candidate.toJSON() } }) }
  pc.ontrack = e => {
    const s = e.streams[0] || new MediaStream([e.track])
    audio.srcObject = s; audio.play().catch(() => {})
    const m = meter(s); peer.stop = m.stop
    const tick = () => { if (pc.connectionState === 'closed') return; peer.level = m.level(); requestAnimationFrame(tick) }
    tick()
  }
  pc.onconnectionstatechange = () => onState?.(pc.connectionState)
  return peer
}

export async function sendOffer(p: Peer, scope: { call_id?: string, room_id?: string }) {
  const o = await p.pc.createOffer({ offerToReceiveAudio: true })
  await p.pc.setLocalDescription(o)
  liveSend({ type: 'rtc.signal', to: p.id, ...scope, data: { sdp: p.pc.localDescription } })
}

export async function onSignal(p: Peer, data: any, scope: { call_id?: string, room_id?: string }) {
  if (data.sdp) {
    await p.pc.setRemoteDescription(data.sdp)
    for (const c of p.pending.splice(0)) await p.pc.addIceCandidate(c).catch(() => {})
    if (data.sdp.type === 'offer') {
      const a = await p.pc.createAnswer(); await p.pc.setLocalDescription(a)
      liveSend({ type: 'rtc.signal', to: p.id, ...scope, data: { sdp: p.pc.localDescription } })
    }
  } else if (data.candidate) {
    if (p.pc.remoteDescription) await p.pc.addIceCandidate(data.candidate).catch(() => {})
    else p.pending.push(data.candidate)
  }
}

export function closePeer(p: Peer) { try { p.stop(); p.pc.close() } catch { /* */ } p.audio.srcObject = null }

// ---- tones (generated, no audio files)
let tone: { stop: () => void } | null = null
export function playTone(kind: 'ring' | 'ringback' | 'message' | 'end') {
  stopTone()
  try {
    const ctx = audioCtx(), g = ctx.createGain(); g.gain.value = 0; g.connect(ctx.destination)
    const o = ctx.createOscillator(); o.type = 'sine'; o.connect(g); o.start()
    const beep = (t: number, f: number, d: number, v = 0.12) => { o.frequency.setValueAtTime(f, t); g.gain.setValueAtTime(v, t); g.gain.setValueAtTime(0, t + d) }
    const now = ctx.currentTime
    if (kind === 'message') { beep(now, 880, 0.08); beep(now + 0.11, 1320, 0.1); setTimeout(() => o.stop(), 400); return }
    if (kind === 'end') { beep(now, 480, 0.15); beep(now + 0.2, 360, 0.2); setTimeout(() => o.stop(), 600); return }
    const pattern = () => { const t = ctx.currentTime; if (kind === 'ring') { beep(t, 784, 0.18, 0.15); beep(t + 0.22, 988, 0.18, 0.15); beep(t + 0.44, 784, 0.18, 0.15) } else beep(t, 440, 1.0, 0.06) }
    pattern(); const iv = setInterval(pattern, kind === 'ring' ? 1800 : 3000)
    tone = { stop: () => { clearInterval(iv); try { o.stop() } catch { /* */ } } }
  } catch { /* no audio */ }
}
export function stopTone() { tone?.stop(); tone = null }
